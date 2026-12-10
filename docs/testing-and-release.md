# Testing and release process

This is the authoritative reference for how Free Ventures OMS is tested and released.
`AGENTS.md` and the workspace documents point here.

## 1. What is in force today

| Part | State | What it means today |
| --- | --- | --- |
| Policy in `AGENTS.md` (*Checks*, *Releasing*) | In force | Run `npm run check` before every PR and after every rebase. Every merge to `main` carries a SemVer tag and a changelog entry |
| Three-job CI reporting to **Development Gate** | In force | Pull requests, pushes to `main` and nightly runs execute `check`, `db-and-api` and `e2e`, and merge readiness is reported as **Development Gate** |
| Nightly clean run and mobile stock benchmark | In force | Every night at `01:00 UTC` on `main`, CI skips package/static/browser caches, runs every suite including report workers and the v0.14.0 live upgrade proof, and runs `e2e/stock-mobile-benchmark.spec.ts` on mobile after `supabase db reset` |
| Blocking merge protection | **Not activated** | Branch protection requiring **Development Gate** on `main` can only be set by the Owner in GitHub settings (section 6) |
| Controlled production promotion (deploy and migration hold) | Proposed | Vercel and the Supabase GitHub integration follow `main` automatically (section 4) |
| Restoration exercise | Proposed | Procedure drafted in section 5; never executed |

## 2. Local commands

- **`npm run check`** — verifies `package.json` matches `package-lock.json` (`scripts/testing/lock-check.mjs`), checks that released migrations in `supabase/release-checks/` are unchanged (`npm run test:released-migrations`), and runs `lint`, `typecheck`, `test:unit`, and `build`.
- **`npm run check -- --all`** — verifies targets point at this checkout's local stack (`scripts/testing/target-guard.mjs`), then also runs `test:db`, `db:advisors`, `test:rpc-contracts`, `test:integration`, and `test:e2e`.
- **`npm run db:start:fast`** — starts the local Supabase stack without unused services (`studio`, `postgres-meta`, `logflare`, `vector`, `edge-runtime`, `imgproxy`, `realtime`, `mailpit`); `supabase/config.toml` also keeps `db.seed`, `realtime`, `local_smtp`, `storage.vector`, `edge_runtime`, and `analytics` disabled. Use `npm run db:start` when you need Studio.
- **Individual suites:**
  - `npm run test:released-migrations` — SHA-256 and order verification of pinned released migrations.
  - `npm run test:db` — all pgTAP database tests (`supabase test db`).
  - `npm run db:advisors` — `supabase db lint --schema public,api,private --level warning --fail-on warning` (`npm run db:lint`) and `scripts/run-advisors.mjs`.
  - `npm run test:rpc-contracts` — compares app `rpc()` call sites against live `api.*` function signatures in PostgreSQL (`scripts/check-rpc-contracts.mjs`).
  - `npm run test:integration` — resets the local DB and runs HTTP integration tests against PostgREST and Auth (authority, boundaries, provisioning, recovery, dropped responses, embeds, storage, and concurrency invariants).
  - `npm run test:report-workers` — runs multi-session `psql` concurrency, timeout, and lease-expiry tests for scheduled reports.
  - `npm run test:e2e` — resets the local DB and runs Playwright smoke tests across `desktop` (`1440×900`, with an `1100×900` rail check) and `mobile` (`390×844` shell checks, using a dedicated `signOutUser` account for session revocation tests).
  - `npm run test:migration-chain` — builds a populated v0.14.0 database (`20261008000100`), applies any forward migrations, verifies character-for-character data preservation (`v0140_preservation.sql`), and restores cleanly.

## 3. CI workflow and Development Gate

`.github/workflows/ci.yml` triggers on `pull_request` (`opened`, `synchronize`, `reopened`, `ready_for_review`), `push` to `main`, and `schedule` (`0 1 * * *`). Pull-request runs cancel older in-progress runs for the same PR; pushes to `main` and nightly runs never cancel each other. No workflow holds production credentials or Secrets.

1. **`check` (`Check · Lint · Types · Unit · Build`):**
   - Verifies lockfile agreement (`lock-check.mjs`), restores `node_modules` and static caches (`.eslintcache`, `tsconfig.tsbuildinfo`, `.next/cache`) except on nightly runs, and runs `test:released-migrations`, `lint`, `typecheck`, `test:unit`, and `build`.
   - Builds with `OMS_CI_SKIP_BUILD_TYPECHECK=1`, which enables `typescript.ignoreBuildErrors` in `next.config.ts` only during CI builds because `npm run typecheck` already ran in the same job. Never set `OMS_CI_SKIP_BUILD_TYPECHECK` on Vercel.
2. **`db-and-api` (`Database & API`):**
   - Starts local Supabase (excluding unused services) in parallel with `npm ci` on cache misses, runs `supabase test db` (transactional `BEGIN..ROLLBACK`), `supabase db lint --schema public,api,private --level warning --fail-on warning`, and `node scripts/run-advisors.mjs`, writes `.env.test.local` from `supabase status -o env`, and runs `test:rpc-contracts` plus `vitest run --project integration` (`FV_BENCHMARK=0`).
   - Runs `npm run test:report-workers` and `npm run test:migration-chain` on nightly runs and whenever `supabase/migrations/**`, `supabase/migration-chain/**`, `supabase/release-checks/**`, `scripts/migration-chain-check.mjs`, `tests/support/**`, or the report-worker test files changed.
3. **`e2e` (`E2E`):**
   - Overlaps `supabase start`, Playwright Chromium installation/OS deps (with `~/.cache/ms-playwright` cached per Playwright version outside nightly runs), and `OMS_CI_SKIP_BUILD_TYPECHECK=1 npm run build`.
   - Writes the deterministic CLI `2.113.0` local URL and publishable key to `.env.local` before the build, verifies the publishable key against `supabase status -o env` after boot, and appends `SUPABASE_SECRET_KEY` from `supabase status -o env` (never committed to git) before running `npx playwright test` (`FV_BENCHMARK=0`).
   - On `schedule` only, runs `supabase db reset` and the single mobile benchmark:
     `FV_BENCHMARK=1 npx playwright test --project=mobile e2e/stock-mobile-benchmark.spec.ts`.
4. **`gate` (`Development Gate`):**
   - Always runs after `check`, `db-and-api`, and `e2e`, and succeeds only when all three jobs finish with `success`.

All integration and E2E suites stay serial inside their job (`fileParallelism: false`, Playwright `workers: 1`), and `scripts/testing/target-guard.mjs` refuses to run destructive commands unless every API, Postgres, and E2E target points at loopback ports matching this checkout's `supabase/config.toml`.

## 4. Production promotion (proposed, not activated)

Today, Vercel deploys `main` to production and the Supabase GitHub integration applies migrations on merge. Activating controlled promotion requires the Owner's approval to:

1. Confirm existing Vercel production branch and Supabase GitHub integration settings read-only.
2. Hold automatic production deploys and migrations.
3. Promote approved commits explicitly: apply migrations in order, verify preservation and hosted migration history, and activate the compatible app build.

An app rollback returns to a compatible build; it does not undo cash, stock, migrations, or Auth/storage writes. Business corrections use forward migrations and Director-approved reversals.

## 5. Restoration exercise (proposed, never run)

Disaster-recovery restoration remains unverified until an isolated restore exercise measures RPO/RTO against real plan settings, confirms backup retention and independent storage + receipt-encryption-key recovery, and verifies balances, posted entries, stock, roles, first login, receipt decryption, and scheduled jobs.

## 6. Branch protection (Owner's action)

To block unverified merges on GitHub, configure branch protection or a ruleset on `main` requiring **Development Gate**, requiring branches to be up to date with `main`, and disabling administrator bypass. Keep individual job names unrequired if the job set changes later; **Development Gate** aggregates every required job.
