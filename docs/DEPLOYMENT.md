# Deployment and operations

EnderCharts runs as a single Docker Compose deployment on one Linux host. PostgreSQL and Redis are self-hosted with separate persistent volumes. A third volume holds artwork. The runtime requires no managed database, queue, bucket, CDN, analytics plan, or image service. Select a supported AMD64 or ARM64 host. The owner’s recurring subscription budget is €0 beyond domain renewal.

| Service | Boundary |
| --- | --- |
| Web | Next.js serves public pages and the first-party API proxy. Bind port 3000 to the host loopback address and pass public requests through a same-host HTTPS reverse proxy. |
| API | NestJS and Fastify validate requests, authorize operators, process Sharp variants and serve approved media. Mount the private artwork volume only here. |
| Worker | BullMQ processes eligible jobs against authenticated Redis. Give collection a separate database role when configured. |
| PostgreSQL | Self-hosted PostgreSQL 17. The migration and API logins have separate scopes. |
| Redis | Self-hosted Redis with AOF persistence, authentication and `noeviction`. The durable PostgreSQL job records support queue reconstruction. |

## Local and CI configuration

`pnpm setup:local` creates disposable credentials. Use `docker compose --profile app up --build --wait` to run the full application. Omit the profile to start the data services only. The default ports bind to loopback. Use a separate project and volumes for staging and regression tests.

The API image runs as `node` and initializes the named artwork volume with private permissions. Set `ARTWORK_MAX_UPLOAD_BYTES` from 131072 through 12582912 (default 6291456), `ARTWORK_MAX_PIXELS` from 1000000 through 40000000 (default 16000000), and `ARTWORK_MAX_STORAGE_BYTES` from 16777216 through 137438953472 (default 1073741824). The web proxy and API receive the same upload byte limit. Monitor actual free disk alongside the registered variant quota. Keep the artwork directory and backups outside public static roots and container build contexts.

## Self-hosted production configuration

Prepare independent secrets and specify the exact `AUTH_PUBLIC_ORIGIN=https://your-domain.example` and an explicit `QUEUE_PREFIX` in the private environment file. Generate the internal PostgreSQL and Redis certificates into a new directory with `sh scripts/setup-self-hosted-tls.sh .tls`. Put the CA signing key offline after issuing the two service certificates, keep the service keys private, and schedule renewal. Use `ENDERCHARTS_TLS_DIR` if the certificates live outside `.tls`.

```sh
export COMPOSE_FILE=compose.yaml:compose.self-hosted.yaml
docker compose --profile app config --quiet
docker compose --profile app up --build --wait
```

The overlay removes host bindings for PostgreSQL, Redis, API and worker. It enables server-verified TLS, namespaced Redis worker and health ACLs, secure cookies, a loopback web listener and service restarts. Point a same-host HTTPS reverse proxy at the web listener and keep the configured origin intact. Use the documented ingress snippet and a separate proxy attribution secret. Apply an ingress body ceiling matching the artwork upload limit. The default `app` profile runs the BullMQ health processor. Phase 7 collection settings, source rights and rollout approvals still apply. [Ingress and service boundaries](phase9/recovery.md#ingress-and-local-service-isolation).

Before exposing the HTTPS listener, verify that two clients receive independent IP quota buckets and that HSTS appears on the first HTML response. Keeping managed attribution disabled is suitable for internal smoke and recovery. Public traffic through one unconfigured ingress shares its direct-peer bucket.

Build the Node, PostgreSQL and Redis images on the existing supported distribution branches with current Debian package patches. Capture tested image digests, use the same digests for a release and test them on both supported architectures. Periodically rebuild with refreshed security packages and reassess the evidence before deployment.

## Release and service recovery

Build from the frozen dependency lockfile. Verify health, migrations, database-backed authorization, real queue execution and an end-to-end upload before promoting an image. A failed migration blocks readiness. When upgrading a database with a custom API runtime login, invoke `grant_endercharts_api_runtime` as the migration owner for that login before starting the updated API. Preserve old application and database backups during upgrades. Restrict production credentials to the required service, confirm HTTPS and TLS in staging, and test restore with the same image digests. Use PostgreSQL outbox state to rebuild Redis after a queue outage.

Media URLs identify immutable variant revisions. The delivery endpoint verifies visibility on every request, including conditional cache requests. Use revalidation at the origin for artwork. Keep authentication, previews and unpublished catalogues out of shared caches. Replace or retire artwork through the operator workflow so stale URLs stop serving.

## Artwork backup and restoration

Run these commands from the Compose project directory. The backup command briefly stops the API and worker when they are running, then restarts them. It pairs a PostgreSQL custom-format archive with an archive containing the six files for every staged or active asset. The manifest checks both archives and verifies the file inventory. Restore skips raw quarantine and retired binary files. Audit history stays in PostgreSQL.

```sh
pnpm artwork:backup backup /private/backups/endercharts-2026-11-30
pnpm artwork:backup verify /private/backups/endercharts-2026-11-30
```

Restore into a new Compose project named `endercharts-restore-<label>` with fresh volumes and the restore overlay as the final Compose file. Configure independent secrets and start PostgreSQL and Redis only. Provision corresponding role names for custom source roles. Role passwords and external secrets stay outside the database dump.

```sh
export COMPOSE_PROJECT_NAME=endercharts-restore-drill
export COMPOSE_FILE=compose.yaml:compose.self-hosted.yaml:compose.restore.yaml
docker compose --profile app up --wait postgres redis
pnpm artwork:backup restore /private/backups/endercharts-2026-11-30
pnpm artwork:backup status
```

Verify restricted database grants, publication and access history, and variant hashes in isolation. Complete the signed reconciliation and release steps in the Phase 9 recovery runbook. Leave a failed or incomplete reconciliation under hold. Keep backups encrypted on storage independent of the server. Choose retention consistent with the permissions on the data. [Recovery runbook](phase9/recovery.md) · [PostgreSQL logical backups](https://www.postgresql.org/docs/17/backup-dump.html).

## Phase 7 operation and recovery

`WORKER_DATABASE_URL` enables the collection dispatcher and scheduler. Omit it for the health queue profile. The collection worker uses its own connection and pool settings, including `WORKER_DATABASE_POOL_MAX` and `WORKER_DATABASE_STATEMENT_TIMEOUT_MS`. Grant only `grant_endercharts_worker_runtime` to that role. Keep `DIRECT_DATABASE_URL` with migration tooling. The local preview launch supplies application credentials only to the API and worker credentials only to the worker. Use `PREVIEW_APP_ROOT` and `PREVIEW_WEB_ROOT` for an older preview whose database must stay on its existing schema.

Watch for a growing oldest pending job or outbox age, missing chart coverage at the deadline, repeated rate limits and provider pauses, failed dispatch events and unhealthy runtime dependencies. These are operational warning conditions. Numerical production targets depend on an approved representative run. During recovery, leave PostgreSQL intent and receipts intact, restore the authenticated Redis service and allow reconciliation to redeliver eligible work. Use audited job retry after restoring a failed dependency and check the next public request against the authoritative ETag. Late current-counter jobs expire at their original boundary. Use reviewed manual intake for permitted historical evidence.

## Phase 10 staging and release candidate

Rehearse the target topology in private [HTTPS staging](phase10/deployment.md). Use the [versioned release and rollback procedures](phase10/release.md) with the existing isolated restore hold. Optional [monitoring](phase10/monitoring.md) binds to a separate host loopback port. Complete the [launch checklist](phase10/release-checklist.md) before opening any ingress or enabling indexing.
