import { useCallback, useEffect, useRef, useState } from 'react'
import { Form, Link, data, useNavigation } from 'react-router'
import {
	AtlasCanvas,
	type AtlasHit,
	type AtlasHover,
	type AtlasManifest,
	type AtlasPick,
	type ColorMode,
	type LevelFilter,
} from '#app/components/institute/atlas-canvas.tsx'
import { PANOFSKY } from '#app/components/institute/descent.tsx'
import { Chip, Data } from '#app/components/institute/primitives.tsx'
import { Plate, workHref } from '#app/components/institute/record.tsx'
import { Icon } from '#app/components/ui/icon.tsx'
import { displayPeriod } from '#app/utils/archive.ts'
import { cache, cachified } from '#app/utils/cache.server.ts'
import { pipeHeaders } from '#app/utils/headers.server.ts'
import { getWorkImgSrc } from '#app/utils/misc.tsx'
import { searchInterpretationPoints } from '#app/utils/semantic-search.server.ts'
import { makeTimings } from '#app/utils/timing.server.ts'
import { type AtlasWork } from '../resources/atlas-work.tsx'
import { SENSE_MAX_LENGTH } from './+shared/filters.ts'
import { type Route } from './+types/atlas.ts'

/**
 * §2, taken literally: the atlas is Level III, so it rests on void.
 *
 * The archive index ranks readings into a list. This shows the same 89,800
 * readings as the space they actually occupy — where a phrase lands, and
 * whether it lands in one place or several. The list answers "which works";
 * the atlas answers "is this one idea or three".
 */

/**
 * How many readings a query lights.
 *
 * As many as one Vectorize query returns. A list is read and a constellation is
 * only seen, so more would read better — below a couple of hundred the lit
 * points start to look like scattered dust rather than a shape — but 100 is
 * the service's ceiling (`MAX_TOP_K` in semantic-search.server.ts, not imported
 * because the page component reads this too), and a query cannot page past it.
 */
const ATLAS_POINTS = 100

export const meta: Route.MetaFunction = () => [
	{ title: 'Atlas · Candid Garden' },
	{
		name: 'description',
		content:
			'89,800 iconographic and iconological readings projected into three dimensions with UMAP. A search lights points in a fixed map rather than reordering a list.',
	},
]

export async function loader({ request }: Route.LoaderArgs) {
	const timings = makeTimings('atlas')
	const url = new URL(request.url)
	const query = (url.searchParams.get('sense') ?? '')
		.trim()
		.slice(0, SENSE_MAX_LENGTH)

	if (!query) {
		return data(
			{ query: '', hits: [] as Array<AtlasHit>, error: null },
			{ headers: { 'Server-Timing': timings.toString() } },
		)
	}

	try {
		const hits = await cachified({
			key: `atlas:sense:v2:${await queryDigest(query)}`,
			cache,
			timings,
			ttl: 1000 * 60 * 60,
			staleWhileRevalidate: 1000 * 60 * 60 * 6,
			getFreshValue: () =>
				searchInterpretationPoints({ query, limit: ATLAS_POINTS }),
		})
		return data(
			{ query, hits, error: null },
			{ headers: { 'Server-Timing': timings.toString() } },
		)
	} catch (error) {
		// Same contract as the index: an outage costs the reader the highlight,
		// not the map. The projection is a static file and owes nothing to
		// Workers AI or to the vector index.
		console.error('atlas sense search failed', error)
		return data(
			{
				query,
				hits: [] as Array<AtlasHit>,
				error: 'The reading index could not be consulted, so nothing is lit.',
			},
			{ headers: { 'Server-Timing': timings.toString() } },
		)
	}
}

async function queryDigest(query: string): Promise<string> {
	const bytes = new TextEncoder().encode(query)
	const hash = await crypto.subtle.digest('SHA-256', bytes)
	return [...new Uint8Array(hash)]
		.slice(0, 12)
		.map((byte) => byte.toString(16).padStart(2, '0'))
		.join('')
}

export const headers: Route.HeadersFunction = pipeHeaders

type Label = {
	id: number
	title: string | null
	artist: string | null
	notBefore: number | null
	notAfter: number | null
}

/** How long the pointer has to rest on a point before its label is asked for. */
const LABEL_DWELL_MS = 120

/** After this, the dialog stops waiting and offers to try again. */
const WORK_TIMEOUT_MS = 10_000

export default function Atlas({ loaderData }: Route.ComponentProps) {
	const { query, hits, error } = loaderData
	const navigation = useNavigation()
	const [colorMode, setColorMode] = useState<ColorMode>('uniform')
	const [levelFilter, setLevelFilter] = useState<LevelFilter>('both')
	const [manifest, setManifest] = useState<AtlasManifest | null>(null)
	const [hover, setHover] = useState<AtlasHover>(null)
	const [label, setLabel] = useState<Label | null>(null)
	const [selection, setSelection] = useState<AtlasPick | null>(null)

	const searching =
		navigation.state === 'loading' &&
		navigation.location?.pathname === '/archive/atlas'

	// Labels are fetched per hovered point and remembered for the session, so
	// crossing the same cluster twice costs one request, not two.
	const labelCache = useRef(new Map<number, Label>())

	// A request goes out only once the pointer settles on a point, and is never
	// cancelled once sent. Sweeping across a dense cluster used to start and
	// abort a request for every point crossed, dozens a second; on HTTP/3
	// Firefox then stalled the connection, and the next request on it (the
	// click's dialog) hung in the browser for minutes without reaching
	// Cloudflare. A label is ~150 bytes: letting a stale one land in the cache
	// costs nothing, and resetting the stream is what hurt.
	useEffect(() => {
		if (!hover) {
			setLabel(null)
			return
		}
		const cached = labelCache.current.get(hover.resourceId)
		if (cached) {
			setLabel(cached)
			return
		}
		setLabel(null)
		let current = true
		const timer = setTimeout(() => {
			fetch(`/resources/atlas-label?id=${hover.resourceId}`)
				.then((response) =>
					response.ok ? (response.json() as Promise<Label>) : null,
				)
				.then((value) => {
					if (!value) return
					labelCache.current.set(value.id, value)
					if (current) setLabel(value)
				})
				.catch(() => {})
		}, LABEL_DWELL_MS)
		return () => {
			current = false
			clearTimeout(timer)
		}
	}, [hover])

	// A click opens the work in a dialog over the map rather than leaving for
	// the dossier: most points are glanced at, not studied, and every trip to
	// the dossier used to cost the reader the view they had turned the map to.
	const onSelect = useCallback((pick: AtlasPick | null) => {
		setSelection(pick)
	}, [])
	const closeDialog = useCallback(() => setSelection(null), [])
	const onReady = useCallback(
		(loaded: AtlasManifest) => setManifest(loaded),
		[],
	)

	return (
		<div className="register-void relative h-[calc(100vh-4rem)] w-full overflow-hidden">
			<AtlasCanvas
				hits={hits}
				colorMode={colorMode}
				levelFilter={levelFilter}
				selected={selection}
				onHover={setHover}
				onSelect={onSelect}
				onReady={onReady}
			/>

			{/* The console. Overlaid rather than beside, because the map wants the
			    whole viewport and the controls are four fields. */}
			<div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-6">
				<div className="pointer-events-auto flex flex-wrap items-start gap-6">
					{/* A scrim, because the cloud reaches the corners and unbacked type
					    over a field of points is unreadable wherever one lands behind a
					    letter. Void at 80% rather than a blur: the ground stays the
					    ground, and the points behind it stay faintly visible. */}
					<div className="bg-ground/80 max-w-md p-3">
						{/* The chip's own name, in the same mono the descent uses for its
						    level markers — and carrying no numeral, because the sequence
						    stops at III and this is not the next term in it. */}
						<p className="text-ground-muted font-mono text-[10px] tracking-[0.2em] uppercase">
							Latent space
						</p>
						<h1 className="text-ground-fg mt-1 font-serif text-2xl">Atlas</h1>
						<p className="text-ground-muted mt-1 max-w-sm font-mono text-[11px] leading-relaxed">
							{manifest
								? `${manifest.count.toLocaleString()} readings of ${manifest.works.toLocaleString()} works, projected from 1,024 dimensions to 3 with UMAP. The layout is fixed; a search lights it.`
								: 'Loading the projection.'}
						</p>
						{/* What the space is of, stated before anything is read off it: the
						    vectors are of the readings, which are text a model wrote about
						    the pictures. No image was embedded. A map of language about art
						    is a different object from a map of art, and the difference is
						    invisible in the picture. */}
						<p className="text-ground-muted mt-2 max-w-sm font-mono text-[11px] leading-relaxed">
							Not a fourth level — Panofsky described three. This is where those
							readings are held: the space the embedding model puts its own
							prose in, flattened to 3 of its 1,024 dimensions. It maps what has
							been written about the works, not the works.{' '}
							<Link
								to="/archive"
								className="hover:text-link underline underline-offset-4"
							>
								Back to the index
							</Link>
							.
						</p>

						<Form method="get" className="mt-4 flex items-center gap-2">
							<input
								type="search"
								name="sense"
								defaultValue={query}
								maxLength={SENSE_MAX_LENGTH}
								placeholder="a phrase — e.g. grief at a graveside"
								aria-label="Search the readings by meaning"
								className="border-rule text-ground-fg placeholder:text-ground-muted focus:border-link w-72 border bg-transparent px-3 py-2 font-mono text-xs focus:outline-none"
							/>
							<button
								type="submit"
								className="border-rule text-ground-fg hover:border-link hover:text-link border px-3 py-2 font-mono text-xs"
							>
								{searching ? 'Searching…' : 'Light'}
							</button>
							{query ? (
								<Link
									to="/archive/atlas"
									className="text-ground-muted hover:text-link font-mono text-xs underline underline-offset-4"
								>
									clear
								</Link>
							) : null}
						</Form>

						{error ? (
							<p className="text-stamp-fg mt-2 font-mono text-[11px]">
								{error}
							</p>
						) : query ? (
							<p className="text-ground-muted mt-2 font-mono text-[11px]">
								{hits.length.toLocaleString()} readings lit
								{hits.length >= ATLAS_POINTS ? ' (the ceiling)' : ''} · nearest{' '}
								{(hits[0]?.similarity ?? 0).toFixed(3)} cosine
							</p>
						) : null}
					</div>

					<Controls
						colorMode={colorMode}
						setColorMode={setColorMode}
						levelFilter={levelFilter}
						setLevelFilter={setLevelFilter}
					/>
				</div>

				<div className="flex items-end justify-between gap-6">
					<Legend
						colorMode={colorMode}
						hasQuery={Boolean(query) && hits.length > 0}
						manifest={manifest}
					/>
					{/* Kept clear of the bottom-right corner, where the theme control
					    and the dev indicator sit. */}
					<p className="bg-ground/80 text-ground-muted mr-16 max-w-60 p-3 text-right font-mono text-[10px] leading-relaxed">
						Drag to rotate · scroll to zoom in to the neighborhoods · click a
						point to read about it.
						<br />
						Near means near; far is only approximately far.
					</p>
				</div>
			</div>

			{hover ? (
				<div
					className="border-rule bg-ground/95 pointer-events-none absolute z-10 max-w-xs border px-3 py-2"
					style={{
						left: Math.min(hover.x + 16, window.innerWidth - 280),
						top: hover.y + 16,
					}}
				>
					<p className="text-ground-fg font-serif text-sm">
						{label?.title ?? '…'}
					</p>
					<p className="text-ground-muted mt-0.5 font-mono text-[10px]">
						{label?.artist ?? ''}
						{label?.notBefore ? ` · ${label.notBefore}` : ''}
					</p>
					<p className="text-ground-muted mt-1 font-mono text-[10px]">
						Level {hover.level === 3 ? 'III' : 'II'}
						{hover.spread === null
							? ' · single reading'
							: ` · spread ${hover.spread.toFixed(3)}`}
					</p>
					{hover.neighborhood ? (
						<p className="text-ground-fg mt-1 font-serif text-xs italic">
							{hover.neighborhood.name}
						</p>
					) : null}
				</div>
			) : null}

			{selection ? <WorkDialog pick={selection} onClose={closeDialog} /> : null}
		</div>
	)
}

/** Works fetched once per visit, so going back to a point costs nothing. */
const workCache = new Map<number, AtlasWork>()

/**
 * The work behind a clicked point, abridged.
 *
 * Non-modal, and docked to the side of the map rather than centred over it:
 * the reader can keep turning the map and clicking other points, and the
 * dialog follows. Escape, the close button, or a click on empty space closes
 * it. The full dossier is one link away and is the only place the readings
 * appear whole.
 */
function WorkDialog({
	pick,
	onClose,
}: {
	pick: AtlasPick
	onClose: () => void
}) {
	const { resourceId } = pick
	const [work, setWork] = useState<AtlasWork | null>(
		() => workCache.get(resourceId) ?? null,
	)
	const [failed, setFailed] = useState(false)
	const [attempt, setAttempt] = useState(0)
	const dialogRef = useRef<HTMLDialogElement>(null)

	// Like the hover labels, a superseded request is left to finish into the
	// cache rather than cancelled. Only a request that has stalled is aborted,
	// and then the reader is offered another go instead of an endless wait.
	useEffect(() => {
		setFailed(false)
		const cached = workCache.get(resourceId)
		if (cached) return setWork(cached)
		setWork(null)
		let current = true
		const abort = new AbortController()
		const timer = setTimeout(() => abort.abort(), WORK_TIMEOUT_MS)
		fetch(`/resources/atlas-work?id=${resourceId}`, { signal: abort.signal })
			.then((response) => {
				if (!response.ok) throw new Error(String(response.status))
				return response.json() as Promise<AtlasWork>
			})
			.then((value) => {
				workCache.set(value.id, value)
				if (current) setWork(value)
			})
			.catch(() => {
				if (current) setFailed(true)
			})
			.finally(() => clearTimeout(timer))
		return () => {
			current = false
		}
	}, [resourceId, attempt])

	// Focus follows the reader into each newly opened work, so a keyboard or
	// screen-reader user lands on it; the map itself has no keyboard reach.
	useEffect(() => {
		dialogRef.current?.focus({ preventScroll: true })
	}, [resourceId])

	useEffect(() => {
		function onKeyDown(event: KeyboardEvent) {
			if (event.key === 'Escape') onClose()
		}
		document.addEventListener('keydown', onKeyDown)
		return () => document.removeEventListener('keydown', onKeyDown)
	}, [onClose])

	const src = work ? getWorkImgSrc(work.objectKey) : null
	// The reading that was clicked comes first; the work's other one follows.
	const readings = work
		? [...work.readings].sort(
				(a, b) =>
					Number(b.level === pick.level) - Number(a.level === pick.level),
			)
		: []

	return (
		<dialog
			ref={dialogRef}
			open
			tabIndex={-1}
			aria-labelledby="atlas-work-title"
			aria-busy={!work && !failed}
			className="border-rule bg-ground text-ground-fg fixed inset-x-3 top-auto bottom-3 z-20 m-0 flex h-auto max-h-[65svh] w-auto flex-col overflow-hidden border p-0 shadow-[0_0_0_1px_var(--void)] outline-none md:absolute md:inset-x-auto md:top-6 md:right-6 md:bottom-24 md:max-h-none md:w-[26rem]"
		>
			<div className="border-rule flex items-start justify-between gap-3 border-b px-4 py-3">
				<div className="min-w-0">
					<Data className="text-ground-muted block text-[10px]">
						{pick.region?.name ?? 'Out on its own'}
					</Data>
					{pick.neighborhood ? (
						<p className="font-body mt-0.5 truncate text-sm italic">
							{pick.neighborhood.name}
						</p>
					) : null}
				</div>
				<button
					type="button"
					onClick={onClose}
					aria-label="Close"
					title="Close (Esc)"
					className="border-rule hover:border-link hover:text-link focus-visible:border-link flex size-8 shrink-0 items-center justify-center border focus-visible:outline-none"
				>
					<Icon name="cross-1" className="size-3.5" />
				</button>
			</div>

			<div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 py-4">
				{failed ? (
					<div className="flex flex-col items-start gap-3">
						<Data className="text-stamp-fg">
							This record could not be retrieved.
						</Data>
						<button
							type="button"
							onClick={() => setAttempt((n) => n + 1)}
							className="border-rule hover:border-link hover:text-link focus-visible:border-link font-data border px-3 py-1.5 text-xs tracking-[0.12em] uppercase focus-visible:outline-none"
						>
							Try again
						</button>
					</div>
				) : !work ? (
					<Data className="text-ground-muted animate-pulse">
						Retrieving record {resourceId}…
					</Data>
				) : (
					<>
						{src ? (
							<div className="flex justify-center">
								<Plate
									work={{
										id: work.id,
										title: work.title,
										artist: work.artist,
										notBefore: work.notBefore,
										notAfter: work.notAfter,
										institution: work.institution,
										objectKey: work.objectKey,
										motifs: work.motifs,
									}}
									src={src}
									maxHeight="max-h-52"
									sizes="26rem"
								/>
							</div>
						) : null}

						<div>
							<h2
								id="atlas-work-title"
								className="font-display text-xl leading-tight uppercase"
							>
								{work.title ?? 'Untitled'}
							</h2>
							{work.titleEn ? (
								<p className="font-body text-ground-muted mt-0.5 text-sm">
									{work.titleEn}
								</p>
							) : null}
							<p className="font-body mt-1 italic">
								{work.artist ?? 'Unknown maker'}
							</p>
							<Data className="text-ground-muted mt-1 block">
								{displayPeriod(work.notBefore, work.notAfter)}
								{work.institution ? ` · ${work.institution}` : ''}
							</Data>
						</div>

						{readings.length ? (
							<div className="flex flex-col gap-3">
								{readings.map((reading) => (
									<figure
										key={reading.level}
										className={
											reading.level === pick.level
												? 'border-link border-l-2 pl-3'
												: 'border-rule border-l pl-3'
										}
									>
										<figcaption>
											<Data className="text-ground-muted">
												Level {PANOFSKY[reading.level].numeral} ·{' '}
												{PANOFSKY[reading.level].gloss}
												{reading.source === 'MODEL' ? ' · machine-written' : ''}
											</Data>
										</figcaption>
										<p className="font-body mt-1 text-[0.95rem] leading-snug">
											{reading.excerpt}
										</p>
									</figure>
								))}
							</div>
						) : (
							<Data className="text-ground-muted">
								No reading on file for this work.
							</Data>
						)}

						{work.motifs.length ? (
							<div>
								<Data className="text-ground-muted mb-2 block">
									Strongest motifs
								</Data>
								<div className="flex flex-wrap gap-1.5">
									{work.motifs.map((motif) => (
										<Chip
											key={motif}
											label={motif}
											to={`/?motif=${encodeURIComponent(motif)}`}
										/>
									))}
								</div>
							</div>
						) : null}
					</>
				)}
			</div>

			<div className="border-rule border-t px-4 py-3">
				<Link
					to={workHref(resourceId)}
					className="font-data text-data-sm hover:text-link tracking-[0.12em] uppercase underline underline-offset-4"
				>
					Open the full dossier →
				</Link>
			</div>
		</dialog>
	)
}

function Controls({
	colorMode,
	setColorMode,
	levelFilter,
	setLevelFilter,
}: {
	colorMode: ColorMode
	setColorMode: (mode: ColorMode) => void
	levelFilter: LevelFilter
	setLevelFilter: (filter: LevelFilter) => void
}) {
	return (
		<div className="bg-ground/80 flex flex-col gap-3 p-3 font-mono text-[11px]">
			<Switcher
				label="Colour"
				options={[
					['uniform', 'none'],
					['spread', 'interpretive spread'],
				]}
				value={colorMode}
				onChange={(value) => setColorMode(value as ColorMode)}
			/>
			<Switcher
				label="Level"
				options={[
					['both', 'both'],
					['2', 'II'],
					['3', 'III'],
				]}
				value={String(levelFilter)}
				onChange={(value) =>
					setLevelFilter(value === 'both' ? 'both' : (Number(value) as 2 | 3))
				}
			/>
		</div>
	)
}

function Switcher({
	label,
	options,
	value,
	onChange,
}: {
	label: string
	options: Array<[string, string]>
	value: string
	onChange: (value: string) => void
}) {
	return (
		<div className="flex items-center gap-2">
			<span className="text-ground-muted">{label}</span>
			<div className="border-rule flex border">
				{options.map(([key, text]) => (
					<button
						key={key}
						type="button"
						aria-pressed={value === key}
						onClick={() => onChange(key)}
						className={
							value === key
								? 'bg-ground-fg text-ground px-2 py-1'
								: 'text-ground-fg hover:text-link px-2 py-1'
						}
					>
						{text}
					</button>
				))}
			</div>
		</div>
	)
}

/**
 * Identity is never carried by colour alone here: the legend is always present,
 * level is a filter rather than a hue, and the one accent means exactly one
 * thing.
 */
function Legend({
	colorMode,
	hasQuery,
	manifest,
}: {
	colorMode: ColorMode
	hasQuery: boolean
	manifest: AtlasManifest | null
}) {
	return (
		<div className="bg-ground/80 text-ground-muted flex flex-col gap-1.5 p-3 font-mono text-[10px]">
			{hasQuery ? (
				<span className="flex items-center gap-2">
					<span
						className="inline-block h-2 w-2 rounded-full"
						style={{ backgroundColor: '#8B87FF' }}
					/>
					matched — brighter is nearer
				</span>
			) : null}
			{colorMode === 'spread' ? (
				<span className="flex flex-col gap-1">
					<span className="flex items-center gap-2">
						<span
							className="inline-block h-2 w-16"
							style={{
								backgroundImage: 'linear-gradient(to right, #4F4F5C, #8B87FF)',
							}}
						/>
						level II → III cosine distance,{' '}
						{manifest ? manifest.spreadFloor.toFixed(2) : '—'} →{' '}
						{manifest ? manifest.spreadCeiling.toFixed(2) : '—'} (the 1st to
						99th percentile; measured in 1,024 dimensions, not in this picture)
					</span>
					<span className="flex items-center gap-2">
						<span
							className="inline-block h-2 w-2 rounded-full"
							style={{ backgroundColor: '#474745' }}
						/>
						{manifest
							? `${(manifest.count - 2 * manifest.pairedWorks).toLocaleString()} single readings — no spread to report`
							: 'single readings'}
					</span>
				</span>
			) : (
				<span className="flex items-center gap-2">
					<span
						className="inline-block h-2 w-2 rounded-full"
						style={{ backgroundColor: '#E8E5DE' }}
					/>
					one reading · larger points are level II
				</span>
			)}
		</div>
	)
}
