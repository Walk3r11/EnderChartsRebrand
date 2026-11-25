# EnderCharts daily chart methodology

The owner approved the Phase 1 chart rules with the coverage and tie-break revisions documented below. The launch policy requires complete expected coverage. Public provisional publication requires separate owner approval.

## Calendar and evidence

A chart day labeled D opens at the configured local cutoff on date D and closes at the same local cutoff on D+1. Each provider observation assigned to D represents the cumulative value at its closing boundary. Use adjacent local dates for pairing. Retain the IANA timezone, cutoff, policy version and resolved UTC instants. For a nonexistent local cutoff, advance to the first valid local instant. For a repeated cutoff, use the earlier instant. Reject a policy with non-increasing consecutive boundaries. A timezone or cutoff change is effective-dated and starts a new comparison series with rebaselining where required.

The approved initial cutoff is midnight UTC with a configurable collection window of [closing instant, closing instant + 30 minutes). Use the observation time if a provider current counter has a verified near-boundary reporting basis. Prefer a source-reported effective time or reporting date when known. Record source-effective coverage, actual UTC observation time and ingestion time separately. Late arrival can fill a prior window only when evidence establishes original effective coverage. Counter differences measure reported gains across observation boundaries. The time of actual listening may differ because of platform reporting lag. Adjust the initial 30-minute tolerance or source-specific reporting calendar through a versioned decision supported by provider evidence and pilot results.

A trusted observation is an accepted revision for an enrolled recording, chart day, comparable counter series and rights scope. Keep the permitted raw value, provenance, source evidence reference and review decisions. An auto fetch and a separately imported value for one recording and day can coexist as observations. Select an accepted revision under the approved source policy. Conflicts enter review. Changing acquisition route preserves the existing baseline only if recording identity, count definition, scope and effective timing remain comparable.

## Compute the daily metric

1. Resolve recording mappings enrolled for the entire day from frozen catalog and policy inputs. Each canonical track has at most one contribution slot per platform. A track with one enrolled platform can chart on it alone. An unenrolled platform is inapplicable.
2. For each enrolled recording, locate accepted cumulative values for D−1 and D in the same compatible series. The first valid snapshot establishes a baseline. For an eligible pair calculate current minus prior, independently for each platform. A verified equal pair yields zero. Sum required platform deltas with every stream weighted equally.
3. Exclude intentional, effective-dated baseline transitions from ranking and the expected rankable set on the defined transition date. A missing observation for a previously expected recording is a coverage failure. An active dual-platform track with an unavailable required delta has an incomplete combined value and is excluded until complete.
4. Counts of 1,000 and 500 on D−1 followed by 1,100 and 550 on D produce platform gains of 100 and 50 and a combined gain of 150. With counts on D−2 and D and no count on D−1, preserve the available observations and leave the daily deltas affected by the gap uncomputed.
5. Use integer arithmetic and check the database range, including aggregate overflow. Flag overflow and policy-defined outliers for review. Serialize counts as decimal strings and give missing or inapplicable metrics explicit statuses and nullable values. Observations and daily totals fit PostgreSQL BIGINT. Longer cumulative sums remain exact decimal strings in the edition's historical metrics even when they exceed the range of a single daily total.

| Event | Handling |
| --- | --- |
| New track or recording mapping | Activate at a chart boundary, establish a baseline and begin scoring with the next comparable adjacent snapshot. |
| API outage, unapproved delayed data or stale response | Record the outcome, retry where feasible and leave the affected delta incomplete. Unchanged counts with fresh observation evidence remain valid. |
| Negative difference or apparent reset | Preserve the evidence and signed anomaly. Withhold the daily metric. A reviewer can accept a supported replacement or designate a new series with a new baseline. |
| Unavailable or deleted recording | Retain permitted history, hold current coverage for review and close the mapping prospectively after verified removal. A replacement needs a comparability decision. |
| Duplicate recording or competing import | Link aliases to one canonical identity and active platform contribution. Review ambiguous identity and conflicting values. Identical source fingerprints are idempotent. |
| Unsupported or synthetic evidence | Record rejection. Keep development fixture lineage outside real publication. |

## Rank songs and attribute releases

The Hot 100 includes up to 100 eligible canonical tracks with positive combined daily gains. Freeze public catalog eligibility as of the edition's effective window. Assign ordinal positions, one entry per rank, using the ordered comparison below for both songs and release families. Previous rank has no effect on eligibility.

The Ender 200 includes up to 200 eligible album and EP release families with positive daily gains. Credit the sum of distinct canonical tracks assigned to that family for D, including eligible constituent gains from songs outside the Hot 100. Deduplicate by canonical track ID before summing. A required incomplete constituent makes the family total incomplete. A constituent in an intentional baseline transition is omitted from rankable coverage and totals for the transition date. A family needs at least one rankable constituent to enter.

The following release policies define launch attribution.

| Case | Launch rule |
| --- | --- |
| Standard, deluxe and re-released editions | Group editions of the same underlying release into one chart family. Distinct new recordings contribute once from their effective assignment dates. New art, territorial listings, remasters of the same performance and repackaging keep the family unless editorial review establishes a different release identity. |
| Single later appears on an album/EP | The song charts independently in the Hot 100 while a single. Attribute gains to its approved album/EP from the effective assignment date and preserve previous history. |
| Remix, live version or re-recording | A distinct performance or materially distinct mix is its own track after review. Cosmetic relabeling and duplicate uploads remain aliases. Link related versions for discovery. |
| Collaboration | Keep multiple artist credits and display order on one track. Count the recording once for the song and once for its assigned release family. |
| Recording on multiple eligible releases | Assign one primary eligible release family per track/day through an effective-dated editorial decision. Prefer the original album or EP where appropriate and document exceptions. A missing required assignment blocks the affected release calculation. |

## Deterministic ranking and ties

Apply these keys in order. Stop at the first key that distinguishes the entries.

1. **Combined verified daily streams, descending.** Use exact integer gains for the edition's chart day.
2. **Previous chart position, ascending.** Use the latest earlier authoritative edition (finalized or corrected) of the same chart. An entry with a previous position precedes an entry without one. Two absent positions tie on this key. Skip unpublished and provisional editions. Display the real date of the prior position when it is earlier than D−1.
3. **Verified comparable gains over the preceding seven days, descending.** Use the sum of eligible daily values from the seven calendar dates D−7 through D−1, including verified zeros. A score exists only if all seven dates have verified comparable data for the same chart subject and counter scope. Changes to enrolled recordings, calendar/measurement basis or release attribution need an approved comparable continuity rule. Missing dates, baselines and incompatible scopes make the whole score unavailable. Within entries tied on earlier keys, rank complete seven-day scores ahead of unavailable scores, even when the complete score is zero. Two unavailable scores tie on this key.
4. **Immutable chart subject ID, ascending.** Compare canonical track IDs or stable release-family IDs in bytewise order. Input order, text, locale, publication order and current time play no part.

Debuts and re-entries have no previous position in the latest authoritative edition and use the same seven-day and ID rules. A debut can have seven verified days if it was tracked before it ranked. A re-entry's older rank does not serve as its previous position. Newly registered tracks may have neither previous position nor a comparable seven-day score, and therefore reach the ID key when tied.

Freeze the prior edition revision and accepted daily metric revisions used for the seven dates in the generation basis. A corrected date can change the seven-day tie scores of the next seven dates, as well as later previous positions and history statistics. Recompute the affected dates chronologically until their comparative and history inputs stabilize.

## Coverage and public visibility

Freeze the expected roster and count distinct recording, track and, for the Ender 200, release-family coverage separately. Intentional baseline transitions may be excluded only under the effective-dated roster policy. Healthy zero counts qualify as coverage. Missing, stale, unverified or incompatible observations remain missing. A track with an expected missing platform and a family with an expected missing constituent stay out of ranking for that edition. Their verified component counts can appear in an explicitly labeled administrative preview.

Launch finalization requires complete coverage of the expected rankable cohort, no blocking anomalies and the other publication gates. Design the versioned policy to accept explicit thresholds per chart and cohort for sufficient provisional coverage. A coverage report records expected and verified counts, missing subjects and reasons, missing significance triggers, time window and approved exceptions. Evaluate significance as a separate gate. Use the latest authoritative rank and recent verified gains to flag missing prior leaders and high-impact tracks/families, and flag unknown impact for manual review. A high aggregate percentage never overrides a significance failure. Choose measurable per-chart thresholds, lookback bands and treatment of uncertain impact from the pilot. Apply a fail-closed default until the rules have been approved.

An incomplete candidate can remain private. A provisional edition uses verified, complete subject totals, carries an explicit PROVISIONAL label and public coverage summary if enabled, and has a separate public visibility decision. Public provisional publication requires an explicit owner-approved policy plus reviewed publication of the specific edition. Until then previews remain private. Provisional editions never supply prior rankings or accrue authoritative chart days. The public API, website and archive preserve labels and separate provisional from finalized/corrected results. Any later change to the finalization coverage threshold requires explicit versioned owner approval, public methodology and truthful disclosure of omissions. There is no silent promotion.

## Status, history and corrections

| Status | Meaning |
| --- | --- |
| Draft | A complete candidate is available for review. Its evidence, cutoff and authority must still pass at publication. |
| Incomplete | Missing coverage, unresolved anomaly, rights verification or failed validation. Available to operations. |
| Provisional | Verified totals with a recorded coverage assessment and explicit status. Private by default. Public visibility requires a separate owner-approved policy and specific edition approval. |
| Finalized | At launch all expected rankable data complete, blocking anomalies resolved, data rights established and publication authorized. A genuinely empty eligible set can yield a valid empty finalized chart after roster and coverage review. |
| Corrected | An authorized new revision passed the finalization rights, coverage and integrity gates and superseded a prior edition. Preserve both permitted revisions and publish a concise correction reason. |

Publish final charts atomically per edition. Fingerprint the chart key/date, algorithm and policy, input revision manifest in stable order, eligible catalog, prior authoritative edition, seven-day comparison basis and history context. A repeated generation of the same input returns the same revision. Re-evaluate completeness and stale-input checks at publication, with an explicit approval action.

Previous position is from the latest prior finalized or corrected edition for the same chart, including across skipped dates. Show the actual comparison date. Rank change is previous rank minus current rank when both exist. Peak is the best rank through this date. Days on chart and at No. 1 count distinct finalized or corrected chart dates through this date. Debut means no earlier ranked appearance. Re-entry means an earlier authoritative appearance and absence from the latest prior authoritative edition. A missing publication day alone creates no absence.

Lifetime totals are accepted source readings including the registration baseline when licenses permit display, shown with point-in-time platform coverage. Total verified gains sum accepted daily deltas since enrollment using corrected history, with coverage and gaps displayed. Preserve history across effective mappings and avoid subtraction across incompatible series. Show known zeros and gaps distinctly in graphs.

For a correction to an observation on D, evaluate D and D+1 daily metrics, plus affected mappings, editions using the affected values in their preceding-seven-day window, and subsequent editions whose prior ranks or statistics depend on the change. Generate new immutable metric/chart revisions, review coverage and ranks, and switch the complete impacted set per chart in a transaction with stale-base protection. Preserve prior published revisions, the authorized decision and reason. The Phase 3 command replays a selected chart from the first affected authoritative edition. Review and replay both chart definitions when shared evidence changes both. Invalidate dependent chart/history caches after commit. A rights withdrawal can require unpublishing the affected edition until an eligible correction can be published. Rights withdrawal and legal removal follow the governed process in [Security](SECURITY.md) and [Streaming providers](STREAMING_PROVIDERS.md).

## Remaining operating decisions

Confirm the eligible launch roster, any source-specific measurement exceptions, threshold values and impact bands for provisional coverage, and approval staffing. Public provisional publication requires a separate owner decision. See [PLANS.md](../PLANS.md).
