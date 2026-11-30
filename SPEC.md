# EnderCharts project specification

EnderCharts is an independent daily music-chart publication for the Ender community across TikTok and X. It covers eligible music released on Spotify and SoundCloud. The initial product is a public editorial website and a restricted operations interface for registering music, collecting reliable counts, reviewing exceptions and publishing traceable charts.

## Initial product

| Surface | Requirements |
| --- | --- |
| Ender Hot 100 | Up to 100 canonical songs ordered by eligible combined daily streams |
| Ender 200 | Up to 200 eligible albums and EPs ordered by attributed constituent-track daily streams |
| Public publication | Homepage, both daily charts, historical archive and date navigation, song, album/EP and artist pages, search and methodology |
| Chart rows | Rank and movement, previous and peak rank, days charted, days at No. 1, debut/re-entry, artwork, credits, daily streams and platform breakdown |
| Catalog pages | Approved artwork, canonical credits, relevant platform links, streaming history, chart history, lifetime snapshot totals when licensed and total verified gains with coverage context |
| Administration | Artist, track, release and recording associations, artwork, manual count entry, CSV validation/import, snapshot history, manual/scheduled collection monitoring, failed jobs, anomaly review, generation/preview/publication, historical corrections, audit and privileged user/permission management |
| Access and experience | Responsive layouts, semantic landmarks, keyboard navigation, accessible charts with text/table equivalents, visible data statuses, original editorial identity subject to owner approval |

## Data and chart requirements

- Maintain canonical tracks, their normalized credits, release/edition listings and platform recording mappings. The same recording can contribute on each platform once per eligible period. Model duplicate platform uploads, remixes and release attribution separately.
- Collect exact cumulative counters with source evidence and immutable revisions. The initial observation establishes a baseline. Derive a platform's daily streams from valid compatible snapshots for adjacent chart dates. Sum eligible Spotify and SoundCloud deltas with equal weighting.
- Distinguish a valid zero from an unavailable counter. Quarantine counter regressions, stale updates, duplicates, identity conflicts and other anomalies. A gap produces no inferred daily total. Preserve the known evidence and review legitimate replacements.
- Store timestamps in UTC and keep date bucketing anchored to a versioned chart timezone, cutoff and observation window. Publish up to each chart's capacity using combined daily gains, previous authoritative rank, comparable seven-day gains and immutable ID, in that order. Apply explicit release eligibility.
- Precompute and persist the full chart results, eligible data provenance, revisions and statistics. Keep public reads on committed publications with explicit edition status, and republish corrections with auditable history. Require complete expected launch coverage and support versioned count thresholds plus missing-subject significance gates. Public provisional editions require separate owner approval.
- Use only sources with the required access, persistence and publication rights. Ship documented, rate-limited provider adapters where feasible and an authorized manual/CSV workflow. Isolate development fixtures from live ingestion and publication.
- See [approved chart methodology](docs/METHODOLOGY.md) and [streaming provider feasibility](docs/STREAMING_PROVIDERS.md) for the approved rules and the operating decisions that remain open.

## Architecture and operations

- Use strict TypeScript across a pnpm/Turborepo workspace with separately deployable Next.js web, NestJS/Fastify API and BullMQ worker. Shared packages cover database, chart engine, providers, auth, object storage, validation, shared types, config and UI.
- PostgreSQL is the primary source of truth. Prisma handles common data access and migrations, and reviewed parameterized SQL handles measured critical paths and PostgreSQL constraints that need it. Use pooled connections, explicit transactional boundaries, indexed historical reads and safe integer serialization.
- Serve published charts via versioned/cacheable public APIs and pages. Use short TTLs and post-commit invalidation for latest or date aliases. Apply pagination, query analysis, load measurement and independently scale web, API and worker.
- Queue collection, validation, calculation, generation, retries and image work with Redis/BullMQ, durable job intent and job state in PostgreSQL, bounded concurrency, per-provider quotas, backoff, recovery and graceful shutdown. Keep OpenAPI contracts, structured redacted logs, Sentry error reporting and OpenTelemetry-compatible context propagation.
- Docker Compose supports a single self-hosted Linux deployment on AMD64 or ARM64. Use self-hosted PostgreSQL and Redis with persistent local artwork by default. Keep development, staging and production credentials and data separate. The operating budget is €0 in recurring subscriptions, excluding domain renewal. An optional storage adapter may support S3-compatible storage in a later phase. Require migrations, backup and restore drills, CI gates and service readiness checks.

## Accounts, assets and future scope

Prepare guest, registered user, artist, moderator, administrator and super administrator roles. The API owns permission checks and resource scopes. Use established auth with secure HTTP-only sessions, verification, reset, revoke, credential throttling and Origin/CSRF protections. Prepare OAuth, MFA/passkeys, privacy data export/deletion and artist-account ownership. Initial scope proposes invitation-only operators and public browsing, with public signup enabled only after the owner approves the account workflows.

Upload through short-lived authenticated instructions to private quarantine, with type, byte and quota controls. Process admitted image formats with Sharp and serve only approved optimization variants through the CDN. Keep original/private files in object storage with authorized downloads. Metadata and ownership remain relational.

Verified artist profiles and claims, public submissions, user avatars, private files, following and personalized libraries, advanced analytics, an expanded developer API, mobile clients and weekly/monthly/yearly/all-time/artist charts are expansion points. Preserve stable identifiers and real historical inputs so these features can be added without altering initial chart results.

## Acceptance and decisions

The release must pass the applicable unit, integration, end-to-end, independent security and performance review, data coverage and source-rights gates. Record approval and ownership of launch methodology, provider scope, operator workflow, identity and operations budgets in [PLANS.md](PLANS.md). [Architecture](docs/ARCHITECTURE.md) · [Database](docs/DATABASE.md) · [Security](docs/SECURITY.md) · [Deployment](docs/DEPLOYMENT.md) · [Testing](docs/TESTING.md).
