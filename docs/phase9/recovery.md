# Isolated recovery and service boundaries

Self-hosted PostgreSQL, Redis and artwork volumes belong to one deployment. Use an independent, encrypted backup location and store the ledger signing key separately. A backup contains PostgreSQL state and the six metadata-stripped variants for each active or staged artwork. Phase 8 discards quarantine uploads after processing, so the original attachment and its metadata are unavailable for recovery. Retired image bytes and Redis job state are outside the backup. Durable PostgreSQL intent remains the basis for queue reconciliation.

## Upgrading existing PostgreSQL volumes

Fresh Compose volumes preinstall the `btree_gist` and `pg_trgm` extensions. For an existing Compose volume, apply the missing trusted extension as the bootstrap operator before the new migration. The initialization script runs only when a volume is empty. Keep the migration and API logins unchanged.

```sh
docker compose --profile app exec -T postgres psql -X -v ON_ERROR_STOP=1 \
  -U endercharts_bootstrap -d endercharts \
  -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public'
```

## Ingress and local service isolation

Use `compose.yaml:compose.self-hosted.yaml` for the service topology. Nginx reaches the web port on host loopback. Web reaches the API on an internal network. Web has no route to the data networks. API and the migration container reach PostgreSQL. The worker reaches Redis on the queue network and PostgreSQL on a separate internal collection network, using a scoped database role. Redis and the worker have no direct public network. Read health and metrics through Compose exec in this arrangement.

Configure `AUTH_INGRESS_SHARED_SECRET` as 64 lowercase hex characters in a private file supplied to the web and API containers. Keep it separate from Better Auth and the Redis passwords. Configure a mode 0600 Nginx include containing one `proxy_set_header X-EnderCharts-Ingress-Key` directive with that same value. Include [the location snippet](../../docker/nginx/endercharts-location.conf) in the HTTPS server's `location /` block. It replaces the client IP header using Nginx's connection address and strips alternate forwarded IP headers. Use the exact configured origin. Adjust the ingress body cap together with `ARTWORK_MAX_UPLOAD_BYTES` when the upload limit changes. Leave shared attribution disabled until the loopback listener and Nginx boundary are verified.

Production Redis uses two named ACL identities over verified TLS. The worker is limited to the configured BullMQ key namespace and its queue commands. The probe can run `PING` and `INFO`. Optional `REDIS_HEALTH_PASSWORD` sets an independent lower-hex secret of at least 32 characters. When omitted, the container derives a separate probe secret from the worker secret. The default Redis user is disabled. This metric probe prints only the memory field.

```sh
docker compose --profile app exec -T redis sh -ec '
  REDISCLI_AUTH="$(cat /run/endercharts-tls/health-password)" \
    redis-cli --user endercharts-health --tls \
      --cacert /config/endercharts-tls/ca.crt -h redis --raw INFO memory |
    grep "^used_memory:"
'
```

Set the optional `AUTH_SMTP_HOST`, `AUTH_SMTP_PORT`, `AUTH_SMTP_SECURITY`, `AUTH_SMTP_FROM`, `AUTH_SMTP_USER` and `AUTH_SMTP_PASSWORD` values only for an approved existing relay. An internal-side relay can join the API application network. If its reachable address requires egress, append `compose.smtp.yaml` to the production Compose file list and restrict that bridge to the verified relay with the host firewall. The SMTP overlay adds egress only to the API.

## Capture and fence

Use `pnpm artwork:backup backup /private/backups/<snapshot>` and `pnpm artwork:backup verify /private/backups/<snapshot>` from the configured source project. The backup stops running API and worker services while capturing their database and media state and then restarts them. Keep other maintenance and writer jobs paused throughout. The version 2 manifest binds archive hashes to the PostgreSQL system identifier and database clock. Backup and manifest hashes detect corruption. Keep the entire backup under trusted custody because the hashes alone do not authenticate the archive.

For a recovery cutover, record the backup time, source deployment, owner and UTC incident times. Quiesce canonical writers and stop web, API, worker and migration services. Use the privileged database maintenance procedure to revoke LOGIN from the standard API and worker roles and any independently configured writer, and confirm their connections have drained. Keep the source frozen through cutover. If the source database is lost or the post-snapshot history is incomplete, retain the recovery hold until an approved independent ledger can account for intervening events. This implementation exports the ledger from a reachable, frozen source.

Generate a separate owner-only key file and export the canonical ledger to a new private path. Protect and transport both as incident records. The ledger has opaque access, catalogue and deletion identifiers. It carries no passwords, hashes of user passwords, MFA seeds or raw evidence.

```sh
export COMPOSE_PROJECT_NAME=<frozen-source-project>
export RECOVERY_LEDGER_KEY_FILE=/private/recovery/ledger-key
pnpm artwork:backup export-ledger /private/backups/<snapshot> /private/recovery/ledger.json
```

## Restore and review

Choose new project credentials, an unused project named `endercharts-restore-<label>` and fresh independent volumes. Include `compose.restore.yaml` last. The overlay removes host bindings and joins only an internal recovery network. The commands refuse a target with bound ports, a noninternal recovery network, external or differently named volumes, or running application services. The restored database has a private maintenance marker and the runtime roles have LOGIN disabled until release. The backup process and API/collection-worker readiness also check for a pending restore.

```sh
export COMPOSE_PROJECT_NAME=endercharts-restore-drill
export COMPOSE_FILE=compose.yaml:compose.self-hosted.yaml:compose.restore.yaml
docker compose --profile app up --wait postgres redis
pnpm artwork:backup restore /private/backups/<snapshot>
pnpm artwork:backup status
pnpm artwork:backup reconcile /private/backups/<snapshot> /private/recovery/ledger.json
pnpm artwork:backup status
```

Reconciliation verifies the separately keyed ledger signature and exact backup digest before writing. It intersects restored role, capability and artist ownership assignments with the canonical state. It preserves account and verification restrictions and requires credential reissue for changed or missing credential rows. It invalidates restored sessions, verification tokens, pending invitations and staff factors. It replays canonical privacy deletion tombstones and archive or retirement records. Retired variant bytes must be removed before release. It records source revocations, and any post-snapshot source revocation keeps the recovery hold in force for a reviewed disposition of older editions and other derivatives. This procedure does not grant replacement rights or remove sealed chart revisions.

Compare publication heads, revision and source lineage, database grants, media inventory and asset hashes against the retained evidence. Check cache and downloaded copy containment separately. If a super administrator's credential is affected, complete approved administrator recovery in isolation. Resynchronize approved enrollments and decide whether to reissue disabled identities. Keep all launch obligations and marker checks in effect until independent review validates the restored dataset.

```sh
pnpm artwork:backup release /private/backups/<snapshot> /private/recovery/ledger.json
```

Release checks the exact applied ledger, confirmed variant retirement and an eligible super-administrator credential before re-enabling the original runtime logins. The project is still network-isolated. Run the application and perform private post-recovery verification before any separately authorized production traffic change. A version 1 backup supports forensic restoration under hold. It lacks a verifiable source boundary for release with this tool.

## Fault drill and evidence

Use fictional fixtures, fresh project names and dedicated volumes. Record backup, restore, reconciliation and validation durations separately. Bound recovery point loss by the actual database snapshot boundary and the latest committed source event. The restrictive ledger restores removals and revocations, while newer approved catalogue additions, observations and chart editions require a verified data or WAL recovery path. The owner approves numeric recovery targets after representative measurement.

The ARM64 Linux fixture drill used PostgreSQL 17.12, Redis 8.12.0, Node 24.22.3 and BullMQ 5.81.6. It applied the migrations, generated a signed source ledger with synthetic restrictions and exercised the Compose backup and recovery commands. The queue probe and media-volume fixture used separate test containers.

| Check | Result |
| --- | --- |
| Scoped Redis | Authenticated jobs and queue counts passed over TLS. The probe identity could read memory metrics and could not read keys. The worker could not write outside its queue namespace. A Redis restart recovered authenticated job execution in 3 seconds. |
| Paired backup | The PostgreSQL archive and 12 AVIF and WebP files for two assets backed up and verified in 1 second. |
| Recovery controls | A live source could not export a ledger. Release was denied before reconciliation. An edited ledger was rejected. |
| Verified replay | A second application of the same ledger succeeded. The restored deletion, account permission removal, changed credential invalidation and expired session and factor cleanup matched the source restrictions. The retired asset directory was absent. The retained AVIF digest matched the archive. Restore through release took 3 seconds and the target remained internal. |
| Unresolved source rights | The second restore replayed the source revocation and kept the API role unable to log in. Release was denied. The combined fixture drill took 24 seconds. |

These timings are from small fictional data and use the Linux verifier's current resources. Measure representative volumes and take-offline durations before setting a recovery objective.

For the initial single host, propose one verified backup each day after the scheduled chart work, plus a verified backup before migrations or administrative bulk changes. Under that schedule the proposed recovery-point objective is 24 hours for PostgreSQL and retained artwork, subject to the durability of the second copy. A proposed initial recovery-time objective is two hours for the small deployment, including operator response, retrieving the offline copy, reconciliation and private verification. The measured 3-second fixture restore covers only the software restore and release steps. Confirm the full objectives with a rehearsal on the intended host and an approved scope for late data and rights changes.
