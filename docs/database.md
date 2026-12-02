# Database

Candid Garden stores its data in **Cloudflare D1** (SQLite) and its reading
vectors in **Cloudflare Vectorize**. Both are bindings on the Worker (`DB` and
`VECTORIZE` in `wrangler.jsonc`), so there is no database server, connection
pool or network path to manage.

| What                                  | Where                                                 |
| ------------------------------------- | ----------------------------------------------------- |
| Every table in `prisma/schema.prisma` | D1: `candidgarden-production`, `-staging`             |
| One bge-m3 vector per interpretation  | Vectorize: `candidgarden-interpretations`, `-staging` |
| Images                                | Amazon S3 (unchanged, see image-storage.md)           |

Prisma reaches D1 through `@prisma/adapter-d1` in the Worker, and a local SQLite
file through `@prisma/adapter-better-sqlite3` in the Node harness, tests and
scripts. `app/utils/db.server.ts` picks the client; `#db-adapter` keeps the
native better-sqlite3 module out of the Worker bundle.

## Local development

```sh
npm run db:migrate     # creates/updates prisma/data.db (DATABASE_URL in .env)
npx prisma db seed     # a few users to log in with
npm run dev
```

Tests make their own throwaway databases under `tests/.db`; they never touch
`prisma/data.db`.

For real data locally, point `DATABASE_URL` at `.d1-import/candidgarden.db`,
which the Postgres export below produces, or export a D1 database with
`npx wrangler d1 export candidgarden-production --remote --output prod.sql`.

Semantic search needs Workers AI and Vectorize, neither of which runs locally.
The Node harness calls both over the REST API when `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_API_TOKEN` are set (it queries the staging index unless
`VECTORIZE_INDEX` says otherwise); without them the archive degrades to its
unranked index, which is the designed failure.

## Schema changes

Migrations are plain SQL files in `prisma/migrations`, applied in name order and
recorded in a `d1_migrations` table — by `wrangler d1 migrations apply` on D1,
and by `npm run db:migrate` locally.

1. Edit `prisma/schema.prisma`.
2. Generate the SQL against the current state of the migrations:

   ```sh
   npx wrangler d1 migrations create candidgarden-staging <name>
   npx prisma migrate diff \
     --from-local-d1 \
     --to-schema-datamodel prisma/schema.prisma \
     --script --output prisma/migrations/<the file wrangler created>
   ```

   (`--from-local-d1` reads the local D1 under `.wrangler/state`; apply the
   existing migrations there first with
   `npx wrangler d1 migrations apply candidgarden-staging --local`.)

3. Read the SQL. SQLite cannot alter most column definitions in place, so Prisma
   rebuilds the table (create a copy, copy rows, drop, rename) — fine on small
   tables, and worth scheduling on `Tagging` (5.8M rows).
4. `npm run db:migrate && npx prisma generate`, run the tests.

CI applies new migrations to D1 just before deploying (`db:migrate:staging` /
`db:migrate:production`). Migrations land before the code that depends on them;
for anything destructive, use **widen then narrow**.

## Limits that shape the code

- **100 bound parameters per statement.** Prisma knows this and splits long `in`
  lists itself. Raw SQL does not: pass long lists as literals (see `sqlLiteral`
  in `scripts/lib/cloudflare.mjs`) or as one JSON parameter read with
  `json_each`.
- **No real transactions.** D1 runs Prisma's `$transaction` without atomicity.
  Prefer one nested write (`upsert`, nested `create`) to several statements.
- **LIKE patterns of at most 50 bytes**, and LIKE ignores case for ASCII only.
  `Tag.name` is declared `COLLATE NOCASE` in the baseline migration so the motif
  filter's equality ignores case too.
- **Dates are ISO-8601 text** (`2026-12-02T10:00:00.000+00:00`), as Prisma's
  SQLite adapters write them. SQLite compares them as strings, so anything
  writing raw SQL must use exactly that format (`sqliteDate` in
  `scripts/lib/cloudflare.mjs`).
- **Vectorize returns at most 100 matches per query.** That is the ceiling on
  the ranked index, the atlas's lit points and the drift's nearest cards.
- **Billing is per row read.** Workers Paid includes 25 billion a month; a query
  that scans `Tagging` reads 5.8M of them, so keep filters indexed.

## Vectors

Each published interpretation has one vector in Vectorize, id = the
interpretation's id, metadata `{ resourceId, level, drift }`. `resourceId` and
`level` are filterable; `drift` marks the paintings the drift may deal
(`poolWorks` in `app/data/drift/deck.json`) — rebuilding the deck means
re-upserting the affected vectors. The `InterpretationEmbedding` table in D1 is
the ledger beside them: which interpretation has a vector, of which input hash.

```sh
node --env-file=.env scripts/embed-interpretations.mjs --env production          # dry run
node --env-file=.env scripts/embed-interpretations.mjs --env production --apply
```

The metadata indexes (`resourceId`, `level`, `drift`) must exist **before**
vectors are inserted; Vectorize does not index vectors retroactively.

## Moving from PostgreSQL (done, 2026-12-02)

Production moved from Amazon RDS to D1 and Vectorize on 2026-12-02 (PR #1). The
RDS instance, its security group and the Hyperdrive config are deleted. The last
Postgres state survives as one RDS snapshot, `candidgarden-production-snapshot`
(eu-central-1, 20 GB, taken at deletion), which restores a working instance in
minutes. No row was written after the final export, so it holds the same data D1
started from.

The steps below are how it was done, kept for reference; rerunning `export`
needs a Postgres restored from that snapshot, passed as `--source-url`.

`scripts/migrate-postgres-to-d1.mjs` does the copy; the order below keeps writes
from being lost.

1. **Once:** give the Cloudflare API token "D1: Edit" and "Vectorize: Edit",
   then create the Vectorize indexes and their metadata indexes:

   ```sh
   for index in candidgarden-interpretations candidgarden-interpretations-staging; do
     npx wrangler vectorize create $index --dimensions=1024 --metric=cosine
     npx wrangler vectorize create-metadata-index $index --propertyName=resourceId --type=number
     npx wrangler vectorize create-metadata-index $index --propertyName=level --type=number
     npx wrangler vectorize create-metadata-index $index --propertyName=drift --type=boolean
   done
   ```

2. **Rehearse on staging** (nothing is frozen yet):

   ```sh
   node --env-file=.env scripts/migrate-postgres-to-d1.mjs export   # RDS → .d1-import/
   node --env-file=.env scripts/migrate-postgres-to-d1.mjs sql
   npm run db:migrate:staging
   npx wrangler d1 execute candidgarden-staging --env staging --remote --file .d1-import/data.sql
   npx wrangler vectorize insert candidgarden-interpretations-staging --file .d1-import/vectors.ndjson
   node --env-file=.env scripts/migrate-postgres-to-d1.mjs verify --env staging
   npm run deploy:staging
   ```

3. **Cut over production.** Users, sessions, favourites and drift verdicts are
   written live, so writes have to stop between the export and the switch: take
   a final `pg_dump` and keep it, then rerun `export` and `sql`, run
   `db:migrate:production`, load `data.sql` and `vectors.ndjson` into the
   production database and index, `verify --env production`, and deploy. Logged
   in sessions carry over, because the `Session` rows do.
4. Watch `npx wrangler tail --env production` for a day, then delete the
   Hyperdrive config and the RDS instance.

D1 binds at most 100 parameters per statement, where Postgres and local SQLite
allow tens of thousands, so tests do not catch an overrun. Any query fed by
Vectorize matches goes through `inBatches` (`app/utils/batches.server.ts`).

The scripts that analyse the corpus offline (`build-drift-deck`,
`export-embedding-atlas`, `export-atlas-texts`, `pick-drift-paintings`,
`verify-drift-deck`, `check-interpretations`, `import-interpretations`) still
read PostgreSQL. They ran once and are not part of serving the site; to rerun
one, restore the final `pg_dump` into a local Postgres and point it there, or
port it to D1 at that point.
