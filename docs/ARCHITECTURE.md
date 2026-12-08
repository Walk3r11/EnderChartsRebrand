# System architecture

## Runtime and module boundaries

```mermaid
flowchart LR
  Browser --> Edge["HTTPS ingress / first-party routes"]
  Edge --> Web["Next.js web"]
  Web --> API["NestJS / Fastify API"]
  API --> PG[("PostgreSQL")]
  API --> Media[("Private persistent artwork volume")]
  Worker["BullMQ worker"] <--> Redis[("Queue Redis")]
  Worker --> PG
  Worker --> Sources["Approved streaming providers"]
  Worker --> Engine["Pure chart engine"]
```

Compose runs the three application processes, PostgreSQL, and Redis on one host. `apps/web` owns server-rendered publication, search and admin UI. Its server-side web layer sends first-party requests to the private API, including approved session headers and forwarding Set-Cookie for the auth routes. Browsers use a single canonical origin. `apps/api` owns validation, authenticated sessions, permission checks, catalog, imports, chart reads, approved workflow commands, bounded Sharp processing, and authorized artwork delivery. `apps/worker` dispatches the durable database outbox and handles provider collection, validation, derived metrics, generation, catalogue artwork reference discovery and post-publication invalidation. BullMQ jobs are retryable execution requests. PostgreSQL is authoritative for data and workflow state.

| Package | Owns and exposes |
| --- | --- |
| `packages/database` | Prisma client, pooling, migrations, repositories, transaction helpers and measured parameterized SQL |
| `packages/chart-engine` | Pure adjacent-day delta, coverage, ranking, release attribution and chart history calculations |
| `packages/streaming-providers` | Capabilities, recording identity, exact count acquisition, source policy, typed failures and retry hints |
| `packages/auth` | Better Auth integration and principal/session adapters. API services own permissions and domain resource scopes. |
| `apps/api/src/artwork` | Artwork lifecycle, local filesystem adapter, quarantine and approved derivative delivery |
| `packages/validation` | Runtime schemas for IDs, dates, integer strings, imports and DTOs |
| `packages/shared-types` | Versioned commands, read models, public enums, provenance and job payloads |
| `packages/config` | Fail-fast environment parsers and public/private config boundaries |
| `packages/ui` | Accessible design primitives and shared web components |

Package dependencies point inward from application adapters to domain contracts. Publish explicit exports so browser code only sees safe types and UI dependencies. The engine accepts effective windows and a sorted input manifest through data-only interfaces, and has no HTTP, network, wall-clock, queue or persistence dependencies. Keep scheduling in worker orchestration and authorization in API use cases.

## API and event contracts

Public REST under `/api/v1` provides chart definitions, latest and dated editions, archives by cursor, track/release/artist lookup, streaming and chart history, and paginated catalog search. Use stable IDs or slugs with canonical routing. Return publication and revision identifiers, chart date, methodology version, coverage metadata, platform breakdown statuses and rank statistics. Exact counts are canonical base-10 strings. Chart dates use ISO calendar date strings and instants use UTC ISO timestamps. Public schemas exclude drafts, operator identities, provider evidence and secret references. Only a separately approved provisional publication path may expose provisional editions, with explicit status and coverage metadata.

Admin REST provides scoped catalog operations, import dry-run and commit, snapshot and job inspection, generation and private preview, anomaly review and explicit publication/correction commands. Bind mutations to authenticated principals. Reusing an idempotency key with a different validated body conflicts. Generate OpenAPI with public and restricted sections scoped to intended readers. The worker receives stable work IDs and versioned context through job payloads, loads authoritative state in PostgreSQL, and resumes recoverable steps after duplicate delivery.

## Phase 3 implementation

The dependency-free `@endercharts/chart-engine` calculates daily metrics, coverage, rankings and streaming history. The internal `@endercharts/chart-service` applies calendar rules and provides generation, publication and correction commands through a PostgreSQL store. The service is callable by trusted internal code. Phase 4 binds the actor to the authenticated operator and exposes permission-checked commands. The web forwards API calls through its same-origin bridge. The worker still runs its health and queue foundation.

Generation freezes evidence and history in deterministic candidate digests. Publication recomputes the candidate, verifies stored evidence and gains, and compares the expected public head. Corrections replay the authoritative suffix of one chart and switch all replacement heads in one transaction. A correction shared by both chart definitions requires a command for each affected chart. PostgreSQL appends an outbox row with each committed publication. Dispatch belongs to a later integration phase.

## Public publication rendering

Next.js renders public pages from the versioned REST API. The server-only public transport sends credential-free requests to the configured internal origin, rejects redirects and uses no-store fetches. A bounded in-process map holds public representations with their ETags. Each read contacts the origin, and only a 304 response authorizes reuse. API outages surface an unavailable state. Public navigation avoids prefetching edition aliases. Rank pagination pins the edition ID and asks the reader to restart if a correction changes it.

Song and album/EP streaming and chart-history pages share one PostgreSQL repeatable-read snapshot. Correction commits can replace or remove a rank while a reader is browsing. The grouped history response keeps both projections at the same publication state and has one ETag. Individual history endpoints remain available.

Recharts receives bounded numeric coordinates derived with BigInt. Tooltips and keyboard-accessible tables use the original decimal strings, and nulls break the graph line. Cumulative gains and lifetime source counters are distinct. Public pages display verified gains, with lifetime presentation dependent on explicit display rights. Artwork uses qualified active asset references and responsive AVIF or WebP. A labelled placeholder covers catalog entries without approved artwork.

## Collection, generation and publication

1. Resolve chart-day boundaries and the effective catalog. Persist collection intents for specific recordings and provider/date. Dispatch outbox rows after commit. Scheduled and manual collection share the same dedupe policy.
2. Workers apply account- and platform-aware limits across replicas, timeouts and bounded jittered backoff with upstream retry hints. Store permitted immutable observations with distinct effective, observation and ingestion times, provenance and evidence pointers. Manage acceptance and correction through separate audited decisions. Chart date D's closing boundary is also D+1's opening boundary.
3. Freeze accepted observation IDs, catalog and methodology inputs for generation. Persist metrics, frozen prior-edition and seven-day ranking references, per-chart coverage and missing-subject significance, and chart candidates. Repeated inputs reuse the completed revision. Stale inputs cannot be published with an old approval.
4. An authorized command switches the edition's publication pointer and records approval and outbox intent in one PostgreSQL transaction. Corrections switch the complete impacted set for a chart, including dependent revisions and rankings. An origin read sees a complete committed revision.
5. Serve cacheable revision content and short-lived public latest/date aliases with ETags. Post-commit revalidation invalidates affected aliases, homepage, archives and analytics. Retry invalidation and bound residual staleness with TTLs. Govern rights-withdrawal deletion and CDN purge separately. [Database](DATABASE.md) · [Methodology](METHODOLOGY.md) · [Deployment](DEPLOYMENT.md).

The authorized API accepts a bounded upload into a private quarantine directory. Sharp verifies bytes, applies the crop, strips metadata and writes catalogue-sized AVIF and WebP variants under a generated UUID. The raw upload is then discarded. The API checks all variants before transactional approval and validates active rights and catalogue visibility at image delivery. `ArtworkStorage` is the replaceable boundary for the local adapter and a future object store.

Phase 9 reserves the artwork upload slot before opening the Fastify request buffer. The API and worker expose bounded internal diagnostics, and the self-hosted Compose topology separates web, API, database and Redis connections. Managed ingress passes client addresses only through the configured shared trust boundary. Redis restricts each named user to its queue or health capability. A restored instance remains on a private network under a durable recovery hold until reconciliation and verification. [Operational signals](phase9/operations.md) · [Recovery](phase9/recovery.md).

## Frontend and operations

Build semantic server-rendered editorial pages and shared design tokens. Include responsive chart rows, accessible status labels, text or tables for interactive Recharts views, and meaningful keyboard focus. Run Recharts in client components. Raw integer strings remain authoritative in accessible values and tooltips. Catalog pages show accepted platform points and coverage gaps. Get owner approval for visual identity before final UI acceptance.

Begin with indexed PostgreSQL queries and cursor pagination. Add richer search indexes when search behavior or measurements justify them. Use trace context across request, outbox and job boundaries, redacted structured logs, Sentry error reporting and OpenTelemetry-compatible metrics/traces. Observe queue age, deadline/coverage failures, correction and invalidation delay, publication conflicts, and pool saturation. [Testing](TESTING.md) · [Deployment](DEPLOYMENT.md).

## Compatibility review

The following lines were reviewed against official documentation. The workspace pins runtime dependencies in `pnpm-lock.yaml`. Phase 4 adds Better Auth 1.7.28 and the NestJS OpenAPI integration. Recharts renders chart history and Sharp generates local artwork variants. Telemetry exporters remain optional rollout decisions. Verification evidence and any platform limits are recorded in [PLANS.md](../PLANS.md).

| Area | Proposed starting point and evidence |
| --- | --- |
| Runtime | Patched Node **24 LTS**, strict TypeScript **5.9**, ESM for server packages, separate Next and Nest compiler settings and Nest decorator metadata. Node 24 is explicitly supported by Prisma 7. [Node releases](https://nodejs.org/en/about/previous-releases) · [Prisma 7 prerequisites](https://www.prisma.io/docs/guides/upgrade-prisma-orm/v7) · [Nest migrations](https://docs.nestjs.com/migration-guide) |
| Web | Next.js **16** active LTS, compatible React **19.2** and matched React DOM/types, Tailwind **4** with PostCSS, Recharts **3** with matching react-is where required. Check hydration and responsive chart rendering. [Next support](https://nextjs.org/support-policy) · [Next 16](https://nextjs.org/docs/app/guides/upgrading/version-16) · [Tailwind](https://tailwindcss.com/docs/installation/framework-guides/nextjs) · [Recharts](https://recharts.github.io/en-US/guide/installation/) |
| API | NestJS **12**, matched core/common/platform packages, Fastify **5** and compatible Swagger and Fastify plugins. Test auth body handling, proxy headers, OpenAPI output and shutdown. [Nest releases](https://github.com/nestjs/nest/releases) · [Platform manifest](https://github.com/nestjs/nest/blob/master/packages/platform-fastify/package.json) · [Nest OpenAPI](https://docs.nestjs.com/openapi/introduction) |
| Data | PostgreSQL **17**, Prisma **7** and matched pg adapter, pooled runtime connections and direct migrations. Prisma 8 was listed as a release candidate during review. [PostgreSQL support](https://www.postgresql.org/support/versioning/) · [Prisma databases](https://docs.prisma.io/docs/orm/v7/reference/supported-databases) · [Prisma release status](https://www.prisma.io/docs/orm/release-status) |
| Identity | Stable Better Auth **1.x** with the Prisma adapter and a route-specific Fastify bridge, subject to the integration and security gate. Compare the managed fallback in [SECURITY.md](SECURITY.md). [Prisma adapter](https://better-auth.com/docs/adapters/prisma) · [Fastify integration](https://better-auth.com/docs/integrations/fastify) |
| Jobs and assets | BullMQ **5** with self-hosted Redis, persistence and noeviction. Sharp uses the pinned native packages for the runtime architecture. Artwork has a persistent local volume. [BullMQ production guide](https://docs.bullmq.io/guide/going-to-production) · [Sharp](https://sharp.pixelplumbing.com/install/) |
| Build and test | pnpm **10** candidate and Turborepo **2**, frozen lockfile, controlled native builds, Vitest with compatible Vite, and Playwright with matched browser binaries. Use GitHub Actions and Docker Compose with a glibc image verified for Prisma and Sharp. [pnpm](https://pnpm.io/installation#compatibility) · [Turbo](https://turborepo.dev/docs/support-policy) · [Vitest](https://vitest.dev/guide/) · [Playwright](https://playwright.dev/docs/intro) |
| Observability | Sentry Next and Node SDKs and one OpenTelemetry provider/export pipeline per process where needed. Test secret redaction and sampled overhead. [Sentry](https://docs.sentry.io/platforms/javascript/guides/nextjs/) · [OpenTelemetry](https://opentelemetry.io/docs/languages/js/getting-started/nodejs/) |

Use a modular monolith, PostgreSQL search and durable queues initially. Service extraction, separate search infrastructure and partitioning depend on measured demand. [Architecture decisions](adr/README.md).

## Phase 4 application boundaries

Next forwards the bounded, same-origin API paths to NestJS over the internal service network. Nest owns environment validation, JSON limits, request policies and structured errors. The identity adapter passes an allowlisted set of requests to Better Auth, and PostgreSQL supplies the current session and grants. API controllers shape requests and bounded public DTOs. Chart operations delegate generation and approvals to the chart service and existing engine. A transaction authorization callback runs under the same database lock as chart writes. Redis remains the worker's queue backend. Public chart revalidation uses PostgreSQL's authoritative head and a validator over the public DTO. [API contract](API.md) · [Data model](DATABASE.md) · [Security](SECURITY.md).

## Phase 7 durable collection

The worker resolves chart days with the approved calendar service and stores collection windows against the closing tracking boundary. PostgreSQL serializes run allocation and freezes a roster of primary, effective recordings when a window opens. Preparation starts after the closing window and all collection jobs are terminal. It invokes the chart service for each definition, preserving coverage, attribution, rank rules and the existing publish gate.

A job moves through scheduled, queued, running, retrying, and a terminal status of successful, failed, cancelled, expired or review. The run and job IDs are database-assigned. Each delivery carries only a schema version, job ID and attempt number. The processor acquires a short lease and writes an attempt row in one transaction. Observation append, selection, outcome and outbox admission commit together. On lease expiry, reconciliation releases the job for an eligible retry or marks it terminal. A provider row is locked while checking replica-wide concurrency and the rolling request budget. Retries combine bounded exponential jitter, Retry-After and provider-wide backoff, and stop at the exclusive window end. Repeated authentication, permission and response incompatibility failures pause the fixture provider.

The scheduler records durable intent and hands delivery to BullMQ through the collection outbox. The dispatcher retries between bounded batches. Reconciliation reopens aged deliveries still pending in PostgreSQL if queue delivery was lost. Exhausted attempts surface as a failed job and outbox record. An eligible operator retry reopens both. Observation and run completion notifications remain recorded as domain events. Existing chart-publication outbox records produce chart/date revalidation receipts. Public pages already revalidate the authoritative ETag on each origin read, including current charts, archives and history. The dispatch metric measures receipt lag. A future managed edge cache will need its own targeted invalidation integration and propagation measurements.

## Phase 10 deployment surfaces

The staging overlay exposes only a loopback HTTPS listener and uses project-local volumes and networks. Optional monitoring probes use separate internal networks and aggregate diagnostics. The offline pilot evaluator is an operator tool outside the request and job paths. Versioned release bundles keep PostgreSQL, Redis and artwork on the same host and allow recovery rehearsal using an independently supplied manifest checksum. [Implementation](phase10/implementation.md) · [Staging topology](phase10/deployment.md).
