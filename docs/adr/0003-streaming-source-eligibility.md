# ADR 0003 — Streaming source eligibility

Architecture approved, 25 November 2026. Implementation remains scoped to the authorized phases.

## Context

A counter field, artist login or CSV export can demonstrate availability. The right to retain and republish historical data needs a separate basis, and reporting lag can make a one-day difference unreliable.

## Decision

Build provider-neutral manual/CSV intake first and use only exact, independently authorized evidence. Record the permission version and relevant acquisition/retention/display scope. Activate automated adapters only when terms, credentials, precision, quota, comparability and timing are verified. Pilot eligible sources and validate consecutive snapshot coverage before release. No substitute scores, undocumented endpoints or fabricated counters. See [Streaming providers](../STREAMING_PROVIDERS.md).

## Alternatives and consequences

A licensed partner feed may automate a reliably matched catalog if a contract meets the same gates. An owner-approved narrower roster or one-platform launch can reduce coverage burden while rights remain pending. Manual collection still requires rights, evidence and operating capacity.
