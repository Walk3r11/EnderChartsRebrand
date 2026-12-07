# Phase 9 readiness and handoff

## Implementation

Production staff accounts require a provisioned second factor. A recent verified factor is required for operations such as publication, correction, access changes and artwork rights changes. Signed-in operators can review and revoke sessions. Password reset uses private time-limited mail links. Privacy requests support restricted export and operator-reviewed erasure. The same-origin gateway owns ingress trust and strips untrusted address headers. The production overlay uses PostgreSQL and Redis over verified TLS, separate Redis ACLs and single-host service networks.

Source revocation now blocks new candidates that depend on revoked evidence. The public gate also withholds chart editions and derived history from the earliest affected selected boundary, including conditional cache hits. Immutable observations, edition revisions and publication heads remain available to authorized reviewers. Old editions lack exact dependency lineage for all prior daily inputs, so the public hold can withhold later corrected editions. Reopening individual dates requires an approved rights disposition and complete provenance. The Ender Hot 100 and Ender 200 calculation rules are unchanged. [Independent review](assurance.md) · [Provider readiness](provider-readiness.md).

## Evidence

The Phase 8 baseline passed hosted AMD64 verification. The Phase 9 checks use isolated fictional catalogue, count, account and artwork data.

| Area | Evidence |
| --- | --- |
| Authentication and authorization | PostgreSQL-backed MFA and recovery, account identity and quota tests, SMTP over TLS, scoped privacy export and reviewed erasure. The staleness test reaches the Nest/Fastify write path and observes a 428 before fresh proof. |
| Source withdrawal | The API regression verifies both charts and their archives disappear, track stream and rank histories clear, the previous ETag cannot serve a 304, and the authoritative pointer is still stored. |
| Accessibility | Playwright and axe covered public pages, operator pages, recovery documents and the staff challenge on the recorded desktop, tablet and mobile profiles. Manual screen reader and physical-browser checks remain open. |
| Performance | Three fictional stages were created at 1,000, 10,000 and 100,000 songs. At the large stage the paired search test moved from 48.57 ms to 24.89 ms p95 with 150 successful requests in each run. Historical evidence is representative for 150 songs. |
| Disaster recovery | The ARM64 fixture drill verified a paired archive, signed recovery replay, ACL protection, retired image removal, preserved derivative hashes and quarantine after unresolved source withdrawal. Restore and release took 3 seconds on the small fixture. |
| Linux Compose | The full production build on ARM64 applied all 12 migrations and passed five service health checks plus real BullMQ delivery. The production overlay passed PostgreSQL and Redis TLS readiness and queue delivery. The fixture PostgreSQL and Redis outages yielded unavailable readiness and recovered on restart. The application was restarted and a corrupted backup copy was rejected. |
| Dependency advisories | Refreshed registry audit identified three cross-spawn findings. The workspace pins the patched 7.1.1 release, and the clean frozen-lockfile audit found no known production npm vulnerabilities. [Batch file advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) · [Argument parsing advisory](https://github.com/advisories/GHSA-m6qr-m48x-3xhh) · [Command name advisory](https://github.com/advisories/GHSA-w3gc-668g-rf8f). |

[Authentication](authentication.md) · [Accessibility](accessibility.md) · [Benchmarks and sizing](performance.md) · [Operations](operations.md) · [Recovery](recovery.md).

## Container image review

Trivy 0.76.2 examined the pinned upstream Debian base images on AMD64 and ARM64. The final containers install available security updates within their existing distribution. On ARM64 the built images contained the Debian fixed versions of PAM, zstd and zlib for the applicable published fixes. Debian stable still lists advisories in the base layers, including a libxml2 parser issue and a SQLite issue that requires arbitrary SQLite statements. The application does not accept XML or execute SQLite statements. PostgreSQL remains internal and uses role-restricted, parameterized application queries. Keep distro advisory review and final-image digest scanning in the release procedure. [Debian zstd advisory](https://security-tracker.debian.org/tracker/CVE-2026-124851) · [Debian zlib and MiniZip tracking](https://security-tracker.debian.org/tracker/CVE-2023-45853) · [Debian libxml2 tracking](https://security-tracker.debian.org/tracker/CVE-2026-6653) · [Debian SQLite tracking](https://security-tracker.debian.org/tracker/CVE-2025-7458).

## Launch decisions

- Select and verify the HTTPS edge and its trusted client IP setup. Confirm the SMTP relay, verified sender domain, recovery custodians and staff provisioning.
- Obtain provider access, retention and publication rights and run the representative below-1,000-count coverage pilot. Current live adapters remain disabled.
- Approve retention and erasure policy, signed-ledger custody, backup cadence and production recovery and performance targets. The small test timings give a baseline. Capacity for a large fully tracked catalogue, a prolonged busy period and independent disaster recovery with an unavailable source remains unmeasured.
- The recovery tool restores retained optimized variants and rights records. Raw upload originals were discarded at processing time under the existing media policy.
- Select a single host within the operating budget. PostgreSQL, Redis, BullMQ and artwork storage remain local. The runtime has no mandatory managed service or recurring subscription beyond the domain. Hardware, hosting or bandwidth availability depends on the selected deployment.

Production deployment, live provider activation, public signup and Phase 10 require owner approval.
