"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  displayCount,
  Field,
  Notice,
  Status,
  useAdmin,
  useResource,
} from "../../_components/ui";
import {
  type Ask,
  type JobDetail,
  type JobPage,
  collectionApi,
  duration,
  kinds,
  providers,
  reasonLabel,
  retryAction,
  scopeLabel,
  statuses,
  tone,
} from "./model";
import { Instant, Values } from "./overview";

const pageSize = 20;
type Filters = { status: string; kind: string; provider: string; date: string };
const filters = [
  ["status", "Status", statuses],
  ["kind", "Job type", kinds],
  ["provider", "Provider", providers],
] as const;

type Observations = {
  items: {
    id: string;
    source: string;
    status: string;
    count: string | null;
    observedAt: string;
    effectiveAt: string;
  }[];
  nextAfterId: string | null;
};

function ObservationHistory({ slot }: { slot: string }) {
  const [state, setState] = useState<{ open: boolean; after: string | null }>({
    open: false,
    after: null,
  });
  const rows = useResource<Observations>(
    state.open
      ? `/api/v1/admin/observations?${new URLSearchParams({
          slotId: slot,
          ...(state.after ? { afterId: state.after } : {}),
          limit: "15",
        })}`
      : null,
  );
  return (
    <details
      className="collection-observations"
      onToggle={(event) => {
        const open = event.currentTarget.open;
        setState((current) => ({ ...current, open }));
      }}
    >
      <summary>Observation history for this recording and boundary</summary>
      {rows.loading && <p role="status">Loading observation history…</p>}
      {rows.error && <Notice kind="error">{rows.error}</Notice>}
      {rows.data?.items.length ? (
        <div
          className="ops-table-wrap"
          tabIndex={0}
          role="region"
          aria-label="Observation history"
        >
          <table className="ops-table">
            <caption className="collection-sr">
              Persisted observations for this recording and boundary
            </caption>
            <thead>
              <tr>
                <th scope="col">Exact count</th>
                <th scope="col">Source</th>
                <th scope="col">Validation</th>
                <th scope="col">Observed</th>
                <th scope="col">Effective</th>
              </tr>
            </thead>
            <tbody>
              {rows.data.items.map((item) => (
                <tr key={item.id}>
                  <td>{displayCount(item.count)}</td>
                  <td>{item.source}</td>
                  <td>{item.status}</td>
                  <td>
                    <Instant value={item.observedAt} />
                  </td>
                  <td>
                    <Instant value={item.effectiveAt} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        rows.data && <p className="ops-muted">No observations on this page.</p>
      )}
      <div className="ops-actions">
        {state.after && (
          <button
            type="button"
            className="ops-button-secondary"
            onClick={() => setState({ open: true, after: null })}
          >
            First observations
          </button>
        )}
        {rows.data?.nextAfterId && (
          <button
            type="button"
            className="ops-button-secondary"
            onClick={() =>
              setState({ open: true, after: rows.data?.nextAfterId ?? null })
            }
          >
            More observations
          </button>
        )}
      </div>
    </details>
  );
}

function Investigation({
  job,
  ask,
  writable,
  close,
}: {
  job: JobDetail;
  ask: Ask;
  writable: boolean;
  close: () => void;
}) {
  const { can } = useAdmin();
  const heading = useRef<HTMLHeadingElement>(null);
  const { id } = job;
  useEffect(() => heading.current?.focus(), [id]);
  const jobValues: [string, ReactNode][] = [
    [
      "Status",
      <Status key="status" tone={tone(job.status)}>
        {statuses[job.status]}
      </Status>,
    ],
    ["Available", <Instant value={job.availableAt} key="available" />],
    ["Started", <Instant value={job.startedAt} key="started" />],
    ["Finished", <Instant value={job.finishedAt} key="finished" />],
    ["Window closes", <Instant value={job.windowClosesAt} key="close" />],
    ["Duration", duration(job.durationMs)],
    [
      "Run ID",
      <code key="run" className="collection-id">
        {job.runId}
      </code>,
    ],
  ];
  if (job.scope)
    jobValues.push([
      "Recording ID",
      <code key="recording" className="collection-id">
        {job.scope.recordingId}
      </code>,
    ]);
  if (job.metricVersion || job.sourceVersion)
    jobValues.push(
      ["Metric version", job.metricVersion ?? "—"],
      ["Source version", job.sourceVersion ?? "—"],
    );

  return (
    <section
      id={`collection-job-${id}`}
      className="collection-investigation"
      aria-labelledby={`collection-investigation-title-${id}`}
    >
      <div className="collection-row-heading">
        <h3
          tabIndex={-1}
          ref={heading}
          id={`collection-investigation-title-${id}`}
        >
          Job details
        </h3>
        <button type="button" className="ops-button-secondary" onClick={close}>
          Close details
        </button>
      </div>
      <p>
        <code className="collection-id">{id}</code>
      </p>
      <Values rows={jobValues} />
      {job.failureCode && (
        <Notice kind="warning">{reasonLabel(job.failureCode)}</Notice>
      )}
      {job.dispatch && (
        <div className="collection-history">
          <h4>Queue dispatch</h4>
          <Values
            rows={[
              ["Status", job.dispatch.status],
              ["Attempts", displayCount(job.dispatch.attemptCount)],
              [
                "Next attempt",
                job.dispatch.status === "pending" ? (
                  <Instant key="next" value={job.dispatch.nextAttemptAt} />
                ) : (
                  "—"
                ),
              ],
              [
                "Dispatched",
                <Instant key="sent" value={job.dispatch.dispatchedAt} />,
              ],
              [
                "Failed",
                <Instant key="failed" value={job.dispatch.failedAt} />,
              ],
              ...(job.dispatch.lastFailureCode
                ? ([
                    ["Last failure", reasonLabel(job.dispatch.lastFailureCode)],
                  ] satisfies [string, ReactNode][])
                : []),
            ]}
          />
        </div>
      )}
      <div className="collection-history">
        <h4>Recent attempts</h4>
        {job.attempts.length ? (
          <div
            className="ops-table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Recent job attempts"
          >
            <table className="ops-table">
              <caption className="collection-sr">
                Up to 20 recent attempts for this job
              </caption>
              <thead>
                <tr>
                  <th scope="col">Attempt</th>
                  <th scope="col">Started</th>
                  <th scope="col">Finished</th>
                  <th scope="col">Outcome</th>
                  <th scope="col">Retry after</th>
                </tr>
              </thead>
              <tbody>
                {job.attempts.map((attempt) => (
                  <tr key={attempt.number}>
                    <th scope="row">{attempt.number}</th>
                    <td>
                      <Instant value={attempt.startedAt} />
                    </td>
                    <td>
                      <Instant value={attempt.finishedAt} />
                    </td>
                    <td>
                      {attempt.outcome === "success" ||
                      attempt.outcome === "successful"
                        ? "Successful"
                        : (reasonLabel(attempt.outcome) ?? "—")}
                    </td>
                    <td>
                      <Instant value={attempt.retryAt} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="ops-muted">No attempts have been recorded.</p>
        )}
      </div>
      {can("observations.read") && job.observationSlotId && (
        <ObservationHistory slot={job.observationSlotId} />
      )}
      <div className="ops-actions collection-links">
        {job.scope?.trackId && (
          <Link
            href={`/admin/tracks?id=${job.scope.trackId}#platform-recordings`}
          >
            Open platform recording
          </Link>
        )}
        {job.chartKey && can("charts.preview") && (
          <Link href={`/admin/charts/${job.chartKey}?date=${job.chartDate}`}>
            Review chart candidate
          </Link>
        )}
        {can("anomalies.read") && (
          <Link href="/admin/anomalies">Open anomaly review</Link>
        )}
        {can("observations.read") && (
          <Link href={`/admin/intake?chartDate=${job.chartDate}`}>
            Open manual intake
          </Link>
        )}
      </div>
      {writable && (job.actions.retry || job.actions.cancel) && (
        <div className="ops-actions collection-job-actions">
          {job.actions.retry && (
            <button
              type="button"
              className="ops-button-secondary"
              onClick={() => ask(retryAction([id]))}
            >
              Retry job
            </button>
          )}
          {job.actions.cancel && (
            <button
              type="button"
              className="ops-button-danger"
              onClick={() =>
                ask({
                  path: `/jobs/${id}/cancel`,
                  title: "Confirm cancellation",
                  description:
                    "Cancel this pending job. The worker cannot take a job once its cancellation has been accepted.",
                  submit: "Cancel job",
                  success: "Collection job cancelled.",
                })
              }
            >
              Cancel job
            </button>
          )}
        </div>
      )}
    </section>
  );
}

export function JobMonitor({
  ask,
  writable,
  refresh,
}: {
  ask: Ask;
  writable: boolean;
  refresh: number;
}) {
  const params = useSearchParams();
  const [query, setQuery] = useState<Filters>(() => ({
    status: Object.hasOwn(statuses, params.get("status") ?? "")
      ? (params.get("status") ?? "")
      : "",
    kind: "",
    provider: "",
    date: "",
  }));
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [opened, setOpened] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const filterSearch = new URLSearchParams({
    ...Object.fromEntries(Object.entries(query).filter(([, value]) => value)),
    limit: String(pageSize),
    offset: String(offset),
  });
  const jobs = useResource<JobPage>(`${collectionApi}/jobs?${filterSearch}`);
  const detail = useResource<JobDetail>(
    opened ? `${collectionApi}/jobs/${opened}` : null,
  );
  const reloadJobs = jobs.reload;
  const reloadDetail = detail.reload;
  useEffect(() => {
    if (refresh > 0) {
      reloadJobs();
      reloadDetail();
    }
  }, [refresh, reloadJobs, reloadDetail]);
  const selectedEligible = selected.filter((id) =>
    jobs.data?.items.some((job) => job.id === id && job.actions.retry),
  );

  function listPage(next: number) {
    setOffset(next);
    setSelected([]);
    setOpened(null);
  }
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setQuery({
      date: String(form.get("date") ?? ""),
      status: String(form.get("status") ?? ""),
      kind: String(form.get("kind") ?? ""),
      provider: String(form.get("provider") ?? ""),
    });
    listPage(0);
  }
  function close() {
    setOpened(null);
    trigger.current?.focus();
  }

  return (
    <section
      id="collection-jobs"
      className="ops-panel collection-section"
      aria-labelledby="collection-jobs-heading"
    >
      <div className="collection-row-heading">
        <h2 id="collection-jobs-heading">Job monitor</h2>
        <span className="ops-muted">Times in UTC</span>
      </div>
      <form
        className="collection-filters"
        onSubmit={apply}
        aria-label="Filter jobs"
      >
        {filters.map(([name, label, values]) => (
          <Field key={name} label={label}>
            <select name={name} defaultValue={query[name]}>
              <option value="">All</option>
              {Object.entries(values).map(([value, title]) => (
                <option key={value} value={value}>
                  {title}
                </option>
              ))}
            </select>
          </Field>
        ))}
        <Field label="Chart date">
          <input name="date" type="date" />
        </Field>
        <button className="ops-button-secondary">Apply filters</button>
      </form>
      {jobs.loading && (
        <p role="status" className="ops-muted">
          Loading collection jobs…
        </p>
      )}
      {jobs.error && <Notice kind="error">{jobs.error}</Notice>}
      {writable && !!jobs.data?.items.some((job) => job.actions.retry) && (
        <div className="ops-actions collection-selection">
          <button
            className="ops-button-secondary"
            type="button"
            disabled={!selectedEligible.length}
            onClick={() => ask(retryAction(selectedEligible))}
          >
            Retry selected
            {selectedEligible.length ? ` (${selectedEligible.length})` : ""}
          </button>
          <span className="ops-muted">Select up to 20 eligible jobs.</span>
        </div>
      )}
      {jobs.data && !jobs.data.items.length && (
        <p className="ops-muted">No jobs match these filters.</p>
      )}
      {jobs.data && !!jobs.data.items.length && (
        <ol
          className="collection-job-list"
          aria-label="Collection jobs"
          start={offset + 1}
        >
          {jobs.data.items.map((job) => (
            <li key={job.id}>
              <div className="collection-job-row">
                <div className="collection-job-identity">
                  {writable && job.actions.retry && (
                    <input
                      type="checkbox"
                      aria-label={`Select job for ${scopeLabel(job)} ${job.id.slice(0, 8)}`}
                      checked={selected.includes(job.id)}
                      disabled={
                        !selected.includes(job.id) && selected.length >= 20
                      }
                      onChange={(event) =>
                        setSelected((current) =>
                          event.target.checked
                            ? [...current, job.id]
                            : current.filter((id) => id !== job.id),
                        )
                      }
                    />
                  )}
                  <div>
                    <strong>{scopeLabel(job)}</strong>
                    <span>
                      {kinds[job.kind]} ·{" "}
                      {job.provider ? providers[job.provider] : "Chart service"}
                    </span>
                    <code className="collection-id">{job.id}</code>
                  </div>
                </div>
                <div className="collection-job-meta">
                  <Status tone={tone(job.status)}>
                    {statuses[job.status]}
                  </Status>
                  <span>
                    {displayCount(job.attemptCount)}{" "}
                    {job.attemptCount === 1 ? "attempt" : "attempts"}
                  </span>
                  {job.failureCode && (
                    <span className="collection-reason">
                      {reasonLabel(job.failureCode)}
                    </span>
                  )}
                </div>
                <div className="collection-job-meta">
                  <time dateTime={job.chartDate}>{job.chartDate}</time>
                  <span>
                    Scheduled <Instant value={job.scheduledAt} />
                  </span>
                </div>
                <button
                  type="button"
                  className="ops-button-secondary"
                  aria-expanded={opened === job.id}
                  aria-controls={
                    opened === job.id ? `collection-job-${job.id}` : undefined
                  }
                  onClick={(event) => {
                    if (opened === job.id) {
                      close();
                    } else {
                      trigger.current = event.currentTarget;
                      setOpened(job.id);
                    }
                  }}
                >
                  {opened === job.id ? "Hide details" : "View job"}
                </button>
              </div>
              {opened === job.id && (
                <>
                  {detail.loading && !detail.data && (
                    <p role="status">Loading job details…</p>
                  )}
                  {detail.error && <Notice kind="error">{detail.error}</Notice>}
                  {detail.data && (
                    <Investigation
                      job={detail.data}
                      ask={ask}
                      writable={writable}
                      close={close}
                    />
                  )}
                </>
              )}
            </li>
          ))}
        </ol>
      )}
      {(offset > 0 || jobs.data?.nextOffset != null) && (
        <nav
          aria-label="Job result pages"
          className="ops-actions collection-pager"
        >
          <button
            type="button"
            className="ops-button-secondary"
            onClick={() => listPage(Math.max(0, offset - pageSize))}
            disabled={offset === 0}
          >
            Previous jobs
          </button>
          <button
            type="button"
            className="ops-button-secondary"
            onClick={() => listPage(jobs.data?.nextOffset ?? offset)}
            disabled={jobs.data?.nextOffset == null}
          >
            More jobs
          </button>
        </nav>
      )}
    </section>
  );
}
