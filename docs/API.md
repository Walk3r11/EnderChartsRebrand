# EnderCharts HTTP API

The Next.js application forwards same-origin requests under `/api/auth/` and `/api/v1/` to NestJS/Fastify. All browser commands that can change state require an exact `Origin` matching `AUTH_PUBLIC_ORIGIN`. GET responses from public routes contain only published catalogue or chart data. The application role uses a separate PostgreSQL login from the migration role.

## Public reads

| GET path | Result |
| --- | --- |
| `/api/v1/charts/:chart/latest` and `/api/v1/charts/:chart/:date` | Authoritative edition ID and revision, local chart date, previous and next published dates, publication time, status, coverage and ranked entries with published credits. Rank statistics and stream metrics use a public allowlist. |
| `/api/v1/charts/:chart/archive` | Published dates and their authoritative revision, newest first. |
| `/api/v1/tracks/:id` | Track ID, title, slug, approved artist credits and active public recording links. The API removes URL query strings and fragments and excludes SoundCloud private share paths. |
| `/api/v1/tracks/:id/streaming-history` | Calculated track history from authoritative chart editions. |
| `/api/v1/tracks/:id/chart-performance` | The track's published Hot 100 appearances and rank statistics. |
| `/api/v1/tracks/:id/releases` | Paginated published release associations for a published song. |
| `/api/v1/artists/:id`, `/api/v1/artists/:id/tracks` and `/api/v1/artists/:id/discography` | Public artist profile, credited published songs and credited published releases. |
| `/api/v1/artists/:id/chart-appearances` | Credited song or release ranks grouped by published chart date. |
| `/api/v1/releases/:id` | Album, EP or single metadata, credited public artists and public track listing. |
| `/api/v1/releases/:id/streaming-history` and `/api/v1/releases/:id/chart-performance` | Calculated stream history and Ender 200 ranks for the album or EP's canonical family. |
| `/api/v1/tracks/:id/history` and `/api/v1/releases/:id/history` | Streaming and rank history pages from the same committed publication state. |
| `/api/v1/release-families/:id` | Family metadata and paginated public releases. |
| `/api/v1/search?q=...` | Bounded artist, track and release results as separate groups. |

Chart keys are `ender-hot-100` and `ender-200`. Dates use `YYYY-MM-DD`. Subject IDs are UUIDs. Chart editions accept `afterRank` (exclusive, 0–200) and `limit` (1–100, default 30). Archives and published histories accept `before` (exclusive date) and `limit`. Use `nextBefore` for the next request. Catalogue pages use `offset` (0–9999), `limit` (1–50, default 20), and return `items` and nullable `nextOffset` for each result group or page.

Song and album/EP history pairs return `streams` and `ranks` using the corresponding single-history response schemas. Set separate exclusive cursors with `streamsBefore` and `ranksBefore`. The shared `limit` applies independently to both pages. Artist appearances require a chart key and use an exclusive `before` date, with a default of 10 and a maximum of 20 published dates. A missing or non-public subject returns 404. Artist profiles and recording and release links return approved public platform URLs with tracking query parameters and fragments removed.

All stream counts are JSON decimal strings or `null`. Zero is `"0"` and an unavailable value is `null`. Public editions show `finalized` or `corrected` through the current authoritative head. Edition, archive and history rows include the approved `methodologyVersion` and a nullable `correctionReason`. The correction reason is a standard notice that the edition was recalculated after its inputs changed. Operator audit notes stay private. Drafts, provisional candidates, pending observations, source evidence, administrative remarks, user data and audit events are private. If an edition contains a withdrawn or unapproved ranked subject, the public API withdraws the entire edition to preserve its rank context and confidentiality. Old records remain in the immutable ledger.

Chart and history responses return `ETag` and `Cache-Control: public, max-age=0, must-revalidate`. Clients can send `If-None-Match` and receive 304 for the same published representation. Reads resolve the current authoritative head before generating the validator, so publication, correction or public catalogue changes are reflected on the next conditional request. Other responses default to `private, no-store`. Redis serves the BullMQ worker. Published HTTP responses use PostgreSQL and ETags, with no Redis response-cache dependency or invalidation lag. Date scans, eligibility joins, conditional request costs and long correction replays still need production-shaped measurement.

## Authentication and account access

| Method and path | Purpose |
| --- | --- |
| `POST /api/auth/sign-in/email` | Authenticate a verified account using email and password. Returns a minimal user object and the session cookie. |
| `GET /api/auth/get-session` | Return the current user or `null`. |
| `POST /api/auth/sign-out` | End the current session and clear its cookie. |
| `POST /api/auth/send-verification-email` | Request email verification using an address. |
| `GET /api/auth/verify-email` | Exchange the verification link via the configured origin. |
| `POST /api/auth/request-password-reset` and `POST /api/auth/reset-password` | Return a generic acknowledgement, then exchange `token` and `newPassword` in the reset request’s JSON body. |
| `POST /api/auth/revoke-sessions` and `POST /api/auth/revoke-other-sessions` | Revoke the signed-in account's sessions. |
| `GET /api/v1/me` | Return the signed-in account's own ID, name, email and effective capabilities. |
| `POST /api/v1/me/sessions/revoke` | Revoke all sessions for the current account. |
| `POST /api/v1/me/data-requests` | Record a reviewable request with `{ "type": "export" }` or `{ "type": "deletion" }`. |

The session cookie is host-only, HttpOnly, SameSite=Lax, and Secure in staging and production. Sessions expire after 24 hours. A 15-minute session age applies to publishing, chart and historical observation corrections, source permissions and privileged account changes. The API reads authorization state on every request and rechecks protected writes inside the same transaction as the change. Public registration is closed.

## Management endpoints and permission matrix

Permissions are cumulative for staff roles. An Artist assignment is independent and requires ownership of the requested artist resource. A guest can read only the public endpoints.

| Capability | Effective permission | Who may use it |
| --- | --- | --- |
| Self-service account and privacy request | `account.self` | Verified, active session |
| Update artist display name or biography | `artists.edit.owned` | Artist with an active ownership assignment |
| Inspect catalogue, observations, collection and anomalies | `catalog.read`, `observations.read`, `collection.read`, `anomalies.read` | Moderator, Administrator, Super administrator |
| Manage catalogue and mappings | `catalog.write` | Administrator, Super administrator |
| Append and select approved evidence | `observations.write` | Administrator, Super administrator |
| Replace an existing selection | `observations.correct` | Administrator, Super administrator with a recent session |
| Register periods, generate and review chart candidates | `charts.generate`, `charts.preview` | Administrator, Super administrator |
| Publish or correct the authoritative edition | `charts.publish`, `charts.correct` | Administrator or Super administrator with the corresponding explicit grant and a recent session |
| Inspect or disable accounts, assign roles and ownership, approve scoped sources | `users.read`, `users.manage`, `roles.manage`, `sources.manage` | Super administrator. A recent session applies to writes. |

| Route under `/api/v1` | Methods and contract |
| --- | --- |
| `/artist/artists/:id` | PATCH display name or biography for an owned artist. |
| `/admin/catalog` | GET bounded groups of catalogue records, including visibility state. |
| `/admin/catalog/{artists,tracks,releases,release-families}` | POST create. PATCH `/:id` edits allowlisted fields or changes visibility. |
| `/admin/catalog/{track-recordings,release-attributions}` | POST create an effective-dated association. PATCH `/:id` sets its ending date. |
| `/admin/observations` | GET bounded evidence rows or POST a manual observation with recording, boundary, source permission, observed timestamp, provenance and a decimal-string count. |
| `/admin/observations/:slotId/{decisions,selection}` | GET selection history or POST a compare-and-set decision with the expected prior decision and reason. |
| `/admin/observations/{authorizations,collection}` | POST a scoped manually approved source version or GET bounded collection status. |
| `/admin/charts/:chart/{periods,generate,preview/:id,anomalies}` | POST a tracking period or generate a draft. GET an internal preview or anomaly page. |
| `/admin/charts/:chart/publish` | POST date, candidate edition ID, request key, reason and optional expected current edition. |
| `/admin/charts/:chart/correct` | POST start date, expected current edition, reviewed preview digest, request key and reason to replay the affected suffix. |
| `/admin/users` and `/admin/users/:id` | GET bounded protected metadata and PATCH the disabled state. Disablement revokes all sessions. |
| `/admin/users/:id/roles` and `/admin/users/:id/artist-ownership/:artistId` | PUT finite roles and explicit grants or set ownership. Changes are audited. Role changes revoke the target's sessions. |

Publication uses the Phase 3 cutoff, coverage, evidence and stale-head checks. The body accepts no provisional override or supplied actor. Callers retry an identical request with the same request key and expected head. Sensitive changes are append-only in the audit or chart ledgers. PostgreSQL serializes permission, source, catalogue and chart writes with the same advisory lock so a revoked privilege cannot authorize a later commit.

The REST API returns `{ "statusCode": 400, "message": "Invalid request" }` for validation failures. Other statuses include 401 for missing authentication, 403 for insufficient permission or origin, 404 for unknown or private resources, 409 for conflicts or stale input, 413 for payloads beyond 64 KiB, 422 for unpublishable editions and 429 for rate limits. Auth uses a small `{ "error": { "code": "...", "message": "..." } }` envelope and never includes credential material. The generated OpenAPI document is available at `/api/v1/openapi.json` in local and test environments. It describes JSON mutation bodies, bounded pagination, the session-cookie scheme, and authentication and public-chart representations. The operation tags identify public, account and administration routes. Other response fields are documented in the route tables. That route is disabled in staging and production. [Security and remaining launch gates](SECURITY.md).

## Phase 5 administration

- `GET /api/v1/admin/overview` returns bounded operational counts, verified-history totals, coverage, recent chart publications and safe audit summaries.
- `GET /api/v1/admin/catalog/{artists,tracks,releases,release-families}` and resource detail routes give staff private catalogue reads. List filters are bounded. `POST /api/v1/admin/catalog/releases/register` registers the family, release, credits, existing and new tracks, track positions and requested effective attribution in one transaction.
- `GET /api/v1/admin/intake/options` provides eligible recording and date choices. `POST /intake/preview` explains baseline, verified gain, gap, duplicate, conflict or quarantine; `POST /intake/confirm` requires the same evidence, preview key and a reason. These paths are under `/api/v1/admin`.
- `/api/v1/admin/intake/imports` provides a static CSV template, an operator's own staged reports, and explicit dry-run and commit actions. CSV input is capped at 48 KiB and 250 rows. The transaction revalidates the reviewed input and current selections. Identical rows are skipped, and an invalid or stale batch leaves observations unchanged.
- Under `/api/v1/admin/charts/:chart`, `GET /workbench` provides dates, approved methodology and revision history. `POST /correction-preview` constructs private immutable candidates and a preview digest. `POST /correct` and `POST /reviewed-correction` require that digest and the expected current edition. The shared transaction checks the full affected suffix before moving publication pointers.
- `/api/v1/admin/users/invitations` lists and issues local operator invitations. The acceptance route consumes a single-use token from a JSON request. The local mailbox contains the invitation link, with its token in the fragment. Invited staff receive the chosen staff role. Publication and correction grants are managed separately.

## Phase 7 collection and jobs

All paths below begin with `/api/v1/admin/collection`. Responses are private and use `no-store`. The server checks permissions on every request and verifies sessions and grants again in mutations. Changes require same-origin requests. Job, provider, schedule and authorization controls also require an explicit `confirmed: true`.

| Endpoint | Behavior |
| --- | --- |
| `GET /` | Current and upcoming cycles, versioned schedules, queue and dispatch metrics, provider status and coverage. |
| `GET /jobs` | Bounded list filtered by status, provider, chart date and kind. Offset range 0–9999, limit 1–50. |
| `GET /jobs/:id` | Job scope, available actions, attempts and redacted dispatch details. |
| `POST /request` | Bring forward eligible materialized fixture jobs for an active chart date or a selected recording. |
| `POST /jobs/retry` | Retry one to twenty eligible failures atomically. Preserves job identity, recorded attempts and provider backoff. |
| `POST /jobs/:id/cancel` | Cancel an unclaimed scheduled, queued or retrying job. |
| `POST /providers/:key/pause` and `/resume` | Control fictional collection in a fixture. Live providers cannot be activated through the API. |
| `POST /schedules` and `POST /schedules/:id/pause` and `/resume` | Configure the current approved calendar version in a fixture and supersede prior schedules without changing tracked dates. |
| `GET /authorizations` and `POST /authorizations/:id/revoke` | Inspect scoped authorization dates and record revocation of a source permission. Evidence references stay private. |

Staff reads use `collection.read`. Administrator job actions use `collection.manage`. Provider, schedule and authorization controls require recent `sources.manage`. Reports return exact UTC instants, the chart date, safe status codes and permitted scope identifiers. Raw provider content and credentials stay outside the API. A wake or retry without eligible work returns 409. All privileged actions write a transactional audit event.

### Phase 7.1 artist enrollment

`GET /enrollments` returns at most 50 redacted enrollment records using `collection.read`. Each item includes the canonical artist URL, platform, current discovery status, last successful discovery time and next scheduled attempt when applicable.

`POST /enrollments` creates an enrollment from a JSON object with one `url` string. It requires `collection.manage` and an exact Origin. The transaction accepts Spotify artist profile and direct SoundCloud profile links, canonicalizes them and audits new enrollments. A repeated platform identity returns the existing record. An eligible fictional profile in the dedicated fixture is scheduled for discovery. Outside the dedicated fixture, profiles are stored as `blocked` with the `live_source_disabled` issue code pending source approval. Non-fixture URLs entered in the preview receive `fixture_artist_required`.


## Phase 8 artwork

Staff catalogue readers can list a target’s staged, active and retained artwork history through `GET /api/v1/admin/artwork` and retrieve private derivatives through `/api/v1/admin/artwork/:id/preview/:width/:format`. List input is `kind`, `id` and `slot`. Kinds are `artist`, `track`, `release` and `release-family`. Artists use `photo` and `banner`. Other targets use `cover`.

Catalogue writers can `POST /api/v1/admin/artwork/uploads` with the same target query, optional normalized `x`, `y`, `w`, `h`, and a raw `application/octet-stream` body within the configured size. `POST /api/v1/admin/artwork/:id/approve` requires `{ "rightsRef": "…", "confirmed": true }`. `DELETE /api/v1/admin/artwork/:id` requires `{ "confirmed": true }` and retires the revision. These routes enforce the exact origin and one-time rights approval through the existing restricted application role.

`GET /api/v1/artwork/:id/:width/:format` serves an approved revision only while its catalogue target is visible. Recognized variant routes use `320`, `640`, or `1280` and `webp` or `avif`. The asset URL requires revalidation and a retired revision returns `404`. Public catalogue and chart projections include a media ID and pixel width when artwork is available. The file service supplies the physical width for smaller sources without enlargement.
