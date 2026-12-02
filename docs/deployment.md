# Cloudflare Workers Deployment

The production application runs as a server-rendered React Router application on
Cloudflare Workers. Data lives in Cloudflare D1 and the reading vectors in
Cloudflare Vectorize, both Worker bindings; uploaded images remain in private
Amazon S3 buckets. The account must be on **Workers Paid**: the database is
larger than the free plan's 500 MB per D1 database, and the vectors exceed the
free Vectorize allowance.

The Node/Express entry point is retained only as the local development and test
harness. Fly.io, its container image, and its deployment workflow are no longer
used.

## 1. Create the D1 databases and Vectorize indexes

`wrangler.jsonc` already names `candidgarden-production` and
`candidgarden-staging` (D1) and `candidgarden-interpretations` /
`candidgarden-interpretations-staging` (Vectorize). For a fresh account, create
them and put the new D1 ids in `wrangler.jsonc` and
`scripts/lib/cloudflare.mjs`:

```sh
npx wrangler d1 create candidgarden-production --location weur
npx wrangler d1 create candidgarden-staging --location weur
```

The Vectorize indexes and their metadata indexes are created as in
[Database → Moving from PostgreSQL](./database.md#moving-from-postgresql-one-off-2026-12),
step 1 — metadata indexes first, then vectors.

## 1b. Create the KV cache namespaces

The application cache is a per-isolate LRU in front of a Workers KV namespace.
Without the binding the cache still works, but degrades to isolate-local memory
with a near-zero hit rate.

```sh
npx wrangler kv namespace create CACHE_KV --env production
npx wrangler kv namespace create CACHE_KV --env staging
```

Replace the all-zero `kv_namespaces` IDs in `wrangler.jsonc` with the returned
IDs. Nothing authoritative may live in KV: it is eventually consistent, so a
write can take up to a minute to become visible elsewhere.

## 2. Prepare Amazon S3

Create separate private buckets and IAM users for production and staging. Keep
S3 Block Public Access enabled and grant each IAM user only `s3:GetObject` and
`s3:PutObject` for its own bucket. The complete policy is in the
[image storage guide](./image-storage.md).

Cloudflare Workers cannot assume an EC2 instance role, so the scoped IAM access
key and secret key must be stored as Worker secrets.

Cloudflare Image Transformations must be enabled for the account/zone used by
the Worker. The application uses it instead of Sharp and caches transformed
images at the edge.

## 3. Configure Worker secrets

Create local files that are not committed to Git:

```dotenv
# .secrets.production
SESSION_SECRET="a-long-random-production-value"
HONEYPOT_SECRET="a-different-long-random-value"
AWS_ACCESS_KEY_ID="production-iam-access-key"
AWS_SECRET_ACCESS_KEY="production-iam-secret-key"
AWS_REGION="eu-central-1"
AWS_S3_BUCKET="production-private-bucket"

# Optional integrations
RESEND_API_KEY="..."
SENTRY_DSN="..."
```

Create an equivalent `.secrets.staging` file with staging-only credentials, then
upload both sets:

```sh
npx wrangler secret bulk .secrets.production \
  --config wrangler.jsonc --env production
npx wrangler secret bulk .secrets.staging \
  --config wrangler.jsonc --env staging
```

The required secret names are declared in `wrangler.jsonc`. `ALLOW_INDEXING` is
a non-secret Worker variable: it is `false` in staging and `true` in production.

For Worker-runtime local development, copy `.dev.vars.example` to `.dev.vars`.
The existing `npm run dev` command continues to use the Node/MSW harness and
`.env`.

## 4. Apply database migrations

The deploy workflow applies pending D1 migrations just before deploying each
environment (`npm run db:migrate:staging` / `db:migrate:production`), so the
GitHub token needs "D1: Edit". To apply them by hand:

```sh
npm run db:migrate:staging
npm run db:migrate:production
```

Migrations must land before the code that depends on them. For anything
destructive, use **widen then narrow**: add the new column, deploy code that
writes both, backfill, then drop the old column in a later change. See
[Database](./database.md) for how migrations are written.

## 5. Build and deploy

Authenticate Wrangler, then build and deploy the selected environment:

```sh
npx wrangler login
npm run deploy:staging
npm run deploy:production
```

The build uses `CLOUDFLARE_ENV` so the Vite plugin flattens the correct Worker
environment before Wrangler deploys it. Passing only `wrangler deploy --env`
after a Vite build is not sufficient.

To validate the bundle without changing Cloudflare state:

```sh
npm run build:worker:staging
CLOUDFLARE_ENV=staging npx wrangler deploy --dry-run
```

## 6. Configure GitHub Actions

The deployment workflow expects these GitHub repository secrets:

- `CLOUDFLARE_API_TOKEN` with permission to deploy the Worker and "D1: Edit" to
  apply migrations; and
- `CLOUDFLARE_ACCOUNT_ID`.

`SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, and `SENTRY_PROJECT` are optional; without
them the build simply skips sourcemap upload.

The Worker application secrets from step 3 live in Cloudflare, not GitHub. A
push to `dev` deploys staging and a push to `main` deploys production after
linting, type checking, the Node and Worker builds, Vitest, and Playwright
succeed. Pending D1 migrations are applied just before each deploy — see step 4.

## 7. Domains, rate limits, and observability

Attach production and staging custom domains in the Cloudflare dashboard or add
environment-specific routes to `wrangler.jsonc`.

Rate limiting runs in the Worker itself through the three rate-limiting bindings
declared in `wrangler.jsonc` (10/100/1000 requests per minute). The tiers are
enforced before a database client is built, so a flood is turned away before it
costs a D1 query. Which paths are sensitive is decided in
`app/utils/rate-limit.server.ts`, shared with the Node harness — edit that one
list rather than adding dashboard rules. Cloudflare WAF rules remain useful for
coarser protection (country blocks, bot scoring) but are no longer required for
basic abuse protection.

Workers Logs and traces are enabled at a 10% sampling rate in `wrangler.jsonc`.
Adjust the sampling rate after observing production traffic and cost.
