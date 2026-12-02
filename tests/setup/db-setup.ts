import { rmSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach } from 'vitest'
import { applyMigrations } from '../../scripts/lib/local-db.ts'

// One SQLite file per vitest worker, rebuilt from the migrations on every run,
// so tests never touch the development database and never see each other.
const poolId = (process.env.VITEST_POOL_ID || '0').replace(
	/[^a-zA-Z0-9_]/g,
	'_',
)
const databaseFile = path.resolve('tests/.db', `test-${poolId}.db`)
process.env.DATABASE_URL = `file:${databaseFile}`

// Once per worker process, not per test file: the Prisma client is remembered
// on globalThis across test files, and deleting the file under an open
// connection would leave it writing to the unlinked copy.
const ready = globalThis as { __testDatabaseReady?: boolean }

beforeAll(() => {
	if (ready.__testDatabaseReady) return
	for (const suffix of ['', '-wal', '-shm', '-journal']) {
		rmSync(databaseFile + suffix, { force: true })
	}
	applyMigrations(databaseFile)
	ready.__testDatabaseReady = true
})

beforeEach(async () => {
	// Keep the roles and permissions seeded by the baseline migration while
	// removing user-created data between tests. Cascades cover related records.
	const { prisma } = await import('#app/utils/db.server.ts')
	await prisma.$executeRawUnsafe('DELETE FROM "Verification"')
	await prisma.$executeRawUnsafe('DELETE FROM "User"')
})

afterAll(async () => {
	const { prisma } = await import('#app/utils/db.server.ts')
	await prisma.$disconnect()
})
