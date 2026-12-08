# Release operations and privacy

Keep the PostgreSQL data directory, Redis persistence and artwork on the same operator-controlled Linux host. Keep a second encrypted backup on separate storage under the operator's control. Record the machine architecture, filesystem, available capacity, independent backup location, custodians, and the domain's renewal owner before approving deployment. A machine or storage already available to the operator can meet the €0 subscription target. Actual capacity and availability depend on that equipment.

## Access and incident response

- Keep staging on loopback behind the private HTTPS edge. Give access only to approved staff using a trusted connection and separate credentials. Retain the Phase 9 invite, staff-factor, fresh-proof, and session revocation controls. Use the bootstrap account only for documented setup and recovery.
- Record an incident owner and backup owner. On a threshold breach, confirm UTC time and scope through the dashboard, trusted ingress, service logs and the authorized collection view. Capture aggregate timings, opaque incident references and error classes. Restrict access to evidence and keep request bodies, secrets, IP addresses, tokens and provider payloads out of incident artifacts unless a reviewer has separately approved their necessity.
- Pause affected collection schedules and publication when rights, provenance, coverage or ledger integrity are uncertain. A database incident uses the documented restore hold. Preserve the affected canonical source, role restrictions and current publication pointers until an independent reviewer approves recovery. Record what the investigator changed and how the reviewer verified it.
- Reconcile account changes, revocations and erasures before reopening a restored deployment. Rotate and revoke affected credentials. The owner assigns responsibility for any applicable notice or disclosure based on the incident and jurisdiction.

[Staff authentication](../phase9/authentication.md) · [Recovery](../phase9/recovery.md) · [Monitoring](monitoring.md)

## Retention and deletion

These are proposed defaults for owner review. They do not authorize a new data source or retention of its raw payloads.

| Evidence                                      | Proposed handling                                                                                                                                                                                                                                                                           |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Service and alert logs                        | Bound by container size and file count. Review within seven days and avoid long-lived copies. Keep separately approved incident records encrypted and access-restricted.                                                                                                                    |
| Dashboard data                                | Rolling hour in memory. Keep the optional backup freshness receipt in its dedicated directory.                                                                                                                                                                                              |
| Backups                                       | Daily verified paired PostgreSQL and artwork backup, plus a verified backup before release or bulk changes. Consider seven daily and four weekly copies within the agreed storage and retention limits. Rotate encrypted copies only after verifying the newest and an independent restore. |
| Collection metadata and diagnostics           | Use the existing bounded response evidence and approved provider scope. Keep operator references and derived totals only for as long as the documented purpose and access rights permit them. Establish provider-specific expiration and withdrawal handling before activation.             |
| Observations, publication revisions and audit | Protect immutable history and restricted traceability. A binding rights or erasure decision uses the approved withdrawal and disposition process with a least-privilege maintenance action. Review affected derivatives, copies and restores.                                               |
| Identity and support records                  | Use the existing export, erasure and restrictive recovery controls. Record the processing purpose, authorized reviewers, deletion decisions and permitted tombstone retention.                                                                                                              |

Confirm applicable access, residency, retention, withdrawal and notification requirements with the responsible owner. The application's technical controls support the approved policy once those decisions are recorded. [Security architecture](../SECURITY.md) · [Provider permissions](../STREAMING_PROVIDERS.md)

## Proposed operational objectives

Start with the thresholds in [monitoring](monitoring.md). The local dashboard measures a rolling hour on the host. Measure end-to-end availability separately from a private external vantage point before adopting a monthly service objective. Use a proposed 24-hour recovery point and two-hour recovery time for database and retained artwork, subject to measured snapshot size, second-copy availability, operator response and a successful target-host rehearsal. Redis queue replay uses durable database intent. Recovery time includes restoring media and the database, replaying the restrictive ledger, verifying the two charts and granting release. Individual chart and source response windows continue to follow the approved policy calendar.

Record baseline measurements and pending owners at each candidate review. Keep charts and collection paused during recovery until the disposition is approved. [Verification](verification.md) · [Launch checklist](release-checklist.md)
