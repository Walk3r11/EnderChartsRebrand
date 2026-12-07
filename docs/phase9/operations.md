# Phase 9 operational monitoring

The API and worker expose `GET /health/metrics` on their internal listeners. Their current-state payloads and lifetime counters stay behind the Compose service boundary. The web preserves the existing public liveness route and does not proxy either diagnostic endpoint. Do not route the service-level diagnostic endpoints through public ingress.

| Signal | Where to observe it |
| --- | --- |
| HTTP latency, requests and failures | API request count, cumulative elapsed time and bucket counts by HTTP method, static route pattern and status class. Logs sample repeated 5xx responses and authentication failures using the same static labels. |
| PostgreSQL availability and contention | API readiness and PostgreSQL connection count, wait events, deadlocks, database size and block activity. Query the database locally through the administrative interface, using sampled plans for slow statements. |
| Redis and queue | Worker readiness, Redis connection, active and failed reconciliation and queue depth. Redis `INFO MEMORY` through the health service account gives instance memory. PostgreSQL and the collection dashboard provide retry, delivery age and durable intent. |
| Publication | Existing audit events and publication revalidation receipts. Compare publication time and receipt time for the authoritative head. |
| Artwork | Upload route failure status, artwork filesystem capacity, registered active/staged bytes, and audit events. Check the filesystem along with the database quota. |
| Backup | Verify the last manifest and both backup archives. Track the most recent successful verified backup and completed restore drill. |

The latency histogram has buckets up to 5, 10, 25, 50, 100, 250, 500, 1000, 2500 and 5000 milliseconds and one overflow bucket. Values are per-bin counts, so accumulate them when deriving percentiles. A restart resets process counters. Compare deltas over a window.

For local benchmarks, run `scripts/phase9-bench-sample.mjs` before and after each interval. On Linux use `docker compose --profile app stats --no-stream` for process resource snapshots and the private diagnostics from within their respective containers. For production logs, exclude query strings, headers, cookie values, credentials and request bodies. Use bounded log rotation.

The baseline uses existing Compose, structured logs and these diagnostic endpoints. Prometheus with Node Exporter is an optional self-hosted Linux metrics collection path if longer retention and alert evaluation are needed. It requires a bounded scrape interval and on-disk retention plus an exporter or conversion for the application’s JSON metrics. A single-node VictoriaMetrics deployment can also store Prometheus-compatible samples. Both add resource and maintenance costs, so initial deployment has no mandatory metrics database or service subscription. [Prometheus Node Exporter guide](https://prometheus.io/docs/guides/node-exporter/) · [VictoriaMetrics API examples](https://docs.victoriametrics.com/url-examples.html).

## Proposed alert thresholds

Calibrate paging after the isolated Compose and recovery runs and a private staging baseline. The small native web baseline observed 70.58 ms p95 in a 25-second run at 2 requests/s. A provisional investigation threshold of 250 ms p95 for public application requests at a comparable load gives room for Linux host and workload differences. Require repeated samples at a meaningful request volume. Any real publication discrepancy or private artwork disclosure requires immediate review regardless of metrics. Under the proposed daily backup cadence, investigate a missing verified copy on the next scheduled run. The existing collection deadline governs queue age because evidence outside its original collection window can be ineligible. [Recovery objectives](recovery.md#fault-drill-and-evidence).
