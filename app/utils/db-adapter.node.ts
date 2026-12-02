import { PrismaBetterSQLite3 } from '@prisma/adapter-better-sqlite3'

/**
 * The local SQLite adapter for the Node harness, tests and scripts.
 *
 * The Worker never loads this file — `#db-adapter` resolves to
 * `db-adapter.worker.ts` there (see vite.config.ts), because better-sqlite3 is a
 * native module and cannot be bundled into a Worker.
 */
export function createLocalAdapter(databaseUrl: string) {
	return new PrismaBetterSQLite3({ url: databaseUrl.replace(/^file:/, '') })
}
