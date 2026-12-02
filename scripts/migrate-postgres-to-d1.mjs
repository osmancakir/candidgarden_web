/**
 * One-off copy of the PostgreSQL database (RDS) into D1 and Vectorize.
 *
 * Three phases, each rerunnable, all writing under `.d1-import/`:
 *
 *   export  Postgres → candidgarden.db, a local SQLite file built from
 *           prisma/migrations, and vectors.ndjson, one line per stored
 *           bge-m3 vector with the metadata the Worker filters on. The SQLite
 *           file is a working local database in its own right: point
 *           DATABASE_URL at it to run the app against real data.
 *   sql     candidgarden.db → data.sql, INSERT statements for
 *           `wrangler d1 execute --file`.
 *   verify  Compares every table's row count in D1 against candidgarden.db.
 *
 *   node --env-file=.env scripts/migrate-postgres-to-d1.mjs export [--source-url postgresql://…]
 *   node --env-file=.env scripts/migrate-postgres-to-d1.mjs sql
 *   node --env-file=.env scripts/migrate-postgres-to-d1.mjs verify --env staging
 *
 * Without --source-url, export reads production RDS as cg_admin (see
 * lib/credentials.mjs). The cutover order is in docs/database.md.
 */
import { createWriteStream, mkdirSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import Database from 'better-sqlite3'
import pg from 'pg'
import {
	d1Query,
	sqlLiteral,
	sqliteDate,
	target,
	vectorMetadata,
} from './lib/cloudflare.mjs'
import { configFromUrl, describeTarget, rdsConfig } from './lib/credentials.mjs'
import { applyMigrations } from './lib/local-db.ts'

const OUT = resolve('.d1-import')
const DB_FILE = resolve(OUT, 'candidgarden.db')
const SQL_FILE = resolve(OUT, 'data.sql')
const VECTORS_FILE = resolve(OUT, 'vectors.ndjson')

/** Rows per Postgres round trip on the large tables. */
const PAGE = 20_000
/** D1 rejects statements over 100 KB; leave room. */
const MAX_STATEMENT_BYTES = 90_000

const [phase, ...rest] = process.argv.slice(2)
const option = (name) => {
	const index = rest.indexOf(`--${name}`)
	return index === -1 ? undefined : rest[index + 1]
}

/** Every application table, parents before children, from the SQLite schema. */
function tablesInOrder(db) {
	const tables = db
		.prepare(
			`SELECT name FROM sqlite_master WHERE type = 'table'
			   AND name NOT LIKE 'sqlite_%' AND name <> 'd1_migrations'`,
		)
		.all()
		.map((row) => row.name)
	const parents = new Map(
		tables.map((table) => [
			table,
			db
				.prepare(`PRAGMA foreign_key_list("${table}")`)
				.all()
				.map((fk) => fk.table)
				.filter((parent) => parent !== table),
		]),
	)
	const ordered = []
	const visit = (table) => {
		if (ordered.includes(table)) return
		for (const parent of parents.get(table)) visit(parent)
		ordered.push(table)
	}
	tables.forEach(visit)
	return ordered
}

function columnsOf(db, table) {
	return db.prepare(`PRAGMA table_info("${table}")`).all()
}

/** Postgres values as SQLite and Prisma's SQLite adapters store them. */
function toSqlite(value) {
	if (value === null || value === undefined) return null
	if (value instanceof Date) return sqliteDate(value)
	if (typeof value === 'boolean') return value ? 1 : 0
	if (typeof value === 'bigint') return Number(value)
	return value
}

async function exportPhase() {
	const sourceUrl = option('source-url')
	const config = sourceUrl
		? await configFromUrl(sourceUrl, 'candidgarden-d1-export')
		: await rdsConfig('cg_admin', 'candidgarden-d1-export')
	console.log(`source: ${describeTarget(config)}`)
	// int8 → number: the only int8 column is Passkey.counter, far below 2^53.
	pg.types.setTypeParser(20, (text) => Number(text))
	const source = new pg.Client(config)
	await source.connect()
	await source.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')

	mkdirSync(OUT, { recursive: true })
	for (const suffix of ['', '-wal', '-shm', '-journal']) {
		rmSync(DB_FILE + suffix, { force: true })
	}
	applyMigrations(DB_FILE)
	const db = new Database(DB_FILE)
	db.pragma('journal_mode = WAL')
	db.pragma('synchronous = OFF')
	// The baseline seeds roles and permissions; production's own rows replace them.
	db.exec(
		'DELETE FROM "_PermissionToRole"; DELETE FROM "_RoleToUser"; DELETE FROM "Permission"; DELETE FROM "Role";',
	)

	for (const table of tablesInOrder(db)) {
		const columns = columnsOf(db, table)
		const names = columns.map((c) => `"${c.name}"`).join(', ')
		const insert = db.prepare(
			`INSERT INTO "${table}" (${names}) VALUES (${columns.map(() => '?').join(', ')})`,
		)
		const write = db.transaction((rows) => {
			for (const row of rows) {
				insert.run(columns.map((c) => toSqlite(row[c.name])))
			}
		})

		const keys = columns.filter((c) => c.pk > 0)
		let copied = 0
		if (keys.length === 1) {
			// Keyset paging, so a 5.8M-row table never sits in memory whole.
			const key = `"${keys[0].name}"`
			let last = null
			for (;;) {
				const { rows } = await source.query(
					`SELECT ${names} FROM "${table}"
					  ${last === null ? '' : `WHERE ${key} > $1`}
					  ORDER BY ${key} LIMIT ${PAGE}`,
					last === null ? [] : [last],
				)
				if (rows.length === 0) break
				write(rows)
				copied += rows.length
				last = rows[rows.length - 1][keys[0].name]
				if (rows.length === PAGE)
					process.stdout.write(`\r${table}: ${copied.toLocaleString()}`)
			}
		} else {
			const { rows } = await source.query(`SELECT ${names} FROM "${table}"`)
			write(rows)
			copied = rows.length
		}
		const { rows: count } = await source.query(
			`SELECT count(*)::int AS n FROM "${table}"`,
		)
		const status =
			count[0].n === copied ? 'ok' : `MISMATCH (source ${count[0].n})`
		console.log(`\r${table}: ${copied.toLocaleString()} rows ${status}`)
	}

	console.log('vectors…')
	const out = createWriteStream(VECTORS_FILE)
	let vectors = 0
	let last = ''
	for (;;) {
		const { rows } = await source.query(
			`SELECT interpretation_id, resource_id, level, embedding::real[] AS v
			   FROM "InterpretationEmbedding"
			  WHERE interpretation_id > $1
			  ORDER BY interpretation_id LIMIT 2000`,
			[last],
		)
		if (rows.length === 0) break
		for (const row of rows) {
			const line = JSON.stringify({
				id: row.interpretation_id,
				values: row.v,
				metadata: vectorMetadata(row.resource_id, row.level),
			})
			if (!out.write(line + '\n')) {
				await new Promise((r) => out.once('drain', r))
			}
		}
		vectors += rows.length
		last = rows[rows.length - 1].interpretation_id
		process.stdout.write(`\rvectors: ${vectors.toLocaleString()}`)
	}
	await new Promise((r) => out.end(r))
	console.log(`\rvectors: ${vectors.toLocaleString()} → ${VECTORS_FILE}`)

	await source.query('ROLLBACK')
	await source.end()
	db.pragma('wal_checkpoint(TRUNCATE)')
	db.close()
	console.log(`\nlocal copy: ${DB_FILE}`)
}

async function sqlPhase() {
	const db = new Database(DB_FILE, { readonly: true })
	const out = createWriteStream(SQL_FILE)
	const emit = async (text) => {
		if (!out.write(text)) await new Promise((r) => out.once('drain', r))
	}
	// The migration seeded these; the copied rows replace them.
	await emit(
		'DELETE FROM "_PermissionToRole";\nDELETE FROM "_RoleToUser";\nDELETE FROM "Permission";\nDELETE FROM "Role";\n',
	)
	for (const table of tablesInOrder(db)) {
		const columns = columnsOf(db, table).map((c) => c.name)
		const head = `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(', ')}) VALUES\n`
		let batch = []
		let bytes = head.length
		let rows = 0
		const flush = async () => {
			if (batch.length) await emit(head + batch.join(',\n') + ';\n')
			batch = []
			bytes = head.length
		}
		for (const row of db.prepare(`SELECT * FROM "${table}"`).iterate()) {
			const tuple = `(${columns.map((c) => sqlLiteral(row[c])).join(', ')})`
			if (bytes + tuple.length + 2 > MAX_STATEMENT_BYTES) await flush()
			batch.push(tuple)
			bytes += tuple.length + 2
			rows++
		}
		await flush()
		console.log(`${table}: ${rows.toLocaleString()} rows`)
	}
	await new Promise((r) => out.end(r))
	db.close()
	console.log(`\n${SQL_FILE}`)
}

async function verifyPhase() {
	const destination = target(option('env') ?? 'staging')
	const db = new Database(DB_FILE, { readonly: true })
	let failures = 0
	for (const table of tablesInOrder(db)) {
		const local = db.prepare(`SELECT count(*) AS n FROM "${table}"`).get().n
		const [remote] = await d1Query(
			destination.databaseId,
			`SELECT count(*) AS n FROM "${table}"`,
		)
		const ok = remote?.n === local
		if (!ok) failures++
		console.log(
			`${ok ? 'ok  ' : 'DIFF'} ${table}: local ${local}, D1 ${remote?.n}`,
		)
	}
	db.close()
	if (failures) {
		console.error(`\n${failures} table(s) differ`)
		process.exit(1)
	}
	console.log(`\n${destination.database} matches ${DB_FILE}`)
}

const phases = { export: exportPhase, sql: sqlPhase, verify: verifyPhase }
if (!phases[phase]) {
	console.error('usage: migrate-postgres-to-d1.mjs export|sql|verify [options]')
	process.exit(1)
}
await phases[phase]()
