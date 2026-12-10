import { type SEOHandle } from '@nasa-gcn/remix-seo'
import { Data, Display } from '#app/components/institute/primitives.tsx'
import { cn } from '#app/utils/misc.tsx'
import {
	countMarks,
	DiffKeyword,
	MarkedText,
	MarkLegend,
	PilotHeader,
	Plate,
	PromptDisclosure,
	RevisionMark,
	RevisionNotice,
	Segmented,
	useHrefWith,
	type MarkPatterns,
	type RevisionMarkKind,
} from './+shared/components.tsx'
import { diffKeywords, type DiffField } from './+shared/keyword-diff.ts'
import {
	keywordsFor,
	manifest,
	modelLabel,
	round5,
	textFor,
	workById,
} from './+shared/pilot.server.ts'
import {
	displayDating,
	mediumGerman,
	runKey,
	type DescriptionSet,
	type ModelTags,
	type TagField,
} from './+shared/schema.ts'
import { type Route } from './+types/round-5.ts'

// Gated by the layout's role check, so it must not be advertised in
// sitemap.xml. remix-seo includes every static route unless told otherwise.
export const handle: SEOHandle = {
	getSitemapEntries: () => null,
}

/**
 * Round 5: the five sheets the museum asked to see before the full run.
 *
 * One page, the five sheets one under the other, because the museum's question
 * is a single one — are these the texts we want for the whole collection? —
 * and answering it means reading five sheets, not browsing forty. Each sheet
 * shows the two texts the full run will produce, and beside each the same
 * model's text from round 3 (the round the museum preferred on saints) or
 * round 4, so what changed can be seen without leaving the page. Above them,
 * what to look at on that sheet; below, the names, places and history in the
 * keywords, as a diff against the round compared.
 *
 * Language, length, marks and the round compared are in the URL, like every
 * other page here, so a comparison can be sent as a link.
 */

export const meta: Route.MetaFunction = () => [
	{ title: 'Round 5 · Städel research · Candid Garden' },
	{ name: 'robots', content: 'noindex, nofollow' },
]

const LANGUAGES = [
	{ id: 'german', label: 'Deutsch', tag: 'de' },
	{ id: 'english', label: 'English', tag: 'en' },
] as const
type LanguageId = (typeof LANGUAGES)[number]['id']
type Length = 'long' | 'short'
type Compare = 'round3' | 'round4' | 'both' | 'none'

const parseLanguage = (value: string | null): LanguageId =>
	value === 'english' ? 'english' : 'german'
const parseLength = (value: string | null): Length =>
	value === 'short' ? 'short' : 'long'
const parseCompare = (value: string | null): Compare =>
	value === 'round4' || value === 'both' || value === 'none' ? value : 'round3'

const TEXT_APPROACHES = [
	{
		id: 'direct',
		label: 'Written directly from the image',
		short: 'Direct',
	},
	{
		id: 'fromKeywords',
		label: 'Written from the keywords',
		short: 'From the keywords',
	},
] as const

/**
 * The keyword values the round-5 changes are about: named people, and the
 * places and history in the subject and the associations. The rest of the
 * record is unchanged in kind and would bury these.
 */
const FOCUS: Array<{ field: TagField; types?: Array<string>; label: string }> =
	[
		{ field: 'Ikon.Person.Name', label: 'Named persons' },
		{ field: 'Ikon.Thema', types: ['Geografie'], label: 'Places' },
		{ field: 'Assoziation.Person', label: 'Associated persons' },
		{
			field: 'Assoziation.Thema',
			types: ['Geografie', 'Geschichte'],
			label: 'Associated places and history',
		},
	]

function focusDiff(before: ModelTags | null, after: ModelTags) {
	const diff = diffKeywords(before ?? { fields: {}, flags: [] }, {
		fields: after.fields,
		flags: after.flags,
	})
	return FOCUS.map((focus) => {
		const field: DiffField | undefined = diff.fields.find(
			(f) => f.field === focus.field,
		)
		const values = (field?.groups ?? [])
			.filter((g) => !focus.types || (g.type && focus.types.includes(g.type)))
			.flatMap((g) => g.values)
		return { key: `${focus.field}-${focus.label}`, label: focus.label, values }
	})
}

type Column = {
	key: string
	mark: RevisionMarkKind
	model: string
	current: boolean
	text: DescriptionSet | null
}

export async function loader({ request }: Route.LoaderArgs) {
	const url = new URL(request.url)
	const language = parseLanguage(url.searchParams.get('lang'))
	const length = parseLength(url.searchParams.get('length'))
	const compare = parseCompare(url.searchParams.get('compare'))
	const marks = url.searchParams.get('marks') !== 'off'

	const compared = (
		compare === 'both'
			? (['round3', 'round4'] as const)
			: compare === 'none'
				? []
				: [compare]
	) as Array<'round3' | 'round4'>
	/** The round the keyword diff is taken against: round 3 unless only 4 is shown. */
	const keywordBase = compare === 'round4' ? 'round4' : 'round3'

	const sheets = round5.works.map((entry) => {
		const work = workById(entry.id)
		if (!work) throw new Error(`round 5: unknown sheet ${entry.id}`)
		const approaches = TEXT_APPROACHES.map((approach) => {
			const columns: Array<Column> = [
				{
					key: 'round5',
					mark: 'round5',
					model: modelLabel(round5.model),
					current: true,
					text: entry.texts[approach.id],
				},
				...compared.map((roundId) => ({
					key: roundId,
					mark: roundId,
					model: modelLabel(round5.model),
					current: false,
					text: textFor(work.id, runKey(roundId, round5.model), approach.id),
				})),
			]
			return { ...approach, columns }
		})
		return {
			work,
			look: entry.look,
			approaches,
			keywords: focusDiff(
				keywordsFor(work.id, runKey(keywordBase, round5.model)),
				entry.keywords,
			),
		}
	})

	return {
		language,
		length,
		compare,
		marks,
		keywordBase,
		date: round5.date,
		model: modelLabel(round5.model),
		patterns: {
			hedge:
				language === 'german' ? manifest.marks.hedgeDe : manifest.marks.hedgeEn,
			technique: manifest.marks.technique,
			conditional:
				language === 'german'
					? manifest.marks.conditionalDe
					: manifest.marks.conditionalEn,
			derogatory:
				language === 'german'
					? manifest.marks.derogatoryDe
					: manifest.marks.derogatoryEn,
		} satisfies MarkPatterns,
		prompts: round5.prompts,
		sheets,
	}
}

type LoaderData = Awaited<ReturnType<typeof loader>>

export default function StadelRound5({ loaderData }: Route.ComponentProps) {
	const { sheets, model } = loaderData
	const hrefWith = useHrefWith()

	return (
		<>
			<PilotHeader
				kind="Round 5 · 10 December 2026 · for your check"
				title="The texts for the full run, on your five sheets"
				lead={
					<>
						These are the texts the full run would write: {model}, one text
						written directly from the image and one written from the keywords,
						in German and English, long and short. Each sheet shows them beside
						the same model’s text from round 3, so you can see what is new;
						switch the comparison to round 4, to both, or off.
					</>
				}
				aside={
					<nav aria-label="The five sheets" className="flex flex-col gap-1">
						<Data className="text-ground-muted mb-1">The five sheets</Data>
						{sheets.map(({ work }) => (
							<a
								key={work.id}
								href={`#${work.id}`}
								className="font-body text-prose-sm hover:text-link no-underline"
							>
								<Data className="text-ground-muted mr-2 tracking-normal">
									{work.objectNumber}
								</Data>
								{work.title}
							</a>
						))}
					</nav>
				}
			/>

			<div className="container flex flex-col gap-12 pt-10 pb-16">
				<RevisionNotice kind="round5" caption="what changed since round 4">
					<ul className="flex list-disc flex-col gap-2 pl-5">
						<li>
							<strong>Saints and places as in round 3.</strong> The round-4
							rules for saints’ attributes and for places, in the texts and in
							the keywords, are undone. Saints are named plainly again where the
							image identifies them.
						</li>
						<li>
							<strong>Kept from round 4:</strong> the banned words, and the
							conditional, or wording that marks a reading as a reading,
							wherever a text uses an associated keyword. „Monstrum“ is allowed,
							as you confirmed.
						</li>
						<li>
							<strong>Only Claude, two texts per sheet.</strong> The syntheses
							are not part of the full run. The evidence list beside each text
							is no longer produced.
						</li>
					</ul>
				</RevisionNotice>

				<Controls data={loaderData} hrefWith={hrefWith} />

				{sheets.map((sheet, index) => (
					<SheetSection
						key={sheet.work.id}
						sheet={sheet}
						index={index}
						data={loaderData}
					/>
				))}

				<div className="flex flex-col gap-2">
					{(['prints', 'drawings'] as const).flatMap((medium) =>
						TEXT_APPROACHES.map((a) => (
							<PromptDisclosure
								key={`${medium}-${a.id}`}
								prompt={loaderData.prompts[medium][a.id]}
								label={`${a.label}: the round-5 prompt for ${mediumGerman(medium)}`}
							/>
						)),
					)}
					{(['prints', 'drawings'] as const).map((medium) => (
						<PromptDisclosure
							key={`${medium}-tags`}
							prompt={loaderData.prompts[medium].tags}
							label={`Keywords: the round-5 prompt for ${mediumGerman(medium)}`}
						/>
					))}
				</div>
			</div>
		</>
	)
}

function Controls({
	data,
	hrefWith,
}: {
	data: LoaderData
	hrefWith: (changes: Record<string, string | number | null>) => string
}) {
	return (
		<div className="border-rule bg-ground sticky top-0 z-10 flex flex-col gap-3 border-t border-b py-4">
			<div className="flex flex-wrap items-end gap-x-8 gap-y-4">
				<Segmented
					label="Compare with"
					current={data.compare}
					options={[
						{
							id: 'round3',
							label: 'Round 3',
							title: 'Round 3 of 5 October, the round you preferred on saints',
						},
						{ id: 'round4', label: 'Round 4' },
						{ id: 'both', label: 'Both' },
						{ id: 'none', label: 'Round 5 only' },
					]}
					hrefFor={(id) => hrefWith({ compare: id === 'round3' ? null : id })}
				/>
				<Segmented
					label="Language"
					current={data.language}
					options={LANGUAGES.map((l) => ({ id: l.id, label: l.label }))}
					hrefFor={(id) => hrefWith({ lang: id === 'german' ? null : id })}
				/>
				<Segmented
					label="Length"
					current={data.length}
					options={[
						{ id: 'long', label: 'Long' },
						{ id: 'short', label: 'Short' },
					]}
					hrefFor={(id) => hrefWith({ length: id === 'long' ? null : id })}
				/>
				<Segmented
					label="Marks"
					current={data.marks ? 'on' : 'off'}
					options={[
						{ id: 'on', label: 'On' },
						{ id: 'off', label: 'Off' },
					]}
					hrefFor={(id) => hrefWith({ marks: id === 'on' ? null : 'off' })}
				/>
			</div>
			{data.marks ? <MarkLegend /> : null}
		</div>
	)
}

function SheetSection({
	sheet,
	index,
	data,
}: {
	sheet: LoaderData['sheets'][number]
	index: number
	data: LoaderData
}) {
	const { work } = sheet
	const lang = LANGUAGES.find((l) => l.id === data.language)!
	const columnCount = sheet.approaches[0]!.columns.length
	return (
		<section
			id={work.id}
			className="border-rule-strong flex scroll-mt-40 flex-col gap-8 border-t pt-10"
		>
			<div className="grid gap-8 lg:grid-cols-12">
				<div className="lg:col-span-4">
					<Plate
						work={work}
						maxHeight="max-h-[45vh]"
						sizes="(min-width: 1024px) 30vw, 90vw"
					/>
				</div>
				<div className="flex flex-col gap-4 lg:col-span-8">
					<Data className="text-ground-muted">
						Sheet {index + 1} of 5 · {work.objectNumber}
					</Data>
					<Display as="h2" size="title" className="break-words hyphens-auto">
						{work.title ?? 'Untitled'}
					</Display>
					<p className="font-body text-prose-sm italic">
						{work.artist ?? 'Unattributed'}
						{', '}
						<span className="not-italic">
							{displayDating(work.notBefore, work.notAfter)}
						</span>
					</p>
					<aside className="border-link flex flex-col gap-2 border-l-2 pl-4">
						<Data className="text-link">What to look at</Data>
						<ul className="font-body text-prose-sm flex list-disc flex-col gap-1.5 pl-5">
							{sheet.look.map((line) => (
								<li key={line}>{line}</li>
							))}
						</ul>
					</aside>
				</div>
			</div>

			{sheet.approaches.map((approach) => (
				<div key={approach.id} className="flex flex-col gap-4">
					<header className="border-rule-strong flex flex-wrap items-baseline justify-between gap-x-4 border-b pb-2">
						<Display as="h3" size="title" className="text-[1.0625rem]">
							{approach.label}
						</Display>
						<Data className="text-ground-muted normal-case">
							{lang.label} · {data.length === 'long' ? 'long' : 'short'}
						</Data>
					</header>
					<div
						className={cn(
							'grid gap-x-8 gap-y-8',
							columnCount === 2 && 'md:grid-cols-2',
							columnCount === 3 && 'md:grid-cols-2 xl:grid-cols-3',
						)}
					>
						{approach.columns.map((column) => (
							<TextColumn
								key={column.key}
								column={column}
								text={column.text?.[data.language][data.length] ?? null}
								length={data.length}
								lang={lang.tag}
								marks={data.marks}
								patterns={data.patterns}
								places={work.places}
							/>
						))}
					</div>
				</div>
			))}

			<KeywordFocus
				rows={sheet.keywords}
				base={data.keywordBase === 'round4' ? 'Round 4' : 'Round 3'}
			/>
		</section>
	)
}

/**
 * The length band a text falls in: the long text aims at 350–550 characters
 * and may take up to 650 on a rich sheet; the short one stays under 500.
 */
function band(length: Length, n: number) {
	if (length === 'short') {
		return n > 500
			? { label: 'over 500', warn: true }
			: { label: 'within 500', warn: false }
	}
	if (n <= 550) return { label: 'within 550', warn: false }
	if (n <= 650) return { label: 'rich-sheet room', warn: false }
	return { label: 'over 650', warn: true }
}

function TextColumn({
	column,
	text,
	length,
	lang,
	marks,
	patterns,
	places,
}: {
	column: Column
	text: string | null
	length: Length
	lang: string
	marks: boolean
	patterns: MarkPatterns
	places: Array<string>
}) {
	const counts = text ? countMarks(text, patterns, places) : null
	const b = text ? band(length, text.length) : null
	return (
		<article
			lang={lang}
			className={cn(
				'flex flex-col gap-3',
				column.current ? 'border-link border-l-2 pl-4' : 'opacity-90',
			)}
		>
			<header className="border-rule flex flex-col gap-1 border-b pb-2">
				<div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
					<Data className="tracking-[0.16em]">
						{column.current ? 'For the full run' : 'For comparison'}
					</Data>
					<RevisionMark kind={column.mark} />
				</div>
				{text && b && counts ? (
					<Data className="text-ground-muted flex flex-wrap gap-x-3 tracking-normal normal-case tabular-nums">
						<span className={b.warn ? 'text-stamp-fg' : undefined}>
							{text.length} chars · {b.label}
						</span>
						{counts.conditional ? (
							<span>{counts.conditional} conditional</span>
						) : null}
						{counts.hedge ? (
							<span className="text-stamp-fg">
								{counts.hedge} hedge{counts.hedge > 1 ? 's' : ''}
							</span>
						) : null}
						{counts.derogatory ? (
							<span className="text-stamp-fg">
								{counts.derogatory} banned word
								{counts.derogatory > 1 ? 's' : ''}
							</span>
						) : null}
						{counts.technique ? (
							<span
								className="text-stamp-fg"
								title="Check the word: a depicted quill matches too"
							>
								{counts.technique} technique?
							</span>
						) : null}
					</Data>
				) : null}
			</header>
			{text ? (
				<p
					className={cn(
						'font-body whitespace-pre-line',
						column.current ? 'text-prose' : 'text-prose-sm',
					)}
				>
					<MarkedText
						text={text}
						patterns={patterns}
						places={places}
						enabled={marks}
					/>
				</p>
			) : (
				<p className="font-body text-prose-sm text-ground-muted italic">
					No text in this round.
				</p>
			)}
		</article>
	)
}

function KeywordFocus({
	rows,
	base,
}: {
	rows: LoaderData['sheets'][number]['keywords']
	base: string
}) {
	const shown = rows.filter((row) => row.values.length)
	return (
		<div className="flex flex-col gap-3">
			<header className="border-rule flex flex-wrap items-baseline justify-between gap-x-4 border-b pb-2">
				<Data>Names, places and history in the keywords</Data>
				<Data className="text-ground-muted normal-case">
					Round 5 against {base}: + new, struck through dropped
				</Data>
			</header>
			{shown.length ? (
				<dl className="flex flex-col gap-3">
					{shown.map((row) => (
						<div
							key={row.key}
							className="flex flex-wrap items-baseline gap-x-4 gap-y-2"
						>
							<dt className="w-56 shrink-0">
								<Data className="text-ground-muted tracking-normal normal-case">
									{row.label}
								</Data>
							</dt>
							<dd className="flex min-w-0 flex-1 flex-wrap gap-2">
								{row.values.map((value) => (
									<DiffKeyword
										key={`${value.status}-${value.value}`}
										value={value}
									/>
								))}
							</dd>
						</div>
					))}
				</dl>
			) : (
				<p className="font-body text-prose-sm text-ground-muted italic">
					No named persons, places or history in either round’s keywords.
				</p>
			)}
		</div>
	)
}
