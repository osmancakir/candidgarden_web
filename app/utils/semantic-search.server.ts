import { getCloudflareContext } from './cloudflare.server.ts'
import { prisma } from './db.server.ts'

/**
 * Semantic search over the Panofsky readings.
 *
 * The vectors live in Vectorize (the Worker's `VECTORIZE` binding), one per
 * interpretation and keyed by its id, written by `scripts/embed-interpretations.mjs`
 * with @cf/baai/bge-m3. Queries are embedded with the same model — a query
 * vector from any other model is not merely worse here, it is meaningless,
 * because the two spaces have no relation to each other.
 *
 * bge-m3 needs no instruction prefix on either side, unlike the E5 family where
 * omitting `query:` degrades results without any error, so the query is
 * embedded bare while stored rows carry a title/artist heading.
 *
 * Vector ids map back to works through the `InterpretationEmbedding` ledger in
 * D1 rather than through Vectorize metadata, because asking Vectorize for
 * metadata halves the most it will return.
 */
const MODEL = '@cf/baai/bge-m3'
const DIMENSIONS = 1024

/**
 * The most readings one Vectorize query returns. A hard limit of the service
 * (with values and metadata left out), and so the ceiling on every list built
 * from a vector search: the archive's ranked index, the atlas, the drift.
 */
export const MAX_TOP_K = 100

/**
 * How far past `limit` the scan reaches before rows are collapsed to one per
 * work. Both levels of a single work usually rank together — they are two
 * halves of one description — so without headroom a top-10 could resolve to
 * five artworks. Clamped to `MAX_TOP_K`.
 */
const OVERFETCH = 4

/** The index the Node harness queries over REST, having no binding. */
const DEFAULT_REST_INDEX = 'candidgarden-interpretations-staging'

export type SemanticHit = {
	resourceId: number
	/** Panofsky level of the passage that matched: 2 or 3. */
	level: number
	/** Cosine distance in [0, 2]; lower is closer. */
	distance: number
	/** Cosine similarity in [-1, 1], for display and thresholding. */
	similarity: number
}

/**
 * One matched reading, uncollapsed — the unit the atlas illuminates.
 *
 * `searchInterpretations` returns works, because a list of results is a list of
 * pictures. The atlas plots readings, and a work whose level II and level III
 * passages both match is two points in that space, often far apart. Collapsing
 * them there would hide exactly what the projection exists to show.
 */
export type SemanticPoint = {
	resourceId: number
	level: number
	similarity: number
}

/**
 * Embeds one string with bge-m3.
 *
 * Prefers the Worker's AI binding, which stays inside Cloudflare's network.
 * `getCloudflareContext()` returns undefined in the Node harness and in tests,
 * so the REST API is the documented fallback there; it needs
 * CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in the environment.
 */
export async function embedQuery(text: string): Promise<number[]> {
	const trimmed = text.trim()
	if (!trimmed) throw new Error('cannot embed an empty query')

	const cloudflare = getCloudflareContext()
	let vectors: number[][] | undefined

	if (cloudflare?.env.AI) {
		const result = await cloudflare.env.AI.run(MODEL, { text: [trimmed] })
		vectors = (result as { data: number[][] }).data
	} else {
		const accountId = process.env.CLOUDFLARE_ACCOUNT_ID
		const apiToken = process.env.CLOUDFLARE_API_TOKEN
		if (!accountId || !apiToken) {
			throw new Error(
				'No AI binding, and CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN are unset. ' +
					'Semantic search needs one or the other outside the Workers runtime.',
			)
		}
		const response = await fetch(
			`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${MODEL}`,
			{
				method: 'POST',
				headers: {
					Authorization: `Bearer ${apiToken}`,
					'Content-Type': 'application/json',
				},
				body: JSON.stringify({ text: [trimmed] }),
			},
		)
		if (!response.ok) {
			throw new Error(`Workers AI ${response.status}: ${await response.text()}`)
		}
		const payload = (await response.json()) as {
			result?: { data?: number[][] }
		}
		vectors = payload.result?.data
	}

	const vector = vectors?.[0]
	if (!vector || vector.length !== DIMENSIONS) {
		throw new Error(
			`${MODEL} returned ${vector?.length ?? 0} dimensions, expected ${DIMENSIONS}`,
		)
	}
	return vector
}

type VectorMatch = { id: string; score: number }

function restTarget() {
	const accountId = process.env.CLOUDFLARE_ACCOUNT_ID
	const apiToken = process.env.CLOUDFLARE_API_TOKEN
	if (!accountId || !apiToken) {
		throw new Error(
			'No VECTORIZE binding, and CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN are unset. ' +
				'Semantic search needs one or the other outside the Workers runtime.',
		)
	}
	const index = process.env.VECTORIZE_INDEX ?? DEFAULT_REST_INDEX
	return {
		url: `https://api.cloudflare.com/client/v4/accounts/${accountId}/vectorize/v2/indexes/${index}`,
		headers: {
			Authorization: `Bearer ${apiToken}`,
			'Content-Type': 'application/json',
		},
	}
}

async function restCall<T>(path: string, body: unknown): Promise<T> {
	const { url, headers } = restTarget()
	const response = await fetch(`${url}/${path}`, {
		method: 'POST',
		headers,
		body: JSON.stringify(body),
	})
	if (!response.ok) {
		throw new Error(`Vectorize ${response.status}: ${await response.text()}`)
	}
	return ((await response.json()) as { result: T }).result
}

/**
 * Nearest stored vectors to `vector`, by cosine similarity. Uses the Worker's
 * binding, or the REST API in the Node harness — the same split as `embedQuery`.
 */
export async function queryVectors(
	vector: number[],
	{
		topK,
		filter,
	}: { topK: number; filter?: Record<string, string | number | boolean> },
): Promise<Array<VectorMatch>> {
	const options = {
		topK: Math.min(topK, MAX_TOP_K),
		returnValues: false,
		returnMetadata: 'none' as const,
		...(filter ? { filter } : {}),
	}
	const index = getCloudflareContext()?.env.VECTORIZE
	const result = index
		? await index.query(vector, options)
		: await restCall<{ matches: Array<VectorMatch> }>('query', {
				vector,
				...options,
			})
	return result.matches.map((match) => ({ id: match.id, score: match.score }))
}

/** Stored vectors by id. Ids Vectorize does not hold are simply absent. */
export async function getVectors(
	ids: Array<string>,
): Promise<Array<{ id: string; values: number[] }>> {
	const index = getCloudflareContext()?.env.VECTORIZE
	const found: Array<{ id: string; values: number[] }> = []
	// getByIds takes at most 20 ids per call.
	for (let start = 0; start < ids.length; start += 20) {
		const chunk = ids.slice(start, start + 20)
		const vectors = index
			? await index.getByIds(chunk)
			: await restCall<Array<{ id: string; values: number[] }>>('get_by_ids', {
					ids: chunk,
				})
		for (const vector of vectors) {
			if (vector.values) {
				found.push({ id: vector.id, values: Array.from(vector.values) })
			}
		}
	}
	return found
}

/**
 * Vector matches resolved to their works and levels through the ledger, in the
 * order Vectorize ranked them. A match the ledger has no row for — a vector
 * whose interpretation has since been deleted — is dropped.
 */
export async function resolveMatches(matches: Array<VectorMatch>) {
	if (matches.length === 0) return []
	const rows = await prisma.interpretationEmbedding.findMany({
		where: { interpretationId: { in: matches.map((match) => match.id) } },
		select: { interpretationId: true, resourceId: true, level: true },
	})
	const byId = new Map(rows.map((row) => [row.interpretationId, row]))
	return matches.flatMap((match) => {
		const row = byId.get(match.id)
		if (!row) return []
		return [
			{
				resourceId: row.resourceId,
				level: row.level,
				// bge-m3 emits unit-norm vectors and the index uses cosine, so the
				// score is the similarity and its complement is the distance.
				similarity: match.score,
				distance: 1 - match.score,
			},
		]
	})
}

/**
 * Returns the works whose readings are closest to `query`, nearest first, one
 * row per work, and whether the scan ran into Vectorize's ceiling — in which
 * case the list is the nearest band, not every work that matches.
 */
export async function searchInterpretations({
	query,
	limit = 20,
	level,
}: {
	query: string
	limit?: number
	/** Restrict to iconographic (2) or iconological (3) readings. */
	level?: 2 | 3
}): Promise<{ hits: Array<SemanticHit>; capped: boolean }> {
	const vector = await embedQuery(query)
	const topK = Math.min(limit * OVERFETCH, MAX_TOP_K)
	const matches = await queryVectors(vector, {
		topK,
		filter: level ? { level } : undefined,
	})

	const best = new Map<number, SemanticHit>()
	for (const hit of await resolveMatches(matches)) {
		const held = best.get(hit.resourceId)
		if (!held || hit.distance < held.distance) best.set(hit.resourceId, hit)
	}
	const hits = [...best.values()]
		.sort((a, b) => a.distance - b.distance)
		.slice(0, limit)
	return { hits, capped: matches.length >= MAX_TOP_K }
}

/**
 * The nearest readings to `query`, one row per reading rather than per work.
 *
 * The same index as `searchInterpretations`, only the collapse is gone, so a
 * work contributes as many points as it has matching readings.
 * `app/routes/archive/atlas.tsx` uses this to light up the projection; it gets
 * at most `MAX_TOP_K` points however many it asks for.
 */
export async function searchInterpretationPoints({
	query,
	limit = MAX_TOP_K,
}: {
	query: string
	limit?: number
}): Promise<Array<SemanticPoint>> {
	const vector = await embedQuery(query)
	const matches = await queryVectors(vector, { topK: limit })
	return (await resolveMatches(matches)).map((hit) => ({
		resourceId: hit.resourceId,
		level: hit.level,
		similarity: hit.similarity,
	}))
}
