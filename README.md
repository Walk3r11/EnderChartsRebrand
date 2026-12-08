# EnderCharts

EnderCharts includes a Next.js website, a NestJS/Fastify API, a BullMQ worker, and a PostgreSQL catalogue. The chart service computes both daily charts and maintains immutable observation and publication histories. The versioned public API and protected administration share Better Auth through a same-origin frontend proxy. [Roadmap](PLANS.md) · [API contract](docs/API.md) · [Approved methodology](docs/METHODOLOGY.md).

## Local setup

Use the Node 24 LTS version in `.node-version`, the pnpm version in `package.json`, and Docker with Compose V2 or newer. From this directory, enable Corepack or install that exact pnpm release in your Node environment.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm setup:local
```

`setup:local` creates a Git-ignored `.env` with separate, random passwords for the PostgreSQL bootstrap, migration and API roles and for Redis, plus the local Better Auth secret. Running it again preserves existing credential values and adds the auth secret when missing. The PostgreSQL initialization script runs when the data volume is first created. Changing credential values later requires rotating roles in that database. Use a fresh Compose project for a disposable parallel test.

To start dependencies in Docker and run the applications with local source reload:

```sh
docker compose up -d --wait
pnpm db:deploy
pnpm dev
```

Open `http://127.0.0.1:3000`. API and worker health endpoints listen on ports 3001 and 3002 by default. Host processes load the root `.env`. The full Compose profile maps its ports to loopback. Use `docker compose --profile app up --build --wait --wait-timeout 180` for the containerized path. It waits for PostgreSQL, applies the migration with the dedicated role, and starts the services. `docker compose --profile app down` stops the stack and preserves local volumes.

| Check | Command |
| --- | --- |
| Formatting and lint | `pnpm format:check`, `pnpm lint` |
| TypeScript and Prisma schema | `pnpm typecheck`, `pnpm db:validate` |
| Unit and injected API tests | `pnpm test` |
| Production builds | `pnpm build` |
| PostgreSQL constraints and roles | `pnpm build`, then `pnpm db:integration` against a disposable migrated instance |
| Desktop and mobile browser checks | `pnpm --filter @endercharts/web exec playwright install chromium`, then `pnpm --filter @endercharts/web test:e2e` |
| HTTP health of the running stack | `pnpm smoke` |
| Real BullMQ delivery in Compose | `docker compose --profile app exec -T worker node dist/smoke.js` |
| Real BullMQ delivery with host processes | `node --env-file=.env apps/worker/dist/smoke.js` after building and starting the worker |

The database tests write synthetic rows in a rolled-back transaction. `DATABASE_TEST_URL` selects the disposable migration-role database. Optional `DATABASE_APP_TEST_URL` and `DATABASE_UNMIGRATED_TEST_URL` test the restricted runtime role and readiness on an empty database. The API runtime role has scoped catalogue and application grants. The migration role retains schema changes and API grant administration. Runtime uses `DATABASE_URL`. The migration uses `DIRECT_DATABASE_URL`.

Production and staging API connections require PostgreSQL with full certificate and hostname verification. Workers require Redis TLS and an explicit queue namespace in those environments. The health-only worker uses Redis and remains independent of PostgreSQL until a later phase introduces durable application jobs.

## Workspace

- `apps/web` renders the public foundation and consumes `packages/ui`.
- `apps/api` owns HTTP and uses the Prisma client through `packages/database`.
- `apps/worker` owns BullMQ configuration, job handling and Redis readiness.
- `packages/config`, `packages/shared-types` and `packages/validation` contain runtime configuration, precision-safe wire types and validation. `packages/chart-engine` implements the methodology. `packages/chart-service` owns publication transactions. `packages/auth` owns identity and permission resolution.

GitHub Actions is defined in `.github/workflows/ci.yml`. It runs the source, browser and Compose checks from a clean checkout. [Architecture](docs/ARCHITECTURE.md) · [Database](docs/DATABASE.md) · [Deployment](docs/DEPLOYMENT.md).

## Fictional Phase 3 demonstration

Run from this project directory with the Node and pnpm versions above and a local Docker Compose installation. The demonstration creates entries only in a separate, disposable PostgreSQL database whose name begins with `endercharts_fixture_`. All tracks, artists, albums, counts and publication reviews in the demonstration are fictional. The Phase 2 setup must have generated your local `.env`.

```sh
pnpm install --frozen-lockfile
pnpm setup:local
docker compose up -d --wait postgres
docker compose exec -T postgres psql -U endercharts_bootstrap -d postgres -v ON_ERROR_STOP=1 \
  -c 'CREATE DATABASE endercharts_fixture_demo OWNER endercharts_migrator'
pnpm build
pnpm chart:fixture demo endercharts_fixture_demo
```

The first date establishes baselines. Amber Atlas opens at 150 verified streams on the next date. Comet Circuit debuts, Birch Signal drops out and re-enters, and the deluxe edition of Glass Coast contributes each track once. A missing Spotify count blocks publication and leaves the next multi-day difference unavailable. Late evidence supplies the exact missing boundary. An audited fictional correction then changes the Hot 100 leader on two dates and replays each authoritative chart suffix. The output includes platform totals, movement, peaks and the retained original edition.

For another run, create a fresh database with a different `endercharts_fixture_` name and give that name to `pnpm chart:fixture demo`. For the PostgreSQL integration suite, create a separate fresh fixture database and use `pnpm chart:fixture integration <database-name>`.

## Fictional Phase 4 API demonstration

Use the generated local `.env` and a running Compose PostgreSQL service. The demonstration creates and removes a separate database, uses random fictional account credentials, and invokes the real Nest/Fastify API against PostgreSQL with distinct runtime and migration roles.

```sh
pnpm setup:local
docker compose up -d --wait postgres
pnpm build
pnpm api:demo
```

The scenario checks that a guest sees no draft and receives 401 on an administrative command. A securely provisioned fictional operator signs in, creates the catalogue and source records, generates both charts, and publishes with explicit grants. A guest then reads the authoritative edition and streaming history. The run denies an ordinary user and an administrator without publication grants, rejects incomplete and provisional publication, and verifies that a correction changes the public cache validator. Run `pnpm api:check` to add the separate identity, ownership, privacy and HTTPS-cookie assurance tests.

For interactive local operator provisioning, migrate the local Compose database first and build the workspace. Use a fictional `.test` address and a generated password of at least 12 characters. The bootstrap command reads the password from standard input and succeeds once per database. The following Bash example prompts without echo:

```bash
read -rs -p 'Fixture password: ' admin_password
printf '\n'
printf '%s' "$admin_password" | BOOTSTRAP_ADMIN_EMAIL=operator@example.test \
  BOOTSTRAP_ADMIN_NAME='Fictional Operator' BOOTSTRAP_LOCAL_VERIFIED=1 pnpm auth:bootstrap
unset admin_password
```

Send a JSON sign-in request to `http://127.0.0.1:3000/api/auth/sign-in/email` with that exact Origin and retain the returned cookie privately. Use the same invocation origin for management routes. Local mail fixtures can be enabled with `AUTH_FIXTURE_MAIL_DIRECTORY` pointing to an existing owner-only directory for host API processes. The sink writes mail only for `.test` recipients and each file has mode 0600. Delete fixture mail after use. Reset links support the API token exchange in this phase. The browser recovery screen and real mail delivery remain separate launch work. [API contract](docs/API.md) · [Security](docs/SECURITY.md).

## Administration and native macOS preview

For an existing native PostgreSQL and Redis setup, keep its current credentials and databases. From the canonical checkout, apply migrations and start the applications.

```sh
cd ~/Desktop/EnderChartsRebrand
pnpm install --frozen-lockfile
pnpm db:deploy
pnpm dev
```

Open [the administration login](http://127.0.0.1:3000/admin). Stop the development applications with Control-C. Start and stop PostgreSQL and Redis with the service manager used for your installation. The Docker Compose instructions above remain available.

For a fictional preview, use a separate loopback database named `endercharts_fixture_*` and configure `DATABASE_URL` for the restricted runtime login and `DIRECT_DATABASE_URL` for the migration login. Have the migration owner invoke `grant_endercharts_api_runtime` for the runtime login. Set `APP_ENV=local`, `ENDERCHARTS_FIXTURES=1`, a strong Better Auth secret, an exact loopback `AUTH_PUBLIC_ORIGIN`, and an authenticated loopback `QUEUE_REDIS_URL`. Keep the fixture settings in the owner-only, ignored file `.endercharts/phase5/preview.env`. For the separate preview use `WEB_PORT=3050`, `API_PORT=3051`, `WORKER_HEALTH_PORT=3052` and `AUTH_PUBLIC_ORIGIN=http://127.0.0.1:3050`.

```sh
pnpm build
node --env-file=.endercharts/phase5/preview.env scripts/run-local.mjs pnpm db:deploy
node --env-file=.endercharts/phase5/preview.env scripts/run-local.mjs pnpm admin:seed
pnpm admin:preview
```

Open [the fictional administration preview](http://127.0.0.1:3050/admin). The seed requires an empty fixture catalogue. On an already seeded database, start directly with `pnpm admin:preview`. Control-C stops the preview applications. The independently managed PostgreSQL and Redis services keep their data.

Provision the first local operator once with the existing bootstrap command. Use a fictional address and a password from your password manager. The prompt keeps the password out of the terminal transcript.

```bash
read -rs -p 'Development operator password: ' operator_password
printf '\n'
printf '%s' "$operator_password" | BOOTSTRAP_ADMIN_EMAIL=operator@endercharts.test \
  BOOTSTRAP_ADMIN_NAME='Development Operator' BOOTSTRAP_LOCAL_VERIFIED=1 \
  node --env-file=.endercharts/phase5/preview.env scripts/run-local.mjs pnpm auth:bootstrap
unset operator_password
```

The administration overview links to Catalogue, Streaming data, Charts & review and Access. Each section has its own related pages. For a new roster, register a tracking day in Charts, register a release and its tracks, associate recordings with an effective date, and select a baseline. Download the observation CSV template for adjacent days. Confirm the dry-run, generate each chart, review its exact edition ID and approve it. Published editions are available from the existing chart API. An authorized operator can then replace a selected observation with an audited decision and review the affected chart revisions before approving the correction. The seeded January 16 example shows how incomplete coverage blocks publication. [API contract](docs/API.md#phase-5-administration)

## Production readiness and Phase 9 verification

Staff sign-in in staging and production requires an operator-provisioned second factor. Privileged commands require a recent factor check. An isolated local preview can opt in with `AUTH_STAFF_MFA=1`. The administration Access section includes account security and session revocation. An approved SMTP relay is optional for the local build and required for email-dependent production workflows. Public registration remains disabled.

The self-hosted Compose configuration keeps PostgreSQL, Redis, BullMQ and artwork on one server without a managed service requirement. Keep the API and worker diagnostics private. Verify a backup and reconcile changes from the authoritative source while the restore network remains isolated before releasing the recovery hold. All three performance scenarios are fictional and use dedicated loopback databases. [Readiness dashboard and thresholds](docs/phase9/operations.md) · [Benchmark commands and findings](docs/phase9/performance.md) · [Disaster recovery](docs/phase9/recovery.md).

For a dedicated MFA preview, create the small benchmark fixture and use its separate private environment file, loopback origin and ports 3120–3122. Provision a verified fictional operator and seed artwork before enabling the fixture MFA switch. Run the staff-factor CLI with an owner-only output path, enroll the authenticator, then start with `AUTH_STAFF_MFA=1 node --env-file=.endercharts/phase9-small/preview.env scripts/admin-preview.mjs`. Open [the public preview](http://127.0.0.1:3120/) or [operator sign-in](http://127.0.0.1:3120/admin/login). [Staff provisioning](docs/phase9/authentication.md) · [Browser verification](docs/phase9/accessibility.md).

## Phase 10 release candidate

Use the isolated HTTPS staging runbook to rehearse startup, readiness and image rollback. The optional monitoring dashboard stays on a separate loopback port. The pilot evaluator uses authorized local evidence or the built-in fictional rehearsal. Public indexing defaults to disabled and requires an approved production HTTPS origin and an explicit switch. [Implementation and evidence](docs/phase10/implementation.md) · [Staging](docs/phase10/deployment.md) · [Launch decisions](docs/phase10/release-checklist.md).

## Public publication and native macOS preview

The public site serves both chart editions, an archive, artist and release directories through search, song and release histories, and the approved methodology. The native preview uses a fictional dataset with 12 published dates per chart, a corrected January 15 edition, and gaps on January 7 and 8. A banner identifies fixture pages.

For a new preview, create an empty loopback database named `endercharts_fixture_public_*`. Use the separate migration and restricted runtime logins and environment format described above. Set `WEB_PORT=3060`, `API_PORT=3061`, `WORKER_HEALTH_PORT=3062` and `AUTH_PUBLIC_ORIGIN=http://127.0.0.1:3060`. Assign a distinct `QUEUE_PREFIX` in the owner-only, ignored `.endercharts/phase6/preview.env`. Preserve the existing administration database and ports.

```sh
pnpm build
node --env-file=.endercharts/phase6/preview.env scripts/run-local.mjs pnpm db:deploy
node --env-file=.endercharts/phase6/preview.env scripts/run-local.mjs pnpm public:seed
pnpm public:preview
```

For an existing fixture, start directly with `pnpm public:preview`. Open the [homepage](http://127.0.0.1:3060/), [chart archive](http://127.0.0.1:3060/archive), [corrected chart](http://127.0.0.1:3060/charts/ender-hot-100/2026-01-15) or [catalogue search](http://127.0.0.1:3060/search). Verify all five service health endpoints with `node --env-file=.endercharts/phase6/preview.env scripts/smoke.mjs`. Control-C in the preview terminal stops its web, API and worker processes. The database and Redis services keep their data. See [Phase 6 verification](docs/TESTING.md#phase-6-publication-and-history-acceptance).

## Collection and jobs preview

Open the local [collection dashboard](http://127.0.0.1:3080/admin/collection). It shows UTC cycles, provider readiness, chart and platform coverage, jobs, attempts, and dispatch failures. Use the fictional local operator to inspect it. The [administration](http://127.0.0.1:3050/admin) and [public](http://127.0.0.1:3060/) previews use their own databases and ports.

For a fresh fixture, create an empty database named `endercharts_fixture_collection_*` on loopback PostgreSQL. Reserve distinct API, migration and worker logins. Store the exact origin, authenticated Redis URL, a unique `QUEUE_PREFIX`, and the database settings in the owner-only `.endercharts/phase7/preview.env`. Copy the Phase 6 preview format and use `WEB_PORT=3080`, `API_PORT=3081`, `WORKER_HEALTH_PORT=3082` and `AUTH_PUBLIC_ORIGIN=http://127.0.0.1:3080`. Set `WORKER_DATABASE_URL` to the worker login and keep `APP_ENV=local` and `ENDERCHARTS_FIXTURES=1`.

```sh
pnpm install --frozen-lockfile
pnpm build
node --env-file=.endercharts/phase7/preview.env scripts/run-local.mjs pnpm db:deploy
```

Connect with the migration owner to the fixture and run the grant functions for the intended runtime logins. These names are examples.

```sql
SELECT grant_endercharts_api_runtime('endercharts_fixture_api'::regrole);
SELECT grant_endercharts_worker_runtime('endercharts_fixture_worker'::regrole);
```

To seed the full scenario, set `PHASE7_OWNER_TEST_URL` and `PHASE7_WORKER_TEST_URL` to the fixture's migration and worker URLs. Set a dedicated disposable `PHASE7_TEST_PREFIX=endercharts-phase7-suite-<unique-suffix>` distinct from `QUEUE_PREFIX`. This command requires the still-empty fixture. It creates the observations, publishes and corrects a fictional edition through the existing approval service, and removes only its disposable test queue after the run.

```sh
node --env-file=.endercharts/phase7/preview.env scripts/run-local.mjs pnpm collection:integration
pnpm collection:pilot
pnpm collection:preview
```

Provision the fictional operator once using the bootstrap command in the administration runbook with the Phase 7 environment file. Start an existing seeded preview directly with `pnpm collection:preview`. Use Control-C in the preview terminal to stop the application processes, and use `node --env-file=.endercharts/phase7/preview.env scripts/smoke.mjs` to check health. Spotify and SoundCloud stay unconfigured. Collection uses synthetic fixtures and the approved manual and CSV routes remain available. [Collection API](docs/API.md#phase-7-collection-and-jobs) · [Verification](docs/TESTING.md#phase-7-collection-acceptance).

## Phase 7.1 artist enrollment preview

Open [Artist enrollment](http://127.0.0.1:3090/admin/collection#collection-enrollments). Nova Static is fictional. Its two profile links are `https://open.spotify.com/artist/EnderPhase71Fixture000` and `https://soundcloud.com/endercharts-fixture-nova`. Enrollment starts discovery automatically in this fixture. The periodic worker matches recordings by platform ID and ISRC, stages new releases and schedules the approved synthetic observations through the existing daily queue.

Use a new loopback database named `endercharts_fixture_collection_phase71_*` and distinct migration, API and worker logins. Apply the migrations and grant API access with `grant_endercharts_api_runtime`. Grant the dedicated worker access with `grant_endercharts_phase71_fixture_runtime`. Store the environment in `.endercharts/phase71/preview.env` with mode 600. Use ports 3090, 3091 and 3092, `AUTH_PUBLIC_ORIGIN=http://127.0.0.1:3090`, a unique queue prefix and authenticated local Redis.

The replay scenario starts with an empty catalogue, registers both links through the operator API, then advances the same discovery and collection code through six daily boundaries. It leaves private Hot 100 and Ender 200 candidates available for review. Set `PHASE71_OWNER_TEST_URL`, `PHASE71_API_TEST_URL` and `PHASE71_WORKER_TEST_URL` to the three fixture logins. Set `PHASE71_OPERATOR_PASSWORD` in the private file to provision `phase71-operator@example.test` for browser sign-in. An optional `PHASE71_FIXTURE_RELEASE_DATE` at least four days before the replay date pins the later album for this preview.

```sh
pnpm build
node --env-file=.endercharts/phase71/preview.env scripts/run-local.mjs pnpm collection:migration:integration
pnpm collection:migration:preview
```

Real URLs can be registered ahead of source approval. External jobs remain disabled. The preview never contacts Spotify, SoundCloud or artist.tools. [Phase 7.1 verification](docs/TESTING.md#phase-71-legacy-collector-migration)

## Phase 8 artwork preview

The dedicated local artwork preview uses fictional artists and releases. Use a separate loopback `endercharts_fixture_public_*` database with the current migrations and a restricted API role. Seed the public preview catalogue with `pnpm public:seed` using the fixture's owner credentials. Configure `.endercharts/phase8/preview.env` with mode 600, `ARTWORK_STORAGE_ROOT` pointing to a private absolute directory, and `ARTWORK_PREVIEW_EMAIL` and `ARTWORK_PREVIEW_PASSWORD` for the provisioned `.test` administrator. The preview keeps its own ports and volume.

```sh
pnpm artwork:preview
node --env-file=.endercharts/phase8/preview.env scripts/artwork-preview-seed.mjs
```

Choose an artist, song, release or release family in the existing admin catalogue. Select an image, position the crop, upload it for private review, then approve with a display-rights reference. Artist profiles include photo and banner slots. The API delivers approved WebP and AVIF variants and uses existing placeholders for missing artwork. Filesystem storage, PostgreSQL and Redis use named volumes in Compose. [Deployment and restore](docs/DEPLOYMENT.md) · [Artwork tests](docs/TESTING.md#phase-8-artwork-and-media)
