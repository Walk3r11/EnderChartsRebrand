# Release candidate and production launch checklist

## Candidate preparation

- [ ] Record the exact source SHA, passing clean Linux jobs, and Linux AMD64 and ARM64 Compose evidence. Use the architecture-specific image manifests and retain them through the rollback window.
- [ ] Compare migrations against the approved prior release. Capture the paired backup and test both same-schema rollback and the isolated guarded restore path using the relevant runbook.
- [ ] Verify the private HTTPS boundary, MFA, denied registration, database and Redis TLS, queue replay, limited permissions, and denied public access to operational diagnostics.
- [ ] Confirm latest and dated charts, archive, search, history, artwork, automation and administrative review on desktop and mobile. Check keyboard navigation, disabled indexing, resource bounds, and the absence of private data in site metadata.
- [ ] Confirm dashboard thresholds, worker alert and recovery, backup receipt verification and log rotation. Record the operational owner responsible for following up.
- [ ] Record dissent, security findings, date, reviewer, limited test scope and risks accepted by the accountable owner.

## External decisions before activation

- [ ] Select the single host and confirm actual free capacity, supported architecture, backup custody, access owners and network policy. Establish monitored HTTPS, the trusted DNS configuration, and the approved relay and recovery staffing.
- [ ] Approve the provider, credential handling, catalogue roster, current source terms, permitted collection and polling, retention, derived calculations and public display scope. Store approval evidence privately. See the [pilot procedure](pilot.md).
- [ ] Separately authorize the real 14-day coverage pilot. Validate exact low-stream recordings, adjacent reporting boundaries and delays using consented data. Review the report and separately approve any subsequent production provider activation or display scope.
- [ ] Approve retention and erasure policy, signed-ledger custody, SLOs, alert destination, on-call ownership, RPO/RTO and the incident process. Complete an independent restore with the target host's actual storage and media inventory.
- [ ] Verify the approved asset rights, terms and privacy disclosures, physical Safari and Firefox and assistive-technology navigation. Determine the public launch scope and approve enabling indexing separately.
- [ ] Obtain explicit production deployment and public launch approval. If approved, install the recorded candidate in a private maintenance window, verify end to end using the canonical origin and release only after the reviewer records a go decision.

Public registration is disabled. A change to registration remains a separate decision and is outside this candidate. Live providers remain disabled. [Release procedures](release.md) · [Operational policy](policies.md) · [Assurance](assurance.md)
