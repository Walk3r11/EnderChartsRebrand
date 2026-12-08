# Private operational monitoring

The optional Node.js monitoring service uses the existing internal health and metrics endpoints. It runs in the same Compose project with no hosted metrics account. Three private probe networks give it access to the web, API, and worker services. A loopback-only listener serves the operator dashboard and its JSON representation. It holds no PostgreSQL or Redis credentials and cannot query those services directly. The container runs as an unprivileged user with a read-only filesystem, a 128 MiB memory limit and no Docker socket.

## Run on a private host

Use Linux Docker Engine 28 or newer for loopback port isolation. For a private source-based rehearsal, start from the self-hosted Compose configuration and use an isolated project with available port reservations. The monitor has a separate loopback port. The application TLS ingress has no route to it. To add monitoring to a versioned deployment, keep the approved image overlays and use the matching source to build the optional monitor. Keep the overlay out of restore targets under hold.

```sh
export MONITOR_EVIDENCE_DIRECTORY="$PWD/.endercharts/monitoring"
install -d -m 0755 "$MONITOR_EVIDENCE_DIRECTORY"
export COMPOSE_FILE=compose.yaml:compose.self-hosted.yaml:compose.monitoring.yaml
docker compose --profile app --profile monitoring config --quiet
docker compose --profile app --profile monitoring up -d --build --wait --wait-timeout 180
curl --fail http://127.0.0.1:3190/status.json
```

Open [the loopback dashboard](http://127.0.0.1:3190/) on the host. For access by an authorized operator on another computer, tunnel from the operator's loopback interface to the host's loopback port using the existing administrative SSH access policy.

```sh
ssh -N -L 127.0.0.1:3190:127.0.0.1:3190 operator@authorized-host
```

Read alerts on the Compose host.

```sh
docker compose --profile monitoring logs --since 30m monitor
```

The dashboard uses the exact loopback Host header, allows local document and JSON reads, and rejects other hosts and origins. Keep its hostname and port out of public reverse-proxy configurations. It exposes aggregated measurements only. Same-origin HTML is non-indexable, uncached and usable without JavaScript. The refresh link leaves timing under operator control. An unavailable or stale signal remains visibly unknown.

## Measurements and alert rules

The service polls every 30 seconds by default. It retains a rolling hour in memory and restarts with a new window. Every probe has a 2.5-second limit. Each metrics response has a 512 KiB limit. The dashboard renders the stored state without making upstream calls. Cumulative API counters yield interval deltas. A reset, counter discontinuity or an incompatible shape discards that interval. One probe combines internal web liveness, API readiness against PostgreSQL and worker readiness against Redis. Verify TLS and the Nginx ingress separately using the private staging smoke test.

| Signal               | Proposed initial objective                       | Trigger                                                                                                                     |
| -------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Service readiness    | All three probes healthy                         | Any individual service fails two consecutive probes                                                                         |
| Sampled availability | At least 99.5% in the retained hour              | Below 99.5% after 20 samples. This is diagnostic over a rolling hour. Host outages require an independent private probe.    |
| API latency          | p95 bucket at or below 250 ms                    | Two consecutive intervals above 250 ms, each with at least 20 requests                                                      |
| API errors           | At most 2% HTTP 5xx per interval                 | Two consecutive breaches, each with at least 20 requests                                                                    |
| Collection backlog   | At most 50 waiting and delayed jobs              | Two consecutive breaches. Review the oldest durable intent and upstream quotas in the authenticated collection dashboard.   |
| Artwork storage      | At least 1 GiB available on the filesystem       | One reported reading below reserve                                                                                          |
| Verified backup      | A verified snapshot within 26 hours when enabled | A missing or older receipt                                                                                                  |
| Monitoring signal    | Recent samples and compatible metrics            | Three missed sampling periods produce a stale display. Two unreadable metrics responses alert while health probes continue. |

These are launch investigation thresholds. The latency limit leaves room above the Phase 9 measured origin p95 of 70.58 ms and should be calibrated on the intended host. The error-rate minimum avoids paging on tiny windows. Set backlog reserve against the approved roster and each original collection window. The backup limit allows review time after the proposed 24-hour schedule. Measure recovery duration on representative volumes before adopting a production objective. [Phase 9 measurements](../phase9/performance.md) · [Existing recovery objectives](../phase9/recovery.md#fault-drill-and-evidence).

Set `MONITOR_PORT` to an unused loopback port if necessary. `MONITOR_INTERVAL_SECONDS` accepts 15–300 seconds. `MONITOR_QUEUE_LIMIT`, `MONITOR_DISK_MIN_BYTES`, `MONITOR_BACKUP_REQUIRED` and `MONITOR_BACKUP_MAX_HOURS` tune the documented investigation defaults. The snapshot JSON retains worker queue, memory, Redis connection and collection reconciliation signals. It excludes routes, query parameters, URLs, credentials, personal data and artwork or backup paths.

Alerts open and resolve with structured, low-cardinality events in local Compose logs. A separate timer checks the sample clock even when the probe cycle stalls. Review the dashboard and logs locally. The monitoring container rotates its local logs at 2 MiB per file with at most three files. A stopped monitor, event loop or host requires an independently owned private check. External notification delivery stays an operator decision. Use the existing runbooks for live database contention, publication revalidation, or legal withdrawal decisions.

## Record a verified snapshot

The optional backup alert is off until the backup policy is approved and the operator enables `MONITOR_BACKUP_REQUIRED=1`. After a successful backup and independent custody checks, record its verification with the helper. The helper uses the Phase 9 archive verification command and writes only the snapshot and verification timestamps. The alert measures snapshot age. The original data and restoration keys stay outside the monitoring mount.

```sh
pnpm artwork:backup backup /private/backups/<snapshot>
node scripts/monitoring/record-backup.mjs /private/backups/<snapshot> "$MONITOR_EVIDENCE_DIRECTORY"
```

Schedule the helper after the approved backup job. Keep the monitored evidence directory distinct from the archives and release folders. Use no other files under its mount. A valid receipt records a successful check at a point in time. Periodically reverify archive integrity and perform a restore under isolation. A failed verification leaves the previous receipt in place so its age continues to advance.

## Check behavior

```sh
node --test scripts/monitoring/monitor.test.mjs
```

The tests cover synthetic outage and recovery, debounce, historical interval resets, bounded parsing, alert transitions, missing or stale backups, loopback HTTP headers, origin rejection and receipt integrity. To verify the actual network boundary on disposable staging, confirm `/status.json` reports all three services, stop the dedicated staging worker for two polling intervals, confirm the readiness alert, then start the staging worker and confirm the alert closes. Keep evidence limited to fictional or already authorized records.
