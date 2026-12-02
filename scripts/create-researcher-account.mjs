/**
 * Creates the Städel researcher account, on production D1 or on the local
 * development database.
 *
 * The app has no admin UI for minting accounts and public signup would send a
 * verification email to an address nobody reads, so the row is written here
 * instead. Against production the script talks to D1 over Cloudflare's REST
 * API (CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN, "D1: Edit"); either way it hashes the
 * password with the same bcrypt cost as `getPasswordHash`, so the resulting
 * rows are indistinguishable from ones the signup flow would have produced.
 *
 * Read-only by default. Pass --apply to write.
 *
 *   npm run account:researcher                  # production, report only
 *   npm run account:researcher -- --apply       # production, create
 *   npm run account:researcher:local -- --apply # local dev database, create
 *
 * Options:
 *   --local             Target DATABASE_URL instead of production D1. Skips
 *                       the typed confirmation, and
 *                       defaults the account password to `researcher` so it is
 *                       memorable while developing.
 *   --password=<value>  Use this password instead of the default.
 *   --reset             If the account already exists, replace its password
 *                       and re-grant the role rather than failing.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import Database from 'better-sqlite3'
import prompts from 'prompts'
import {
	d1Query,
	sqlLiteral,
	sqliteDate,
	target as d1Target,
} from './lib/cloudflare.mjs'

// Login is by username, not email — see `app/routes/_auth/login.tsx`. The
// username has to satisfy UsernameSchema, which allows no hyphens.
const ACCOUNT_EMAIL = 'staedelresearch@candidgarden.com'
const ACCOUNT_USERNAME = 'staedelresearch'
const ACCOUNT_NAME = 'Städel Research'
const ROLE_NAMES = ['researcher', 'user']

const args = new Map()
for (let index = 2; index < process.argv.length; index++) {
	const argument = process.argv[index]
	if (!argument.startsWith('--')) continue
	const [name, inlineValue] = argument.slice(2).split('=', 2)
	args.set(name, inlineValue === undefined ? true : inlineValue)
}

const apply = args.get('apply') === true
const reset = args.get('reset') === true
const local = args.get('local') === true
const providedPassword =
	typeof args.get('password') === 'string' ? args.get('password') : null
// A generated secret is right for production and a nuisance locally, where the
// point is to log in repeatedly without looking anything up.
const LOCAL_DEFAULT_PASSWORD = 'researcher'
const target = local ? 'the local development database' : 'production'

function fail(message) {
	console.error(`\n✖ ${message}`)
	process.exit(1)
}

/**
 * bcrypt truncates at 72 bytes and PasswordSchema rejects anything longer, so
 * the generated password stays comfortably inside both limits.
 */
function generatePassword() {
	return randomBytes(24).toString('base64url')
}

/** Prisma writes `cuid()` ids; any unique text works, but keep the shape. */
function createId() {
	return `c${randomUUID().replaceAll('-', '').slice(0, 24)}`
}

/**
 * The two databases behind one small interface: `select` with `?` parameters,
 * and `write` for a list of statements that must land together.
 */
function connectToLocal() {
	const databaseUrl = process.env.DATABASE_URL
	if (!databaseUrl?.startsWith('file:')) {
		fail(
			'DATABASE_URL must be a file: URL. Run this through `npm run account:researcher:local`, which loads .env.',
		)
	}
	const db = new Database(databaseUrl.replace(/^file:/, ''))
	return {
		select: async (sql, params = []) => db.prepare(sql).all(...params),
		write: async (statements) =>
			db.transaction(() => statements.forEach((sql) => db.exec(sql)))(),
		end: async () => db.close(),
	}
}

function connectToD1() {
	const { databaseId } = d1Target('production')
	return {
		select: (sql, params = []) => d1Query(databaseId, sql, params),
		// One request, so D1 runs the statements as one batch.
		write: (statements) => d1Query(databaseId, statements.join(';\n')),
		end: async () => {},
	}
}

async function confirmProductionWrite() {
	const { confirmation } = await prompts(
		{
			type: 'text',
			name: 'confirmation',
			message: `Type CREATE ACCOUNT to write ${ACCOUNT_EMAIL} to production`,
			validate: (value) =>
				value === 'CREATE ACCOUNT' || 'Exact confirmation is required',
		},
		{ onCancel: () => fail('Cancelled without making database changes.') },
	)
	if (confirmation !== 'CREATE ACCOUNT') fail('Exact confirmation is required.')
}

async function main() {
	// Local runs skip the confirmation: there is no blast radius worth one.
	if (apply && !local) await confirmProductionWrite()
	const client = local ? connectToLocal() : connectToD1()

	try {
		const roles = await client.select(
			`SELECT "id", "name" FROM "Role" WHERE "name" IN (${ROLE_NAMES.map(() => '?').join(', ')})`,
			ROLE_NAMES,
		)
		const roleIds = new Map(roles.map((row) => [row.name, row.id]))
		const missingRoles = ROLE_NAMES.filter((name) => !roleIds.has(name))
		if (missingRoles.length) {
			fail(
				`Missing role(s) in ${target}: ${missingRoles.join(', ')}. Run ${local ? '`npm run db:migrate`' : '`npm run db:migrate:production`'} first.`,
			)
		}

		const existing = await client.select(
			'SELECT "id", "email", "username" FROM "User" WHERE "email" = ? OR "username" = ?',
			[ACCOUNT_EMAIL, ACCOUNT_USERNAME],
		)
		if (existing.length && !reset) {
			fail(
				`An account already exists (${existing
					.map((row) => `${row.username} <${row.email}>`)
					.join(
						', ',
					)}). Re-run with --reset to replace its password and re-grant the role.`,
			)
		}

		const userId = existing[0]?.id ?? createId()
		const accountPassword =
			providedPassword ?? (local ? LOCAL_DEFAULT_PASSWORD : generatePassword())

		console.log('')
		console.log(
			`${existing.length ? 'Would reset' : 'Would create'} in ${target}:`,
		)
		console.log(`  id       ${userId}`)
		console.log(`  email    ${ACCOUNT_EMAIL}`)
		console.log(`  username ${ACCOUNT_USERNAME}`)
		console.log(`  name     ${ACCOUNT_NAME}`)
		console.log(`  roles    ${ROLE_NAMES.join(', ')}`)

		if (!apply) {
			console.log('\nRead-only run. Re-run with --apply to write.')
			return
		}

		const hash = await bcrypt.hash(accountPassword, 10)

		const now = sqlLiteral(sqliteDate(new Date()))
		const id = sqlLiteral(userId)
		await client.write([
			`INSERT INTO "User" ("id", "email", "username", "name", "createdAt", "updatedAt")
			 VALUES (${id}, ${sqlLiteral(ACCOUNT_EMAIL)}, ${sqlLiteral(ACCOUNT_USERNAME)}, ${sqlLiteral(ACCOUNT_NAME)}, ${now}, ${now})
			 ON CONFLICT ("id") DO UPDATE
			   SET "email" = excluded."email",
			       "username" = excluded."username",
			       "name" = excluded."name",
			       "updatedAt" = excluded."updatedAt"`,
			// Password has no primary key, so an upsert is a delete plus insert.
			`DELETE FROM "Password" WHERE "userId" = ${id}`,
			`INSERT INTO "Password" ("hash", "userId") VALUES (${sqlLiteral(hash)}, ${id})`,
			...ROLE_NAMES.map(
				(name) =>
					`INSERT OR IGNORE INTO "_RoleToUser" ("A", "B") VALUES (${sqlLiteral(roleIds.get(name))}, ${id})`,
			),
			// Any session minted against the old password should not outlive it.
			...(existing.length
				? [`DELETE FROM "Session" WHERE "userId" = ${id}`]
				: []),
		])

		console.log(`\n✔ Account written to ${target}.`)
		console.log(
			`\n  Log in at ${local ? 'http://localhost:3000' : 'https://candidgarden.com'}/login with:`,
		)
		console.log(`    username  ${ACCOUNT_USERNAME}`)
		console.log(`    password  ${accountPassword}`)
		if (!local) {
			console.log(
				'\n  Store the password in a password manager now — it is not recoverable from the hash.',
			)
		}
	} finally {
		await client.end()
	}
}

main().catch((error) => {
	console.error(error)
	process.exit(1)
})
