import { AsyncLocalStorage } from 'node:async_hooks'
import { remember } from '@epic-web/remember'
import { createLocalAdapter } from '#db-adapter'
import { PrismaClient } from '#prisma-client'

const prismaContext = new AsyncLocalStorage<PrismaClient>()

type Adapter = NonNullable<
	NonNullable<ConstructorParameters<typeof PrismaClient>[0]>['adapter']
>

/**
 * The Worker builds one of these per request from its D1 binding
 * (`new PrismaD1(env.DB)`, see workers/app.ts); the Node harness and tests
 * build one from a local SQLite file.
 */
export function createPrismaClient(adapter: Adapter) {
	return new PrismaClient({
		adapter,
		log: [
			{ level: 'error', emit: 'stdout' },
			{ level: 'warn', emit: 'stdout' },
		],
	})
}

function getLocalPrismaClient() {
	return remember('prisma', () => {
		const databaseUrl = process.env.DATABASE_URL
		if (!databaseUrl) {
			throw new Error(
				'DATABASE_URL (a file: URL to a SQLite database) is required outside the Cloudflare Workers runtime',
			)
		}
		return createPrismaClient(createLocalAdapter(databaseUrl))
	})
}

function getPrismaClient() {
	return prismaContext.getStore() ?? getLocalPrismaClient()
}

export function runWithPrisma<T>(client: PrismaClient, callback: () => T): T {
	return prismaContext.run(client, callback)
}

/**
 * Existing loaders and actions import this proxy. In Workers it resolves to the
 * request-local D1 client; the Node development/test server falls back to the
 * local DATABASE_URL client.
 */
export const prisma = new Proxy({} as PrismaClient, {
	get(_target, property) {
		const client = getPrismaClient()
		const value = Reflect.get(client, property, client)
		return typeof value === 'function' ? value.bind(client) : value
	},
})
