/**
 * D1 and Vectorize from Node scripts, over Cloudflare's REST API.
 *
 * Scripts have no Worker around them and so no bindings. The token needs
 * "D1: Edit", "Vectorize: Edit" and, for embedding, "Workers AI: Read"; it is
 * read from CLOUDFLARE_API_TOKEN beside CLOUDFLARE_ACCOUNT_ID in `.env`.
 *
 * The ids below must match `wrangler.jsonc`.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const TARGETS = {
	staging: {
		database: 'candidgarden-staging',
		databaseId: '79cfac11-279a-4841-aa03-b9b189acfd30',
		vectorIndex: 'candidgarden-interpretations-staging',
	},
	production: {
		database: 'candidgarden-production',
		databaseId: 'c0b5b01b-eb11-44d7-a457-25fafd8fd5a0',
		vectorIndex: 'candidgarden-interpretations',
	},
}

export function target(name) {
	const found = TARGETS[name]
	if (!found) {
		throw new Error(
			`Unknown target "${name}"; expected one of ${Object.keys(TARGETS).join(', ')}`,
		)
	}
	return found
}

function account() {
	const accountId = process.env.CLOUDFLARE_ACCOUNT_ID
	const apiToken = process.env.CLOUDFLARE_API_TOKEN
	if (!accountId || !apiToken) {
		throw new Error(
			'CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required',
		)
	}
	return { accountId, apiToken }
}

async function call(path, { body, contentType = 'application/json' } = {}) {
	const { accountId, apiToken } = account()
	let lastError
	// The API answers bursts with 429 and the odd 5xx; a long pass should not
	// die on either.
	for (let attempt = 0; attempt < 5; attempt++) {
		if (attempt > 0) await new Promise((r) => setTimeout(r, 2 ** attempt * 500))
		const response = await fetch(
			`https://api.cloudflare.com/client/v4/accounts/${accountId}/${path}`,
			{
				method: 'POST',
				headers: {
					Authorization: `Bearer ${apiToken}`,
					'Content-Type': contentType,
				},
				body,
			},
		)
		if (response.ok) return (await response.json()).result
		lastError = new Error(
			`${path}: ${response.status} ${await response.text()}`,
		)
		if (response.status < 500 && response.status !== 429) break
	}
	throw lastError
}

/** Runs one statement against a D1 database and returns its rows. */
export async function d1Query(databaseId, sql, params = []) {
	const result = await call(`d1/database/${databaseId}/query`, {
		body: JSON.stringify({ sql, params }),
	})
	return result[0]?.results ?? []
}

/** A SQLite literal, for statements too wide for D1's 100 bound parameters. */
export function sqlLiteral(value) {
	if (value === null || value === undefined) return 'NULL'
	if (typeof value === 'number') return String(value)
	if (typeof value === 'bigint') return value.toString()
	if (typeof value === 'boolean') return value ? '1' : '0'
	if (value instanceof Date) return `'${sqliteDate(value)}'`
	if (Buffer.isBuffer(value)) return `X'${value.toString('hex')}'`
	return `'${String(value).replaceAll("'", "''")}'`
}

/**
 * The DateTime format Prisma's SQLite adapters write. SQLite compares dates as
 * text, so every row has to use exactly this one.
 */
export function sqliteDate(date) {
	return date.toISOString().replace('Z', '+00:00')
}

/** Upserts vectors (`{ id, values, metadata }`) into a Vectorize index. */
export async function vectorizeUpsert(indexName, vectors) {
	// The HTTP API takes at most 5,000 vectors per request.
	for (let start = 0; start < vectors.length; start += 5000) {
		const ndjson = vectors
			.slice(start, start + 5000)
			.map((vector) => JSON.stringify(vector))
			.join('\n')
		await call(`vectorize/v2/indexes/${indexName}/upsert`, {
			body: ndjson,
			contentType: 'application/x-ndjson',
		})
	}
}

let driftPool
/**
 * The metadata every interpretation vector carries. `drift` marks works the
 * drift may deal (deck.json's `poolWorks`), which
 * `app/routes/archive/+shared/drift.server.ts` filters on inside the query.
 * Rebuilding the deck therefore means re-upserting the affected vectors.
 */
export function vectorMetadata(resourceId, level) {
	driftPool ??= new Set(
		JSON.parse(readFileSync(resolve('app/data/drift/deck.json'), 'utf8'))
			.poolWorks,
	)
	return { resourceId, level, drift: driftPool.has(resourceId) }
}
