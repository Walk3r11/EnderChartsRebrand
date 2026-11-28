import Link from "next/link";
import type { FormEvent, ReactNode } from "react";
import {
  displayCount,
  Field,
  Panel,
  Status,
  useAdmin,
} from "../../_components/ui";
import {
  type Ask,
  type Cycle,
  type Metrics,
  type Overview,
  type Provider,
  chartNames,
  duration,
  providers,
  providerStatuses,
  reasonLabel,
  tone,
} from "./model";

const utc = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
  timeZoneName: "short",
});

export function Instant({ value }: { value: string | null | undefined }) {
  return value ? (
    <time dateTime={value}>{utc.format(new Date(value))}</time>
  ) : (
    "—"
  );
}

export function Values({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="collection-values">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function CoverageBreakdown({ cycle }: { cycle: Cycle }) {
  const { can } = useAdmin();
  const platforms = cycle.platformCoverage ?? [];
  const charts = cycle.chartCoverage ?? [];
  if (!platforms.length && !charts.length) return null;
  return (
    <details className="collection-observations collection-breakdown">
      <summary>Coverage by platform and chart</summary>
      {!!platforms.length && (
        <Values
          rows={platforms.map((platform) => [
            providers[platform.platform],
            `${displayCount(platform.successful)} of ${displayCount(platform.expected)} collected · ${displayCount(platform.missing)} missing · ${displayCount(platform.stale)} stale`,
          ])}
        />
      )}
      {!!charts.length && (
        <ul className="collection-chart-coverage">
          {charts.map((chart) => (
            <li key={chart.chart}>
              <div className="collection-row-heading">
                <h4>
                  {can("charts.preview") ? (
                    <Link
                      className="collection-text-link"
                      href={`/admin/charts/${chart.chart}?date=${cycle.chartDate}`}
                    >
                      {chartNames[chart.chart]}
                    </Link>
                  ) : (
                    chartNames[chart.chart]
                  )}
                </h4>
                <Status
                  tone={chart.state === "incomplete" ? "warning" : "neutral"}
                >
                  {chart.state === "draft"
                    ? "Draft"
                    : chart.state === "incomplete"
                      ? "Incomplete"
                      : "Prepared"}
                </Status>
              </div>
              <Values
                rows={[
                  [
                    "Recordings",
                    `${displayCount(chart.recordings.verified)} / ${displayCount(chart.recordings.expected)}`,
                  ],
                  [
                    "Tracks",
                    `${displayCount(chart.tracks.verified)} / ${displayCount(chart.tracks.expected)}`,
                  ],
                  [
                    "Release families",
                    `${displayCount(chart.releases.verified)} / ${displayCount(chart.releases.expected)}`,
                  ],
                  ["Blocking anomalies", displayCount(chart.blockingAnomalies)],
                ]}
              />
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

function CycleCard({
  current,
  cycle,
}: {
  current: boolean;
  cycle: Cycle | null;
}) {
  const title = current ? "Current cycle" : "Next collection";
  if (!cycle) {
    return (
      <Panel title={title} className="collection-cycle">
        <p className="ops-muted">
          {current
            ? "No collection cycle has opened."
            : "No upcoming cycle is scheduled."}
        </p>
      </Panel>
    );
  }
  const label = current ? "Recording coverage" : "Upcoming recording coverage";
  const { successful, expected, coveragePercent } = cycle;
  return (
    <Panel title={title} className="collection-cycle">
      <div className="collection-cycle-heading">
        <time dateTime={cycle.chartDate}>{cycle.chartDate}</time>
        <Status tone={cycle.completedAt ? "good" : "neutral"}>
          {cycle.completedAt ? "Completed" : current ? "Opened" : "Scheduled"}
        </Status>
      </div>
      {current && (
        <div className="collection-coverage">
          <p>
            <strong>
              {coveragePercent === null ? "—" : `${coveragePercent}%`}
            </strong>
            <span>
              {displayCount(successful)} of {displayCount(expected)} recordings
              collected
            </span>
          </p>
          {expected > 0 && (
            <progress
              max={expected}
              value={successful}
              aria-label={label}
              aria-valuetext={`${successful} of ${expected} recordings collected`}
            />
          )}
        </div>
      )}
      <Values
        rows={[
          ["Opens", <Instant value={cycle.windowOpensAt} key="open" />],
          ["Deadline", <Instant value={cycle.windowClosesAt} key="close" />],
          ...(current
            ? ([
                ["Pending", displayCount(cycle.pending)],
                ["Failed or cancelled", displayCount(cycle.failed)],
                ["Missing", displayCount(cycle.missing)],
                ["Stale", displayCount(cycle.stale)],
              ] satisfies [string, ReactNode][])
            : []),
        ]}
      />
      {current && <CoverageBreakdown cycle={cycle} />}
    </Panel>
  );
}

export function Cycles({ data }: { data: Overview }) {
  return (
    <div className="collection-cycles" id="collection-cycles">
      <CycleCard current cycle={data.current} />
      <CycleCard current={false} cycle={data.upcoming} />
    </div>
  );
}

function ProviderCard({
  provider,
  canManage,
  ask,
}: {
  provider: Provider;
  canManage: boolean;
  ask: Ask;
}) {
  const label = providers[provider.key];
  const isFixture = provider.key === "fixture";
  const enabled = provider.status === "enabled";
  const verb = enabled
    ? "Pause"
    : provider.status === "disabled"
      ? "Enable"
      : "Resume";
  return (
    <article className="collection-provider">
      <div className="collection-row-heading">
        <h3>{label}</h3>
        <Status tone={tone(provider.status)}>
          {providerStatuses[provider.status]}
        </Status>
      </div>
      <Values
        rows={[
          [
            "Source authorization",
            provider.authorizationReady ? "Ready" : "Pending",
          ],
          [
            "Credentials",
            provider.credentialsConfigured
              ? isFixture
                ? "Local fixture"
                : "Configured"
              : "Unconfigured",
          ],
          ["Active recordings", displayCount(provider.activeRecordings)],
          [
            "Last successful collection",
            <Instant value={provider.lastSuccessAt} key="last" />,
          ],
          ["Attempts in 24 hours", displayCount(provider.requests24h)],
          ["Rate limits in 24 hours", displayCount(provider.rateLimits24h)],
          [
            "Request budget",
            `${displayCount(provider.requestsPerMinute)} per minute`,
          ],
          ["Concurrency", displayCount(provider.concurrency)],
          ["Attempts per job", displayCount(provider.maxAttempts)],
          ...(provider.backoffUntil
            ? ([
                [
                  "Backoff until",
                  <Instant value={provider.backoffUntil} key="backoff" />,
                ],
              ] satisfies [string, ReactNode][])
            : []),
        ]}
      />
      {provider.lastFailureCode && (
        <p className="collection-reason">
          {reasonLabel(provider.lastFailureCode)}
        </p>
      )}
      {canManage && isFixture && provider.status !== "unconfigured" && (
        <button
          type="button"
          className="ops-button-secondary"
          onClick={() =>
            ask({
              path: `/providers/${provider.key}/${enabled ? "pause" : "resume"}`,
              title: `${verb} ${label.toLowerCase()}`,
              description: enabled
                ? "Pause new fixture collection requests. Running jobs are checked against the current provider state."
                : "Allow eligible fixture recordings to run within their collection windows.",
              submit: `${verb} provider`,
              success: `Fixture provider ${enabled ? "paused" : "enabled"}.`,
            })
          }
        >
          {verb} provider
        </button>
      )}
    </article>
  );
}

export function Providers({ data, ask }: { data: Overview; ask: Ask }) {
  return (
    <section
      id="collection-providers"
      className="ops-panel collection-section"
      aria-labelledby="collection-providers-heading"
    >
      <h2 id="collection-providers-heading">Providers</h2>
      <p className="ops-panel-description">
        Access, limits and recent collection attempts by provider.
      </p>
      <div className="collection-provider-grid">
        {data.providers.map((provider) => (
          <ProviderCard
            key={provider.key}
            provider={provider}
            canManage={data.capabilities.manageProviders}
            ask={ask}
          />
        ))}
      </div>
    </section>
  );
}

export function Schedules({ data, ask }: { data: Overview; ask: Ask }) {
  function createSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const methodologyVersionId = String(
      new FormData(event.currentTarget).get("methodologyVersionId") ?? "",
    );
    if (!methodologyVersionId) return;
    ask({
      path: "/schedules",
      title: "Start the approved schedule",
      description:
        "Use the selected methodology’s calendar for upcoming collection cycles. Any active schedule for that calendar is paused.",
      submit: "Start schedule",
      success: "Collection schedule started.",
      body: { methodologyVersionId },
    });
  }
  return (
    <section
      id="collection-schedules"
      className="ops-panel collection-section"
      aria-labelledby="collection-schedules-heading"
    >
      <h2 id="collection-schedules-heading">Schedules</h2>
      {data.schedules.length ? (
        <ul className="collection-schedules">
          {data.schedules.map((schedule) => (
            <li key={schedule.id}>
              <div>
                <strong>{schedule.calendar}</strong>
                <span className="ops-muted">
                  Methodology v{schedule.methodologyVersion}
                </span>
              </div>
              <Status tone={schedule.enabled ? "good" : "warning"}>
                {schedule.enabled ? "Enabled" : "Paused"}
              </Status>
              {data.capabilities.manage && (
                <button
                  type="button"
                  className="ops-button-secondary"
                  onClick={() =>
                    ask({
                      path: `/schedules/${schedule.id}/${schedule.enabled ? "pause" : "resume"}`,
                      title: schedule.enabled
                        ? "Pause collection schedule"
                        : "Resume collection schedule",
                      description: `${schedule.enabled ? "Pause" : "Resume"} scheduling under methodology v${schedule.methodologyVersion} for ${schedule.calendar}.`,
                      submit: schedule.enabled
                        ? "Pause schedule"
                        : "Resume schedule",
                      success: schedule.enabled
                        ? "Collection schedule paused."
                        : "Collection schedule resumed.",
                    })
                  }
                >
                  {schedule.enabled ? "Pause schedule" : "Resume schedule"}
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="ops-muted">No collection schedules have been created.</p>
      )}
      {data.capabilities.manage && data.scheduleOptions.length > 0 && (
        <form className="collection-action-form" onSubmit={createSchedule}>
          <Field label="Approved methodology">
            <select name="methodologyVersionId" defaultValue="" required>
              <option value="">Choose a methodology</option>
              {data.scheduleOptions.map((option) => (
                <option value={option.id} key={option.id}>
                  {option.calendar} · v{option.methodologyVersion}
                </option>
              ))}
            </select>
          </Field>
          <button className="ops-button-secondary">Create schedule</button>
        </form>
      )}
    </section>
  );
}

export function Measures({ metrics }: { metrics: Metrics }) {
  return (
    <section
      id="collection-metrics"
      className="ops-panel collection-section"
      aria-labelledby="collection-metrics-heading"
    >
      <h2 id="collection-metrics-heading">Operational metrics</h2>
      <p className="ops-panel-description">
        Recent activity covers the last 24 hours. Queue and outbox totals show
        the current backlog.
      </p>
      <Values
        rows={[
          ["Queue depth", displayCount(metrics.queueDepth)],
          [
            "Oldest pending job",
            <Instant value={metrics.oldestPendingAt} key="pending" />,
          ],
          ["Oldest-job lag", duration(metrics.schedulingLagMs)],
          ["Collection attempts", displayCount(metrics.attempts24h)],
          ["Retries", displayCount(metrics.retries24h)],
          ["Successful jobs", displayCount(metrics.successful24h)],
          ["Failed or cancelled jobs", displayCount(metrics.failed24h)],
          ["Mean collection duration", duration(metrics.collectionDurationMs)],
          ["Outbox pending", displayCount(metrics.outboxPending)],
          ["Outbox failed", displayCount(metrics.outboxFailed)],
          [
            "Oldest outbox event",
            <Instant value={metrics.outboxOldestAt} key="oldest" />,
          ],
          [
            "Mean candidate preparation",
            duration(metrics.candidateGenerationDurationMs),
          ],
          [
            "Mean revalidation dispatch delay",
            duration(metrics.revalidationDelayMs),
          ],
        ]}
      />
    </section>
  );
}

export function RequestCollection({
  cycle,
  ask,
}: {
  cycle: Cycle | null;
  ask: Ask;
}) {
  function request(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const date = String(form.get("chartDate") ?? "");
    const recordingId = String(form.get("recordingId") ?? "").trim();
    ask({
      path: "/request",
      title: "Request a collection batch",
      description: `Queue eligible jobs for ${date}. The API checks the current window, recording permissions and provider status.`,
      submit: "Confirm collection request",
      success: "Eligible collection work requested.",
      body: { date, ...(recordingId ? { recordingId } : {}) },
    });
  }
  return (
    <Panel
      title="Request collection"
      description="Request an eligible recording or batch during an open collection window."
      className="collection-request"
    >
      <form className="collection-action-form" onSubmit={request}>
        <Field label="Chart date">
          <input
            name="chartDate"
            defaultValue={cycle?.chartDate ?? ""}
            type="date"
            required
          />
        </Field>
        <Field
          label="Recording ID"
          hint="Optional. Leave blank to request a batch."
        >
          <input
            name="recordingId"
            maxLength={36}
            pattern="[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}"
          />
        </Field>
        <button className="ops-button-secondary">
          Review collection request
        </button>
      </form>
      <Link href="/admin/intake" className="collection-text-link">
        Open manual intake
      </Link>
    </Panel>
  );
}
