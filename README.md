# EnderCharts

EnderCharts includes a Next.js website, a NestJS/Fastify API, a BullMQ worker, and a PostgreSQL catalogue. The chart service computes both daily charts and maintains immutable observation and publication histories. Phase 4 adds the versioned public API, protected management routes, and Better Auth through a same-origin frontend proxy. [Roadmap](PLANS.md) · [API contract](docs/API.md) · [Approved methodology](docs/METHODOLOGY.md).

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
