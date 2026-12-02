/**
 * Local SQLite databases for the Node harness, tests and scripts.
 *
 * Production runs on D1, where `wrangler d1 migrations apply` applies the SQL
 * files in `prisma/migrations` and records them in `d1_migrations`. This does
 * the same to a local file, with the same tracking table, so a local database
 * and a D1 one agree on which migrations they hold.
 *
 *   node --env-file=.env scripts/lib/local-db.ts        # migrate DATABASE_URL
 *   node scripts/lib/local-db.ts ./some/other.db         # migrate that file
 */
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'

const MIGRATIONS_DIR = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	'../../prisma/migrations',
)

/** `file:./prisma/data.db` → `./prisma/data.db`; a bare path passes through. */
export function databasePath(databaseUrl: string) {
	return databaseUrl.replace(/^file:/, '')
}

export function migrationFiles() {
	return readdirSync(MIGRATIONS_DIR)
		.filter((name) => name.endsWith('.sql'))
		.sort()
}

/** Applies every migration the file does not hold yet. Returns their names. */
export function applyMigrations(file: string): Array<string> {
	mkdirSync(path.dirname(path.resolve(file)), { recursive: true })
	const db = new Database(file)
	try {
		db.exec(`CREATE TABLE IF NOT EXISTS d1_migrations (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT UNIQUE,
			applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
		)`)
		const applied = new Set(
			db
				.prepare('SELECT name FROM d1_migrations')
				.all()
				.map((row) => (row as { name: string }).name),
		)
		const pending = migrationFiles().filter((name) => !applied.has(name))
		for (const name of pending) {
			const sql = readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8')
			db.transaction(() => {
				db.exec(sql)
				db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(name)
			})()
		}
		return pending
	} finally {
		db.close()
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const target = process.argv[2] ?? process.env.DATABASE_URL
	if (!target) {
		console.error('Pass a database file, or set DATABASE_URL to a file: URL.')
		process.exit(1)
	}
	const applied = applyMigrations(databasePath(target))
	console.log(
		applied.length
			? `Applied ${applied.join(', ')} to ${databasePath(target)}`
			: `${databasePath(target)} is up to date`,
	)
}
