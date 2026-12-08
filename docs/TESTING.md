# Testing and performance verification

This testing plan covers local implementation checks and the remaining staging and performance gates. The roadmap records measured phase results. Version behavioral expectations with the approved [chart methodology](METHODOLOGY.md) and [security design](SECURITY.md).

## Test layers and environments

| Layer | Tools and boundary |
| --- | --- |
| Unit and contract | Vitest for the pure chart engine, validation, decimal-string serialization, authorization policy, source adapters and storage contracts. Fix the clock, calendar policy version and ordering inputs. Load checked-in synthetic fixtures with expected results authored independently from the implementation. [Vitest coverage](https://vitest.dev/guide/coverage). |
| Integration | Vitest against an isolated, migrated PostgreSQL instance and Redis for durable writes, locking, transaction boundaries, worker retries and outbox delivery. Exercise Nest/Fastify HTTP, Prisma transactions, Better Auth and the chosen upload path. Use an isolated mail catcher and private filesystem fixture. Verify deployment behavior with the Compose storage volume and HTTPS ingress configuration. |
| Browser end to end | Playwright against web, API, worker and test services. Cover signed-out, scoped and privileged users, mobile layout, keyboard flows, date navigation, and publication from the operator's and reader's perspectives. Use isolated browser storage and per-worker accounts or test tenants. Retain redacted traces only as needed. [Playwright best practices](https://playwright.dev/docs/best-practices), [Playwright authentication](https://playwright.dev/docs/auth). |
| Operational and performance | Record load measurements, query plans, resource use, restart and recovery tests, restore evidence, alert delivery and post-publication cache behavior in authorized staging. Keep provider traffic mocked unless a licensed, separately approved sandbox exists. [Grafana k6 thresholds](https://grafana.com/docs/k6/latest/using-k6/thresholds/). |

Allocate databases and Redis namespaces per run, seed deterministic accounts and catalogs, and delete ephemeral services after runs. Use a fixed clock in deterministic tests and isolated real service clocks for TTL and restart checks. Keep real customer data, production cookies, provider secrets and unredacted uploads out of fixtures and artifacts. Provider fixtures include provenance and visibility flags that prevent them from entering production publications. Verify migrations on both an empty database and a representative prior schema and dataset. Communicate real infrastructure findings only after a corresponding integration run succeeds.

## Chart engine and data integrity matrix

| Case | Level | Required assertion |
| --- | --- | --- |
| Baseline, equal snapshots and first eligible day | Unit, integration | First accepted snapshot establishes only a baseline. A valid next-day equal value produces a measured zero. Apply the approved zero-stream eligibility rule independently of measurement. Historical lifetime plays remain separate from gained plays. |
| Combined and single-platform tracks | Unit, integration | Spotify `1000 → 1100` and SoundCloud `500 → 550` yield independent `100` and `50` and combined `150`. A track registered on a single platform may qualify with its own valid delta. An expected platform with missing data remains missing. |
| Missing, late, deleted and unavailable | Unit, integration | Missing observations block the expected metric. A later cumulative value across a skipped chart date cannot become a single-day metric. Test unavailable/deleted source status, expected schedule and recovery to an adjacent-date pair. Delayed valid observations within the approved boundaries and late evidence outside those boundaries follow distinct paths. |
| Corrections and anomalies | Unit, integration | Count decreases preserve source observations and mark the interval for review. Reject ambiguous source or revision input. Quarantined or unapproved data cannot replace accepted snapshots or support final publication. Positive threshold anomalies and expected removals follow the approved methodology. |
| Calendar windows | Unit, integration | Use a `DATE` chart key and UTC instants. Test exact inclusion and exclusion at the end boundary and end of the approved tolerance, plus leap days, month/year boundaries, and daylight-saving gaps, folds, and 23- or 25-hour local tracking periods. Compare adjacent local dates under the pinned policy and preserve the versioned boundary mapping. |
| Canonical recording and album aggregation | Unit, integration | Constrain duplicate provider record IDs. Count each canonical track at most once within the eligible release family, including duplicate disc entries and supplemental versions. Cover singles joining albums, deluxe editions, reissues, distinct remixes, collaborations, and effective-dated multi-release attribution under the approved policy. Test overflow and inconsistent catalog transitions. |
| Ranking and history | Unit, integration | Shuffling input yields the same ordered result and stable rankings across ties. Cover chart size caps at 100 and 200, ties at the cut, rank changes, debut, re-entry, peak, days on chart and number-one days. Test the ordered daily total, prior authoritative position, seven comparable dates and immutable ID comparison, including absent prior ranks, complete zero history, missing history, provisional history exclusion and transitivity. Disambiguate never-charted history from a gap or an incomplete chart. Test chart history across out-of-order publication and corrected inputs. |
| Numeric precision | Unit, integration, browser | Serialize exact nonnegative stream counts as decimal strings above the JavaScript safe integer limit. Round-trip observations and daily aggregates within signed PostgreSQL `BIGINT` and reject out-of-range daily values through the anomaly/error path. Preserve larger multi-day or career totals as exact decimal strings. Verify the browser can print exact totals and labels while any approximate graph scaling stays visually consistent. |
| Historical correction lineage | Unit, integration, browser | A correction to the closing count for chart date D can change the D and D+1 daily deltas because that boundary opens the next period. Recompute dependent chart statistics in each affected edition and retain earlier edition revisions, input IDs, actor, reason and approval. Each origin read sees a consistent historical series from a single publication state. Test correction and rollback as a new publication. |
| Replay, races and interrupted jobs | Integration | Repeat the same import, event, job and generation inputs without duplicate rows or side effects. Run two workers with overlapping jobs and concurrent publishers using separate real connections and deterministic barriers. A stale publisher cannot overwrite a newer revision. Simulate interruption after commit and before acknowledgement, stale Redis jobs and cache-message replay. [BullMQ idempotent jobs](https://docs.bullmq.io/patterns/idempotent-jobs), [PostgreSQL 17 serialization failure handling](https://www.postgresql.org/docs/17/mvcc-serialization-failure-handling.html). |
| Atomic public visibility | Integration, browser | Fail at each durable write boundary, including after some edition rows are prepared. Readers see the complete prior or complete new revision set. The transaction commits publication pointers, approval audit and outbox together. Verify private launch previews, complete launch finalization, threshold boundaries, significance review despite high numeric coverage, and explicit owner authorization plus coverage labels before public provisional publication. Corrections must satisfy the same finalization gates. |
| Cache and archive | Integration, browser | Verify current and historic published requests, timezone/date selection, stable pagination and correction invalidation. Test missing edition behavior and public labels for corrected charts. Treat the documented invalidation interval as the measurement bound for convergence. Origin and proxy failures must keep admin previews and private data private. |

Write expectation tables before the engine implementation. Exercise shared invariants across generated permutations and arbitrary exact nonnegative counts, including regressions that previously changed rankings or data integrity. Use distinct golden fixtures for public result display and engine math so the two code paths do not accidentally validate themselves.

## Authentication, admin, provider and storage matrix

| Case | Level | Required assertion |
| --- | --- | --- |
| Identity lifecycle | Integration, browser | Verify supported invitation/signup modes, verified email, login, recovery, token expiry and reuse behavior, logouts, revocation on two replicas, secure cookies, and shared throttles. Exercise actual proxy cookie forwarding, redirects and trusted origin behavior using browser contexts. Confirm normal DTO validation on non-auth Nest routes. |
| Role and object scope | Unit, integration, browser | Check each protected action as a guest, registered user, artist, moderator, administrator and super administrator as applicable. Include signed-in users without the required grants, records owned by another user, privilege revocation during concurrent work, and the explicit `charts.publish` boundary. Verify the API denies requests regardless of frontend visibility. |
| MFA, bootstrap and recovery | Integration, browser | Enforce MFA enrollment before staff capability is usable. Exercise administrator recovery, recent authentication requirements, account and capability revocation, and the accepted maker/checker rules. Keep provider OAuth and passkeys disabled pending equivalent origin, callback and session checks. |
| Boundary validation | Integration | Verify that unexpected fields, unsafe URL schemes, unsupported methods or origins and overlimit requests are rejected. Confirm untrusted catalog text and import cells render as text. Check prepared query behavior and CDN policies, including unauthenticated replays of ordinary test requests for private data. |
| CSV and manual observations | Unit, integration, browser | Validate platform and recording IDs, timestamps, duplicates, bounds, over-limit byte/row sizes and unsigned decimal counts. Preview cannot mutate chart data. Commit requires scoped permission, the exact validated input and transactional audit. Test stale previews, selected repeat uploads, conflicts and partial database failures. Private evidence remains private. |
| Provider outage and recovery | Unit, integration | Use deterministic stubs for timeouts, denied access, malformed or unavailable records, duplicate observations and throttling signals. Assert provider-wide concurrency/rate limits across workers, bounded exponential retries, correct alerting and continued integrity under partial coverage. No approved provider contract means the adapter remains disabled. |
| Source rights, coverage and withdrawal | Integration, browser, operational | Verify a source without rights for the selected acquisition, recording, retention and public use cannot supply eligible observations. Revoke a synthetic source permission, stop queued collection/import work, trace affected raw and derived data, suppress publication, and verify approved correction, purge or tombstone behavior. Check current charts, archives, detail history, API/CDN caches and private evidence. A backup restore cannot reintroduce withdrawn material. Exercise manual-only and automated source paths under the same rights and coverage gates. |
| File upload processing | Unit, integration, browser | Verify permission, quota, browser CORS, presign expiry, private pending storage, repeated sends to a staging key and approved immutable variant integrity. Submit benign fixtures with unsupported types, mismatched metadata, malformed content and oversized declared size/dimensions. Verify independent process limits, output metadata stripping, private downloads, CDN visibility and withdrawal/revocation. |
| Structured logging and privacy | Integration, browser | Assert events identify operator, reason, target revision and correlation ID. Verify runtime and diagnostics redact authentication data, signed URLs and imported material. Test export ownership, freshness and expiry, deletion/session revocation, and replay of deletions after restore. Keep provider access and retention policies in the test evidence. |
| Public routes and accessibility | Browser, manual | Traverse homepage, charts, archives, track/release/artist pages, search and methodology. Check navigation, heading order, focus visibility, labels and statuses, contrast, reduced motion, keyboard interactions, touch targets, semantic chart tables/data alternatives and small-screen overflow. Include manual keyboard and screen reader checks alongside automated checks. [WCAG 2.2](https://www.w3.org/TR/WCAG22/). |

## CI and phase gates

At implementation, pull requests run frozen-lockfile installation, the affected builds, strict TypeScript checks, lint, stable Vitest suites and relevant integration/browser checks. Always validate base packages and workspace contract changes. Run the complete browser matrix, dependency and image advisory review, and restore or performance suites on an authorized staging candidate or a scheduled verification cadence. If an unstable test covers a release requirement, investigate and restore a reproducible test or document an equivalent independent check before calling the gate passed. Track coverage by risk area. Missing tests on changed chart math, permissions and publication transitions block that phase even when overall line coverage is high.

| Phase | Evidence to close the phase |
| --- | --- |
| 1 — Architecture and feasibility | Owner approval of chart policies, staffing/security posture and practical provider access approach before implementation. Independent review of the risks and test matrix. |
| 2 — Infrastructure and database | Clean and upgrade migrations, uniqueness and FK tests, DB and worker health checks, isolated configuration, and CI verification. |
| 3 — Chart engine and snapshots | Golden calculations, anomaly/missing semantics, precision, rank determinism, correction scope, atomic and concurrent publication, and replay tests. |
| 4 — API and identity | Documented version/adapter smoke test behind production-shaped proxy, complete auth and permission matrix, and OpenAPI compatibility check. |
| 5 — Administration and imports | Browser flow from auditable preview through authorized publication. Invalid and stale imports cannot mutate approved data. Recoverable failure and retry evidence. |
| 6 — Public website | Browser archive and history tests, accessibility review, exact count display, cache/private response isolation and correction visibility. |
| 7 — Streaming and worker | Approved rights and representative coverage evidence for every enabled acquisition path, including a manual-only release. Verify adapter or manual-source contract tests, scheduler/retry recovery, coverage gates, withdrawal behavior and alert delivery. |
| 8 — Storage and processing | Role and origin checks, file bounds, quarantine, approval, responsive derivatives, cache revocation and restore. Verify the Sharp runtime in self-hosted Linux containers. |
| 9 — Hardening and production readiness | Independent threat model and code review, relevant ASVS checks, measured load and query plans, backup restore and operational drill. Review open findings and owners before progressing. [OWASP ASVS](https://asvs.owasp.org/). |
| 10 — Deployment preparation | Rehearsed release, migration and rollback, alert routing and owner acceptance of residual risks and measured operating limits. Obtain deployment approval separately. |

## Performance and recovery measurements

1. Build versioned synthetic datasets for the launch estimate and at least two larger shapes. Record number of recordings, stored observation days, complete/missing data proportions, chart history length and proportion of corrections. State hardware, replicas, resources, network location, DB connection/pool limits, runtime versions, seed, and Redis/CDN configuration alongside the results.
2. Measure cold and warm visits to current charts, archive, search and detail pages. Separate CDN hit, API cache hit, public origin read and private/admin workloads. For an authorized staging run, combine representative reads with collection, generation, CSV staging or approval. Use provider stubs at configured per-provider rate ceilings. Warm up, sustain representative load, step upward to quantify saturation and repeat with a worker or service restarting under load.
3. Record throughput, p50/p95/p99 latency, expected and unexpected errors, CDN hit and origin rate, CPU and memory, database I/O and pool wait, query counts, Redis use, queue age and retries, chart-generation time, and time to public correction visibility. Use `EXPLAIN (ANALYZE, BUFFERS)` with representative SELECTs in staging and inspect suspected sequential scans, sorts, stale estimates and N+1. Use plain `EXPLAIN` or a disposable staging transaction for statements that write data. [PostgreSQL 17 EXPLAIN](https://www.postgresql.org/docs/17/using-explain.html).
4. Agree numerical latency, error, queue age, data freshness, and recovery time/recovery point budgets with the owner after measuring the initial baseline. Encode approved budgets as staging load thresholds and report exact measured values and supported configuration. Run a separate restore drill on a clean environment, reconcile publications/outbox and authorization, and record observed data loss and downtime with validation sign-off.

## Phase 3 expected ranking fixtures

The Phase 3 engine and PostgreSQL suites implement these cases. See the [fictional fixture commands](../README.md#fictional-phase-3-demonstration) for local reproduction. Use synthetic subject IDs and source evidence. Keep tests that exercise the full comparator and publication workflow separate from Phase 2 infrastructure tests.

| Fixture | Expected order or outcome |
| --- | --- |
| Daily 151 vs daily 150, previously unranked vs previous rank 1 | 151 first |
| Daily tie, previous ranks 2 and 7, lower and higher seven-day score respectively | Previous rank 2 first |
| Daily tie, debut and re-entry without previous ranks, verified seven-day gains 120 and 240 | Re-entry first |
| Daily tie, neither previous rank, complete seven-day zero and one missing day | Complete score first |
| Daily tie, neither previous rank nor comparable week for either entry | Bytewise immutable ID ascending |
| Latest public provisional edition between two authoritative editions | Provisional rank ignored, prior authoritative rank used |
| Near-total recording coverage with a missing top-ranked or high-impact release | Significance gate blocks proposed provisional publication pending review |
| Late correction alters a preceding-seven-day total or a later edition's previous rank | Recompute dependent editions. Hold publication if any replacement fails finalization. |

## Phase 4 regression and demonstration

Run `pnpm api:check` against the local Compose PostgreSQL service after a build. It applies all migrations to isolated fixture databases with separate migration and API logins, invokes identity and authorization scenarios and runs the published-chart workflow. Covered outcomes include generic credential and recovery responses, session rotation and expiration, logout, account disabling, rate limits, owner reassignment, role revocation, bounded requests, ETag validation, precise counts, hidden drafts and unexpected candidate states, both authorized publications and atomic correction. The Better Auth assurance suite verifies production-mode Secure cookies against local PostgreSQL. The same command starts the standalone Next.js production build and two local NestJS/Fastify instances sharing the disposable PostgreSQL database. The proxy test covers origin enforcement, cookie forwarding, login and recovery, logout and revocation across instances, shared authentication throttling, body bounds, chart cache revalidation and log redaction. The generated OpenAPI document is checked for representative route contracts, authorization and exact decimal-string chart counts. Managed HTTPS ingress and browser recovery remain staging requirements. See the [demo commands](../README.md#fictional-phase-4-api-demonstration) and [phase evidence](../PLANS.md#phase-4-implementation-and-verification).

## Phase 5 administration acceptance

Run `RUN_ADMIN_BROWSER=1 pnpm api:check` after the production build and Chromium installation. The runner migrates separate disposable databases, sets runtime grants, runs the API integrations, and launches standalone Next.js and a real Fastify API for the browser workflow. The suite exercises protected routes, catalogue registration, manual baselines, CSV review and commit, both chart publications, public API reads, historical correction and responsive keyboard navigation. The fixture catalogue used for the native preview is separate from verification.

## Phase 6 publication and history acceptance

Run the workspace tests and Phase 5 browser acceptance after building. The web unit tests verify lossless values above JavaScript's safe integer limit, legitimate zero, unavailable platforms and discontinuous dates. The API integrations exercise public association and chart-history contracts using the restricted database login, including exact counts, authorization, cursor bounds and conditional requests after a real correction.

Start the [native public preview](../README.md#public-publication-and-native-macos-preview). For complete browser coverage, start a second empty, migrated fixture on loopback ports 3070–3072 with its own database, auth origin and Redis namespace. Use an owner-only `.endercharts/phase6/empty.env` and launch it with `node --env-file=.endercharts/phase6/empty.env scripts/admin-preview.mjs`. Install Playwright Chromium and run:

```sh
pnpm --filter @endercharts/web exec playwright install chromium
PUBLIC_TEST_ORIGIN=http://127.0.0.1:3060 \
  PUBLIC_EMPTY_ORIGIN=http://127.0.0.1:3070 \
  pnpm --filter @endercharts/web test:public
```

The separate configuration checks desktop and mobile against the production standalone web build, including chart pagination, current and corrected editions, missing dates, empty output, catalogue browsing, search, exact histories, keyboard focus and guest denial. Without the empty origin the two empty-state cases are skipped. Stop the empty preview after verification.

## Phase 7 collection acceptance

Use the [collection preview runbook](../README.md#collection-and-jobs-preview) to allocate fresh PostgreSQL and authenticated Redis fixture state. Run the tests with a restricted runtime role. Keep the queue integration prefix unique and disposable. For direct schema tests, supply owner, API and worker logins in `DATABASE_PHASE7_TEST_URL`, `DATABASE_PHASE7_APP_TEST_URL` and `DATABASE_PHASE7_WORKER_TEST_URL`.

| Command | Scope |
| --- | --- |
| `pnpm test --env-mode=loose --force` | Provider normalization, exact counts, bounded retry policy, scheduler rules and existing workspace and auth cases. |
| `pnpm api:check` | Phase 4 through 7 API and identity checks, with a separately provisioned database for collection permissions. |
| `node --test packages/database/test/phase7-schema.integration.test.mjs` | Dedicated PostgreSQL worker privilege, relational constraint and source revocation checks. |
| `pnpm collection:integration` | Real Redis and PostgreSQL, concurrent schedulers and workers, queue transport failure, lost delivery, lease replay and idempotency, retry timing, in-flight pause, expiry, private generation, operator publication and correction. |
| `pnpm collection:pilot` | Deterministic 14-day simulated workload with exact counts, quotas, missing and stale readings, timing and coverage. Zero external provider requests. |
| `pnpm --filter @endercharts/web exec playwright test --config playwright.collection.config.ts` | Isolated desktop and mobile collection access, keyboard behavior, filtering and job inspection. Set the loopback origin and fictional operator credentials in private test environment variables. |

Run the existing public, admin, chart-service and database suites separately. Compare runtime and simulated latency with explicit labels. Deployment capacity, external quota behavior and recovery targets require controlled measurements with real approved sources.

## Phase 7.1 legacy collector migration

Run `pnpm collection:migration:integration` with the dedicated loopback fixture from the README. The scenario registers the two fictional profiles once through the authenticated administration API, discovers an album, EP and single, then advances six collection boundaries. It verifies the shared ISRC mapping, discovers a later album, checks exact sub-1,000 observations and creates both chart candidates through real BullMQ deliveries. It checks that the new album contributes only after adjacent readings are available. The test confirms that the worker lacks direct publication and source-grant write privileges.

Provider tests use fixture responses for artist.tools and injected transports for the documented catalogues. No external credentials or live ingestion are required.


## Phase 8 artwork and media

- `pnpm --filter @endercharts/api exec vitest run test/artwork.test.ts` exercises decoding, cropping, metadata stripping, and the filesystem adapter.
- Run `node --env-file=<private-fixture-env> --test apps/api/integration/artwork.integration.mjs` with owner and restricted API URLs in `ARTWORK_TEST_DATABASE_URL` and `ARTWORK_TEST_APP_DATABASE_URL`. Use a dedicated loopback `endercharts_fixture_artwork_*` database.
- Run `pnpm --filter @endercharts/web exec playwright test --config playwright.artwork.config.ts` against the dedicated preview with `ARTWORK_TEST_ORIGIN`, `ARTWORK_TEST_EMAIL` and `ARTWORK_TEST_PASSWORD`. It exercises both viewport modes through the same-origin gateway.
- A Compose restore drill should back up real variants, restore to independent volumes and PostgreSQL, verify asset hashes and login role privileges, and check cache-safe removal. [Restore runbook](DEPLOYMENT.md#artwork-backup-and-restoration)

## Phase 9 readiness gates

Run the workspace gates using the pinned Node and pnpm versions. Against a disposable Compose database and queue, run `RUN_ADMIN_BROWSER=1 RUN_COLLECTION_ARTWORK=1 pnpm api:check`. This adds restricted-role collection schema tests, the real BullMQ replay and discovery suites, and the artwork lifecycle to the API and authentication checks. It provisions unique databases and removes them after the run. Run the dedicated browser tests with the isolated Phase 9 preview and the accessibility commands in the linked results.

Use the labelled benchmark data and before/after query-plan procedure. Test production Compose separately using the TLS overlay and an isolated project. Keep runtime containers off public networks during failure and restoration drills. Preserve captured evidence and label skipped, blocked and inconclusive checks explicitly. [Benchmarks](phase9/performance.md) · [Accessibility](phase9/accessibility.md) · [Recovery](phase9/recovery.md).

## Phase 10 release verification

Run the existing workspace, browser and database-backed integration gates. Add the monitoring and offline pilot Node tests, the isolated historical workload, and the private TLS staging and candidate rollback checks. Keep measurement fixtures and operational artifacts private. [Reproduction and results](phase10/verification.md) · [Independent assurance](phase10/assurance.md).
