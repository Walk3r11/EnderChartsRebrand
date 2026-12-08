# EnderCharts implementation roadmap

The owner approved Phases 1–5 and the Phase 6 editorial direction. Phase 6 was verified and pushed as `da8a9b3`. The owner authorized the Phase 7.1 legacy collector migration after the Phase 7 implementation and legacy audit. The owner approved Phase 8 after the Phase 7.1 verification gate. The owner approved Phase 9 and authorized Phase 10 release preparation. The canonical checkout is available at `~/Desktop/EnderChartsRebrand`. The controller updates this file after each phase with completion evidence, linked decisions, unresolved risks and the next gate.

## Phase progress and exit gates

| Phase | Status | Work and dependencies | Exit criteria |
| --- | --- | --- | --- |
| 1. Design and feasibility | Approved, with methodology revisions recorded | Document stack, boundaries, schemas, methodology, security, provider terms, operations, tests and native agent roles | Owner authorizes initial implementation and records methodology and data-rights gates |
| 2. Monorepo and database | Owner approved. Hosted CI pending. | Establish pnpm/Turbo, strict TypeScript, web/API/worker skeletons, Compose, isolated PostgreSQL/Redis, migration role, environment example and CI. Smoke-test major version matrix. | Frozen install, lint/types/build, bootstrap from empty DB and smoke tests pass locally and in CI |
| 3. Engine and history | Owner approved. Hosted CI pending. | Build pure chart engine, PostgreSQL observation/acceptance models, metric and edition revisions, deterministic ties and replay | Unit tests for baseline, gaps, corrections, release attribution and history pass. PostgreSQL tests prove concurrent idempotency and atomic updates. |
| 4. API and identity | Owner approved. Local and hosted verification passed. | Implement validated public/admin REST, schema/OpenAPI, Better Auth through Fastify, permission checks, secure sessions and operator invitation | Full auth/role matrix and end-to-end session tests pass through the web/API proxy. Select managed fallback if Better Auth gate fails. |
| 5. Admin and manual intake | Owner approved. Administration redesign verified locally. | Build catalog management, CSV dry-run/commit, manual observations, issue triage, chart preview, approvals, audit and corrections | Operators can register a small roster, review conflicts and run private complete editions using authorized data or isolated fixtures. Concurrent retries and corrections pass. |
| 6. Public website and history | Implemented, verified and pushed. | Build public editorial pages, archive, search, accessible chart rows and historical analytics. Integrate revision cache policies with private staging or fixtures. | Owner accepts visual direction. Browser, keyboard/accessibility, pagination, precision and revision/correction visibility checks pass. |
| 7. Streaming automation and jobs | Implemented and verified with isolated fixtures. Owner acceptance and real source rights pending. | Run a limited time-series pilot. Build BullMQ schedule, dispatch, collection monitoring, rates, retries and replay. Add external adapters only after each source gate passes. | Bound lag and quota under retries, verify authorization, rights and cadence for every enabled path. A manual-only scope remains eligible under the same rights and coverage requirements. |
| 8. Artwork and media | Owner approved, pushed and verified | Local filesystem adapter, quarantine, responsive WebP and AVIF, rights review, retirement and restore | Authorization, file limits, variant delivery, cache revocation and Linux restore verified. |
| 9. Security, load and readiness | Owner approved. Local and hosted verification passed at `6a2e5f5`. | Independent review of authorization, data integrity, provider boundaries and operations. Browser, accessibility, query, representative load and recovery checks are recorded. | Pass hosted CI and confirm the documented production activation decisions before rollout. |
| 10. Deployment preparation | Release candidate implemented. Rehearsal evidence in the verification record. | Private staging, versioned releases and rollback, monitoring, offline pilot, security and privacy operations, and product verification. | Review technical evidence and residual risks. Real pilot, deployment, live collection and public launch require explicit authorization. |

First real chart publication requires a rights-cleared, representative coverage pilot for every chosen acquisition path, including manual-only, plus the release readiness and deployment approvals. Phase 6 verified the public feature surfaces with isolated fictional data.

Beyond Phase 3, independent frontend and provider work can proceed against stable shared contracts. The controller coordinates migrations, lockfile edits and the order of integrating generated API schemas. See [test gates](docs/TESTING.md) and [contributor instructions](AGENTS.md).

## Decisions and dependencies

| Decision | Recommended baseline | Deadline / owner |
| --- | --- | --- |
| Authorize Phase 4 | Approve the authenticated API and permission integration once the Phase 3 results have been reviewed. | Before Phase 4 entry / project owner |
| Confirm operating parameters | The owner approved UTC midnight and the initial 30-minute window, strict launch finalization, attribution and the tie order. Determine launch roster, provisional thresholds and missing-subject impact bands from the pilot. Public provisional publication requires separate owner approval. See [methodology](docs/METHODOLOGY.md). | Before the data pilot and any provisional publication / project owner |
| Clear count evidence | Identify an operator and obtain written scope for track access, covered retention, derived rankings and display. Verify time windows and cohort coverage. If limited to one platform or manual-only, get owner approval for that public scope. | Before real data admission and before public release / project owner and designated data operator |
| Confirm pilot size and schedule | A small consented catalog with both single- and dual-platform tracks for at least 14 consecutive days is proposed. Record late/stale evidence and staff time. Define policy from observed coverage. | Before Phase 7 pilot / operator and project owner |
| Authentication operations | Operator provisioning, verified identity and explicit publisher grants are implemented. Review staff MFA, recovery staffing, mail and ingress before rollout. Review public signup separately. | Before live operator access / owner and API lead |
| Artwork and identity | Supply or approve visual marks, design direction, editorial attributes, rights evidence and asset limits. | Before final Phase 6/8 acceptance / project owner |
| Deployment targets and budgets | Choose regions, jurisdiction/data residency requirements, retention and recovery objectives, uptime and performance targets, service/billing limits, staging access and release owner. | Before provisioning and Phase 9 acceptance / project owner |

## Open risks

| Risk | Mitigation and gate |
| --- | --- |
| Spotify standard API cannot provide exact cumulative streams and ordinary artist access has transfer/republication limitations | Require separately cleared evidence or explicitly approve a narrower chart; no unofficial collection path |
| SoundCloud counter exists, but official terms restrict persistent user data storage | Require documented rights and validate production credentials and aggregate/retention semantics before automation |
| Late updates, rounded displays and incompatible reporting slots can distort daily charts | Accept exact evidence only, pilot cadence and emphasize reporting boundaries; require an explicit gap workflow and reviewed coverage |
| Ambiguous identities and retrospective edits change prior and subsequent chart statistics | Effective-dated mapping, cross-date impact previews, immutable revisions and transactional corrections |
| Operator account compromise, upload abuse and credential handling | Invite-only administration, verified accounts, required MFA/step-up, guarded permissions, quarantine, audit and independent review |
| Vendor startup quotas and cost are unmeasured | Confirm terms and quotas before purchases, instrument source and worker load and benchmark before setting capacity |
| Terms changes, personal-data requests and restoration can resurrect withdrawn artifacts | Version rights and retention rules, apply revocation/restore ledger, purge derived caches and rehearse accordingly |

## Phase 1 contributors

- `infrastructure` researched and drafted [database](docs/DATABASE.md) and [deployment](docs/DEPLOYMENT.md).
- `streaming` researched [Spotify, SoundCloud and manual intake](docs/STREAMING_PROVIDERS.md) and reviewed cross-document source-rights and cutoff contracts.
- `assurance` researched authentication and drafted [security](docs/SECURITY.md) and [testing](docs/TESTING.md), with an independent review of core contracts.
- The controller owned the shared interfaces, editorial/frontend and API architecture, specifications, proposed methodology, project agent settings, decisions and integration review. Dedicated backend and frontend roles are configured for later phases.

No provider connection, runtime benchmark, application build or deployment is recorded for Phase 1.

## Phase 2 implementation and verification

The canonical repository is the Desktop EnderCharts directory, initialized on branch `main`. The foundation contains three applications, shared packages, strict TypeScript, a frozen pnpm lockfile, health endpoints, a Prisma 7 catalog migration, authenticated local Redis/BullMQ, Compose profiles, a credential generator and a pinned-action CI workflow. [Local setup](README.md) · [Database migration](packages/database/prisma/migrations/20261125000100_catalog_foundation/migration.sql).

| Gate | Result on the local verification host |
| --- | --- |
| Stable and compatible dependencies | Node 24.22.3, pnpm 10.34.9, Turbo 2.11.13, TypeScript 5.9.3, Next 16.4.6, React 19.2.9, Nest 12.6.2/Fastify 5.12.8, Prisma 7.10.1 and BullMQ 5.81.6 are pinned by manifest and lockfile. Verified engine and peer compatibility by frozen install, test and build. ESLint 10 uses the standalone Next rule plugin and compatible React Hooks rules. |
| Source and build | Frozen install, Prettier, ESLint, TypeScript, Prisma validation and all production builds passed. The API and worker packages ran from isolated production-only package directories. |
| Automated tests | 15 Vitest cases and four desktop/mobile Playwright cases passed. Four integration tests passed on isolated PostgreSQL 17.12, including catalog constraints, role restrictions and readiness against an unmigrated DB. The initial migration applied to an empty database and a repeat found no pending migrations. |
| Runtime smoke | All five web/API/worker HTTP health checks passed against isolated PostgreSQL 17.12 and authenticated Redis 8.12.0. A real BullMQ job completed. The packaged API returned a generic 503 against an unmigrated DB. |
| Compose | The full profile built and passed in an isolated Linux VM on the final audited lockfile. Verified a clean migration and idempotent replay, the patched dependency in the migration image, all five health endpoints, and a real BullMQ job. The CI database integration command passed against the Compose database. The documented `pnpm dev` path also passed HTTP and queue smoke with only the dependency containers running. |
| Production dependency audit | `pnpm audit --prod --audit-level high` passed after a scoped `@prisma/config` override to Effect 3.22.1 for [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw). The CI workflow runs the same check. |
| Hosted CI | The GitHub Actions workflow is configured. A remote was unavailable during the Phase 2 verification. The current workflow and results are tracked in the Phase 4 record. |
| Independent assurance | The assurance subagent reviewed database, configuration, health checks and package boundaries. Its findings were addressed with tests for JSON count type, production TLS defaults, schema-aware readiness and a restricted runtime role. |

Database records and role constraints implemented in Phase 2 are limited to the catalog, platform recording identity/assignments, chart definitions, tracking calendar and methodology versioning. Snapshot, revision and publication tables and executable ranking behavior belong to Phase 3. The health worker uses Redis only. Provider adapters, account authentication and storage integrations belong to their authorized phases.

### Phase 2 contributors

- `infrastructure` implemented the Prisma schema, migration, client and database tests, and provisioned the isolated PostgreSQL verifier.
- `backend` implemented the NestJS/Fastify application and HTTP injection tests.
- `frontend` implemented the Next.js application, shared UI and browser tests.
- `streaming` implemented the Redis/BullMQ worker and worker tests.
- `assurance` independently reviewed foundation boundaries and integration, configuration and database readiness risks.
- The controller implemented the workspace, configuration, operations and CI, revised the methodology, integrated the contributions and ran the exit checks.

No external streaming credentials, live provider integrations or real listening data were used during Phase 2.

## Phase 3 implementation and verification

The chart engine now computes independent platform deltas, daily canonical and release totals, approved tie-breaking, candidate coverage, ranking and career statistics. PostgreSQL stores source permissions, immutable observations and selection decisions, effective release attribution, tracking periods, candidate metrics, immutable chart revisions, current authoritative pointers, audit and outbox records. The internal chart service implements deterministic generation, explicit approval, stale-head checks and atomic suffix correction. See [architecture](docs/ARCHITECTURE.md), [database](docs/DATABASE.md) and the [fictional demonstration](README.md#fictional-phase-3-demonstration).

| Gate | Evidence |
| --- | --- |
| Engine and application tests | 22 engine tests and 12 calendar/service tests cover first observations, single- and dual-platform streams, gaps, regressions, exact arithmetic, both chart caps, attribution, ranking history, DST and coverage. The PostgreSQL integration suite passed 10 cases plus its parent test, including races, stale selection and generation, rollback, atomic revision visibility, outbox, source authorization, historical attribution, cutoff and provisional guards. |
| Migration and integrity | PostgreSQL 17.12 accepted a clean migration and an upgrade from Phase 2. A repeat found no pending migrations and Prisma model diff was clean. Independent SQL and repository checks covered immutable evidence, exact counts, half-open windows and compare-and-set selection, including concurrent replay in a non-UTC PostgreSQL session. |
| Fictional demonstration | Both chart definitions produced five finalized dates after baseline. A missing date held finalization until reviewed evidence was added. The fictional Spotify correction switched five edition pointers per chart and preserved the original editions. January 2's Hot 100 leader changed from Amber Atlas to Birch Signal, and January 3's leader changed from Comet Circuit to Amber Atlas. |
| Phase 2 regression | Four original database integration tests passed on the upgraded schema, along with all 15 original Vitest cases and four Playwright cases. Linux Compose rebuilt all applications, applied both migrations and passed five end-to-end health checks and real BullMQ delivery. |
| Workspace checks | Frozen pnpm install, formatting, ESLint, strict TypeScript, Prisma validation, 49 Vitest cases, all production builds and the high-severity production dependency audit passed. |
| Hosted CI | CI now provisions a separate fixture database for the Phase 3 PostgreSQL suite. The same step passed locally against the Linux Compose PostgreSQL instance. A remote was unavailable during the Phase 3 verification. See the current workflow status in the Phase 4 record. |

### Phase 3 contributors

- `infrastructure` drafted the database foundation. `phase3_database` completed and independently tested the migration, source authorization, immutable observations and compare-and-set selection.
- `streaming` implemented the chart engine. `phase3_engine_review` independently reviewed the engine, fixed release coverage typing and added 22 calculation goldens.
- `backend` implemented the chart service and transaction ports, including candidate hashing, approval and correction, and seven focused unit tests.
- `phase3_qa` independently reviewed the calculation, data and publication boundaries, identified the future-cutoff and non-UTC timestamp issues, and authored the real PostgreSQL verification suite. The controller completed and reran it after integration.
- The controller established contracts, integrated the database adapter and calendar, implemented the demo and test runner, added source-scope and historical-attribution checks, and verified the workspace.

### Limitations and Phase 4 recommendations

- Phase 3 coordinates daily publication and corrections per chart. Shared evidence can require separately approved replays for the Hot 100 and Ender 200. A correction begins at an existing authoritative edition, and inserting a skipped date before later published dates requires a future explicit backfill workflow.
- Timeline reads are batched while generation is serialized under a database advisory lock. Full suffix correction favors integrity for the launch catalog. Measure history growth and bound long replays or checkpoint them before expanding collection.
- Phase 4 should bind internal actor and approval data to verified identity, apply explicit capabilities on the API, and add catalog-write fencing and least-privilege write credentials before exposing commands. Keep public provisional publication separately gated. Scoped source permissions, withdrawals, delivery caching and outbox dispatch require their corresponding later workflows before public rollout.
- Provider activation, publication rights and operational thresholds remain separately governed. All evidence here uses local synthetic data.


## Phase 4 implementation and verification

The Next.js same-origin proxy forwards the public and protected APIs to NestJS/Fastify. Better Auth 1.7.28 uses the Prisma PostgreSQL adapter. Explicit role and ownership checks use the current PostgreSQL session and are repeated inside fenced writes. The existing chart service implements generation, publication, and atomic correction. Public read models use exact decimal strings, approved catalogue status and live ETags. [API and permission matrix](docs/API.md) · [Database](docs/DATABASE.md) · [Security review](docs/SECURITY.md).

| Gate | Verification on 26 November 2026 |
| --- | --- |
| Identity and chart HTTP integration | Nine Phase 4 cases passed with separate migration and runtime logins, including the standalone Next.js proxy against two API instances. The tests cover verification, login, recovery, logout, revocation, origin enforcement, session cookies, RBAC, throttling, bounded requests, public cache revalidation and private response handling. The chart scenario verifies both rankings, stale and incomplete publication guards, exact counts, and atomic correction. |
| Independent assurance | Authentication and authorization, API transport, and chart integration were reviewed independently. The PostgreSQL auth suite passed with both migration-owner and restricted runtime logins. The API checks the password and account state again under the PostgreSQL write lock before issuing a session. Reset holds the same lock while consuming the token, changing the password and revoking sessions. The generated OpenAPI contract is checked for auth and chart bodies, role-protected operations, counts and pagination. |
| Existing regressions | 56 Vitest cases including PostgreSQL-backed auth, four Phase 2 database cases, 11 Phase 3 chart-service results including the parent test, and four desktop/mobile Playwright cases passed. Native web/API/worker smoke passed all five health checks and a real authenticated BullMQ job against PostgreSQL 17.12 and Redis 8.12.0. |
| Migration | PostgreSQL 17.12 accepted a clean install and an upgrade from Phase 3. Existing catalogue rows and their release-track link survived the upgrade, and catalogue records stayed private. Prisma migration replay and status reported no pending migrations and the schema diff was empty. |
| Source checks | Frozen installation, Prettier, ESLint, strict TypeScript, Prisma validation, all production builds and the high-severity production dependency audit passed on pinned Node 24.22.3 and pnpm 10.34.9. |
| Hosted CI | The workflow runs on the current GitHub repository and includes the Phase 4 API and standalone proxy tests through `pnpm api:check`. See [GitHub Actions](https://github.com/Walk3r11/EnderChartsRebrand/actions/workflows/ci.yml) for the hosted result. |

### Contributors

- `phase4_identity` developed the Better Auth adapter, permission mapping and credential provisioning. `phase4_database` created the Prisma models, migration and runtime grants.
- `phase4_charts` drafted the chart controllers and read models. `phase4_chart_finish` completed chart-service authorization callbacks, public visibility and conditional caching, then verified the fictional chart scenario and DTO cases.
- `phase4_proxy` implemented the Next proxy and independently exercised header forwarding, cookies, request limits, redirect restrictions and log redaction.
- `phase4_assurance` independently reviewed authentication, authorization and public data exposure, patched recovery handling and retry headers, and ran the PostgreSQL-backed auth assurance suite.
- The controller integrated account and catalogue routing, session and role administration, bootstrap and privacy request intake, OpenAPI, runtime configuration, reproducible verification, Compose and the phase gates. The follow-up verification assigned independent identity, proxy and chart paths, then integrated and reran the shared tests.

### Limits and Phase 5 handoff

- Keep staff MFA or passkey step-up, enabled mail and browser recovery, verified ingress client identity, and per-account rate limiting as live access gates. The standalone loopback proxy verifies two API replicas. Managed HTTPS ingress, trusted per-client attribution and replica behavior under representative load still require staging verification.
- Privacy requests enter an auditable intake path. Actual data export, deletion, retention, operator review and restoration safeguards need implementation before public registration. Public chart data requires separately authorized sources, including any future provider connection.
- Measure history, archive, search and shared database lock contention during concurrent corrections, sign-in and reset under representative load. A public edge cache, streaming/provider activation and operational SLOs retain their separate gates.
- Public chart history follows authoritative revisions. Before public release, confirm how withdrawal of a constituent track or album should affect published Ender 200 family totals and historical rank comparisons. Public correction notices use a standard explanation while operator evidence remains private.
- For Phase 5, connect the management UI to these permissions and conflict contracts. Preserve explicit approval and status handling for import review, candidate preview, publication and correction. The owner authorized Phase 5 after verifying commit `03b6f3f` and [the Phase 4 hosted run](https://github.com/Walk3r11/EnderChartsRebrand/actions/runs/45809873920). [Local demonstration](README.md#fictional-phase-4-api-demonstration).

## Phase 5 administration and manual intake

The protected `/admin` area uses the Phase 4 session and permission matrix. Operators can manage artists, songs, recordings, releases and release families, register a release with its tracklist atomically, enter exact cumulative observations, dry-run and confirm bounded CSV batches, review coverage and publish chart revisions. Publication and correction use the existing chart engine and require their explicit grants. The correction endpoint binds approval to the reviewed edition IDs and heads. [Operator runbook](README.md#administration-and-native-macos-preview) · [API contract](docs/API.md#phase-5-administration)

| Role | Contribution |
| --- | --- |
| Frontend | Protected routes, login, responsive navigation, overview, catalogue forms, user permissions and invitation acceptance. |
| Backend | Catalogue search and validation, metadata, atomic release registration and catalogue integration tests. |
| Streaming | UTC intake preview, the shared observation write transaction, CSV parser and staged import ledger, and retry and precision tests. |
| Infrastructure | PostgreSQL validation and migration and permissions review. |
| Assurance | Browser workflow and independent review of sensitive writes, session boundaries and accessibility. |
| Controller | Chart workbench, reviewed corrections, invitation issuance and claim, fixture runtime, integration and verification. |

The fictional seed creates 20 artists, 150 songs, 30 releases and 200 recordings. It stores 15 consecutive days of counts, publishes 14 dates per chart, and includes an incomplete day with quarantined evidence. The browser tests use their own disposable fixture database and run through the production Next.js bridge.

### Verification record

Local verification on 27 November 2026 passed 59 Vitest cases, 17 API integrations, four Phase 2 database tests, 11 Phase 3 results including the parent test, and four desktop and mobile foundation browser cases. Frozen installation, formatting, ESLint, strict TypeScript, Prisma validation, the production dependency audit, all application builds, and native HTTP and BullMQ smoke passed. The local Next.js production build used webpack after the local Turbopack build stalled.

All three administration browser cases passed against the production standalone bridge. The full workflow created the catalogue, committed exact observations, published both charts, and approved their reviewed corrections. Assurance fixed a catalogue editor bug where a mutation response changed the selected record ID. The independent review found no confirmed critical or high-severity security findings.

The clean and upgraded PostgreSQL schemas match Prisma. The Phase 4-to-5 upgrade preserved the authoritative edition, rank rows, selected observations, exact BIGINT counts and catalogue visibility. The [hosted checks](https://github.com/Walk3r11/EnderChartsRebrand/actions/workflows/ci.yml) run the full Linux Compose profile and the standalone administration browser workflow.

### Phase 5 limits and next gate

The CSV workflow accepts observation files. Catalogue registration uses validated forms and the atomic multi-track release workflow. Collection-job metrics become available with the Phase 7 collection system. Operator invitation delivery is limited to the protected local `.test` mailbox. Live rollout requires staff MFA, a production mail and recovery workflow, trusted HTTPS ingress and per-account throttling. Artwork uses the bundled fictional placeholder, with uploads and object storage scheduled for Phase 8. Representative release and lock-contention measurements remain launch gates. The owner authorized Phase 6 and approved its editorial direction.

The administration redesign in `25cd300` introduced an overview, the Catalogue, Streaming data, Charts & review and Access sections, and contextual workflow navigation. All three administration browser workflows passed again against the Phase 6 production build.

## Phase 6 public website and history

The public publication has a separate editorial layout with current chart leaders, complete ranked editions, a date archive, search, song, album/EP, release-family and artist pages, and the approved methodology. Ranking statistics and histories come from authoritative PostgreSQL publications. The public history API returns streaming and rank pages from one snapshot and supports both independent cursors and ETags. Public views use exact count tables, bounded Recharts projections, explicit gaps and labelled artwork placeholders. The chart methodology, database schema and protected admin write workflows remain as approved.

| Contribution | Work |
| --- | --- |
| Frontend | Editorial layout, navigation, homepage, current and dated rankings, archive and responsive states. |
| Backend | Published head and rank projections, edition adjacency and credits, public artist appearances, release performance, grouped history, OpenAPI and integration tests. |
| Streaming and history | Public detail and catalogue search, exact source and cumulative gain tables, bounded plots, gap handling, artist summaries and browser-to-API reconciliation. |
| Assurance | Independently reviewed public visibility, private evidence and authorization, ETags and correction consistency. Independently ran desktop and mobile keyboard and precision checks. |
| Controller | Guest server transport, public metadata and associations, methodology page, fixture isolation, contract integration, regression tests and native verification. No Phase 6 migration was needed. |

### Verification on 28 November 2026

| Gate | Verified result |
| --- | --- |
| Workspace | Frozen installation, Prettier, ESLint, strict TypeScript, Prisma validation, all production builds and production dependency audit passed. The native Next.js production build used webpack. |
| Tests | 59 Vitest and three history model tests, 18 API integrations, four database and 11 chart-service PostgreSQL results passed. The chart-service count includes its parent test. |
| Browsers | Eight dedicated public desktop and mobile cases, four foundation desktop and mobile cases, and three administration Chromium cases passed. |
| Independent assurance | Guest attempts could not reach draft charts, restricted admin operations or observation evidence. Search excluded private records. Exact counts and history controls passed keyboard checks. A real correction committed between two history reads proved that both projections use the same snapshot. The next guest read received the corrected edition with a new ETag. |
| Native preview | Web, API and worker passed all five health endpoints and a real BullMQ smoke job. The isolated fictional fixture has 12 published dates per chart, gaps on January 7–8, a reviewed correction on January 15 and exact counts above the JavaScript safe integer limit. The administration preview remains available at port 3050. |

[Public preview runbook](README.md#public-publication-and-native-macos-preview) · [Public contracts](docs/API.md#public-reads) · [Acceptance instructions](docs/TESTING.md#phase-6-publication-and-history-acceptance)

### Phase 6 limits and approval gate

Phase 6 uses fictional data and placeholder artwork. Verified gains are visible. Lifetime snapshot presentation requires confirmed display rights. Managed ingress, production access and recovery, load and restore drills, durable post-publication invalidation and licensed data remain launch dependencies. Phase 7 requires separate owner authorization.

## Phase 7 streaming automation and jobs

The native preview has a protected collection dashboard, versioned UTC schedules, frozen recording rosters and durable PostgreSQL jobs. Real BullMQ workers execute the synthetic provider with a shared quota, bounded retries and recoverable leases. Accepted candidates go through the manual and CSV observation planner and immutable writers. The worker prepares private chart candidates for both definitions. The existing explicit publication and correction gates remain in force.

| Role | Contribution |
| --- | --- |
| Streaming | Provider contract, exact decimal count normalization, deterministic adapter and 14-day pilot, shared intake and retry policies. |
| Infrastructure | Additive Prisma migration, worker credentials and grants, clean and upgrade verification, constraint and revocation race tests. |
| Backend | Protected schedule/provider and job controls, audit, source revocation, projections and OpenAPI. |
| Frontend | Collection cycles and coverage, provider readiness, job filters, attempt and failure detail, authorized actions, desktop and mobile verification. |
| Assurance | Independent timing, authorization, privilege and delivery review. Rechecked the restricted worker rights. |
| Controller | Worker orchestration, outbox and reconciliation, process credentials and timezone pin, real queue fixture, preview, integration and regression verification. |

### Verification on 29 November 2026

| Gate | Verified result |
| --- | --- |
| Workspace | Frozen install, formatting, ESLint, strict TypeScript, Prisma validation, production builds and production dependency audit passed. The native Next.js build used webpack. |
| Tests | 76 Vitest cases and 3 web model tests passed. The API passed 22 integrations, including 4 dedicated collection checks. The existing database and chart-service suites passed 4 and 11 results respectively. The dedicated Phase 7 PostgreSQL suite passed 4 checks. |
| Migration | Seven migrations applied on a clean database and an upgrade from Phase 6. The upgrade retained a Phase 6 catalogue row. Prisma schema diffs were empty. Processor and API login privileges were verified separately. |
| Real queue | Five reported results including the parent passed on native PostgreSQL and authenticated Redis. Two workers shared a quota. The suite checked duplicate and lost delivery, retry and poison recovery, interrupted leases, source revocation, in-flight pause, stale and hidden values, exact counts, candidate preparation, an explicit correction, and revalidation receipts. The verifier stopped a real fixture worker process after lease commit and before persistence. It also induced a failed queue acknowledgement after persistence and confirmed that redelivery did not duplicate evidence. |
| Browsers | 4 collection, 8 public, 4 foundation and 3 existing administration cases passed, including mobile and keyboard navigation. |
| Linux Compose | The isolated Linux app profile built, applied all seven migrations, passed all five service health checks and processed a real BullMQ smoke job. Its default worker profile ran the health queue. The full collection scenario ran on native PostgreSQL and Redis. |
| Native runtime | All 5 health endpoints and a real BullMQ smoke job passed. The Phase 5 and 6 previews keep separate databases, listeners and matching builds. The retained manual intake and corrected public chart both passed a direct check. |

Independent assurance identified an in-flight pause gap, exhausted dispatch that could strand a job, and Vitest discovering the Node integration suite. The fixes add a locked persistence recheck, an inspectable and retryable failure, and a dedicated test entry point. A real restricted-role intake test also found a timestamp decoding difference on a database with a non-UTC default. PostgreSQL sessions now pin UTC.

### Pilot, operating limits and approval

`pnpm collection:pilot` simulated 14 UTC days for 10 fictional tracks and 13 recordings. The model produced 182 expected counters, 209 attempts, 166 local quota deferrals, 14 simulated 429s, 28 retry recoveries, 95 successful observations, 86 comparable adjacent counter pairs and 2 regressions for review. The virtual six-per-minute quota produced a p95 first-request lag of 120,291 ms. External request count was zero. Provider latency, publication readiness, operating cost and real quota capacity require a separate approved pilot.

Spotify and SoundCloud remain disabled. Publication outbox receipts measure dispatch delay. Public content continues to revalidate at origin, with managed edge invalidation and propagation measurement deferred until an edge cache is approved. Production provisioning and rollout remain separate approval decisions. Phase 8 requires separate owner authorization. Begin its design review with operator asset ownership, quarantine and approved display permissions. Keep asset processing separate from collection and chart publications, and exercise restore and withdrawal before enabling public assets.

[Native collection preview](README.md#collection-and-jobs-preview) · [Provider capability and rights](docs/STREAMING_PROVIDERS.md#phase-7-implementation-status) · [Verification instructions](docs/TESTING.md#phase-7-collection-acceptance)

## Phase 7.1 legacy collector migration

Operators enroll an artist by registering Spotify and SoundCloud profile URLs once. PostgreSQL leases, periodic discovery and platform ID and ISRC matching materialize eligible catalogue data through the existing collection worker. Conflicting identities are held for operator review. Newly discovered recordings enter an eligible UTC boundary, establish a baseline and contribute only from comparable adjacent observations. The worker prepares private candidates for both existing chart definitions.

The migration uses the original `0fd53905c7815472aef5fba291233497c297734e` as a reference for discovery, pagination, track hydration and legacy response shapes. The new collector requires explicit recording identity, count availability, provenance and effective timing. The written catalogue and count fixtures are isolated to a restricted fixture database. Standard Spotify catalogue reads, SoundCloud discovery and exact counter reads, the artist.tools parser and the permitted public-source interface each have fixture verification or an injected transport contract.

The dedicated replay enrolls both Nova Static profiles and discovers seven canonical tracks, fourteen platform mappings and four release families after a later album appears. The scheduler and real BullMQ queue produce fourteen final-day observations and private candidates with seven Hot 100 tracks and three Ender 200 releases. The edition workbench retains the existing publication decision. Independent review covered enrollment authorization, source and publication privileges, fixture isolation, parser identity and exact counts, lease recovery and chart boundaries.

Formatting, lint, TypeScript, Prisma validation and native builds passed. Verification covered the workspace suite, the database-backed auth check, 23 API integrations, 8 database checks, 11 chart-service checks, 5 queue checks and 21 browser cases. The local production web build used webpack.

Live catalogue discovery and collection remain blocked on an authorized source. Spotify's documented Web API has catalogue metadata and no exact recording counter. SoundCloud requires approved credentials, verified counter timing and rights to store data and publish derived rankings. artist.tools needs explicit automated access and usage rights and a verified stable feed. Every live source must pass a low-stream coverage pilot before activation. The owner authorized Phase 8 after the Linux Compose and hosted CI gate.

[Dedicated preview](README.md#phase-71-artist-enrollment-preview) · [Verification](docs/TESTING.md#phase-71-legacy-collector-migration) · [Source requirements](docs/STREAMING_PROVIDERS.md#phase-71-adapter-migration)


## Phase 8 artwork and media management

Phase 7.1 commit `905132e` passed ARM64 Linux Compose locally and the hosted AMD64 main workflow. [Hosted run](https://github.com/Walk3r11/EnderChartsRebrand/actions/runs/46297259872)

Phase 8 uses local persistent storage on the same Linux host as PostgreSQL, Redis, Next.js, NestJS and BullMQ. Operators can crop and stage images, preview variants privately, approve display rights and retire obsolete assets. Public artwork resolves through revision-specific first-party routes. Discovery records scoped reference metadata without acquiring or publishing external artwork by default.

The workspace suite, database-backed authentication, 23 prior API cases, artwork lifecycle integration, 23 browser checks and the Phase 7.1 collection replay passed. The Phase 7.1 database upgrade retained catalogue rows and the restricted worker grants. The preview rendered nine fictional assets and verified 54 WebP and AVIF variants. An ARM64 Compose run exercised approval and public delivery, PostgreSQL and Redis, the BullMQ smoke job, and an isolated restore that retained variant checksums and database ACLs. The self-hosted TLS overlay started PostgreSQL, Redis and the app services, and an authenticated worker smoke job passed. AMD64 Compose was verified under Rosetta with x64 application and service images, ten migrations, BullMQ, approved AVIF delivery and a separate restore with matching checksums and restricted ACLs. A changed archive was refused during the ARM64 checksum test.

[Preview instructions](README.md#phase-8-artwork-preview) · [Security](docs/SECURITY.md#artwork-and-private-storage) · [Database](docs/DATABASE.md#phase-8-artwork-records) · [Verification](docs/TESTING.md#phase-8-artwork-and-media)

The owner approved Phase 8. Commit `66dd3fa` was pushed to `main` as a fast-forward. The hosted AMD64 checks passed, including a clean Compose build and database and queue verification. [Phase 8 hosted checks](https://github.com/Walk3r11/EnderChartsRebrand/actions/runs/46414092504).

## Phase 9 security, load and production readiness

The owner authorized Phase 9 on 30 November 2026. The verification uses local, isolated fictional data on the existing single-host architecture. [Readiness record and handoff](docs/phase9/readiness.md) · [Independent assurance](docs/phase9/assurance.md) · [Benchmarks and query plans](docs/phase9/performance.md) · [Provider activation gates](docs/phase9/provider-readiness.md).

The owner approved Phase 9 and authorized Phase 10 release preparation. Production deployment and live provider activation require separate authorization. Public registration remains disabled.

## Phase 10 deployment preparation and release candidate

The staging workflow rehearses the single-host Compose topology with a private HTTPS entry point and separate data volumes. The candidate uses an optional local monitoring dashboard and architecture-specific versioned image bundles with compatibility and rollback checks. The provider pilot runner works entirely offline on fixture or already-authorized evidence. The existing public presentation, chart methodologies, observation and publication integrity, and invitation-only access remain in force.

[Workstreams and implementation](docs/phase10/implementation.md) · [Verification](docs/phase10/verification.md) · [Independent assurance](docs/phase10/assurance.md) · [Release and launch gates](docs/phase10/release-checklist.md).
