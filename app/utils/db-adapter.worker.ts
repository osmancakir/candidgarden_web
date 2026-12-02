/**
 * The Worker's stand-in for `db-adapter.node.ts`. The Worker always passes its
 * D1 binding to `createPrismaClient`, so reaching this means a request ran
 * outside `runWithPrisma` — a bug, not a configuration to fall back on.
 */
export function createLocalAdapter(_databaseUrl: string): never {
	throw new Error(
		'No D1 client for this request: Worker code ran outside runWithPrisma',
	)
}
