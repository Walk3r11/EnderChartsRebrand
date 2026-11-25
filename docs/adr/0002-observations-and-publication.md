# ADR 0002 — Observations and publication

Architecture approved, 25 November 2026. Implementation remains scoped to the authorized phases.

## Context

Sources can revise counts, jobs can retry, and an old change can affect already published ranks and subsequent history statistics.

## Decision

Keep an append-oriented observation and decision history, immutable metric sets and editions, and one current publication pointer per chart/date. Enforce stable input fingerprints and expected-state comparisons in PostgreSQL. Publish and write the audit/outbox in a single transaction, including all affected dates for a historical correction within a chart. Record calendar policy, source rights, lineage, coverage assessment, and the prior edition and seven-day basis used in tie-breaking. Public caches converge after commit within a measured bound. See [Database](../DATABASE.md) and [Methodology](../METHODOLOGY.md).

## Alternatives and consequences

Overwriting rows would reduce storage but erase replay and correction evidence. Compute-on-read would vary with input changes and create repeated load. Revisions consume storage and require indexed reference tracking. Rights withdrawal follows a controlled removal workflow with redacted lineage where permitted.
