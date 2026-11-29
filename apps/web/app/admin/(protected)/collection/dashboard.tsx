"use client";

import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import { api, errorMessage } from "../../_components/client";
import {
  AdminTitle,
  Notice,
  useAdmin,
  useResource,
} from "../../_components/ui";
import { JobMonitor } from "./jobs";
import { ArtistEnrollments } from "./enrollments";
import { collectionApi, type Action, type Overview } from "./model";
import {
  Cycles,
  Measures,
  Providers,
  RequestCollection,
  Schedules,
} from "./overview";

function ConfirmAction({
  action,
  dismiss,
  complete,
}: {
  action: Action;
  dismiss: () => void;
  complete: (message: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => {
      if (node?.open) node.close();
    };
  }, []);

  function cancel() {
    dialog.current?.close();
    dismiss();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api(`${collectionApi}${action.path}`, {
        method: "POST",
        body: { ...action.body, confirmed: true },
      });
      dialog.current?.close();
      complete(action.success);
    } catch (issue) {
      setError(errorMessage(issue));
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="collection-dialog"
      aria-labelledby="collection-dialog-title"
      aria-describedby="collection-dialog-description"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) cancel();
      }}
    >
      <form className="ops-form" onSubmit={submit}>
        <h2 id="collection-dialog-title">{action.title}</h2>
        <p id="collection-dialog-description">{action.description}</p>
        {error && <Notice kind="error">{error}</Notice>}
        <div className="ops-actions">
          <button
            className="ops-button-secondary"
            type="button"
            disabled={busy}
            onClick={cancel}
          >
            Go back
          </button>
          <button className="ops-button" disabled={busy}>
            {busy ? "Submitting…" : action.submit}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function CollectionDashboard() {
  const { can } = useAdmin();
  const allowed = can("collection.read");
  const overview = useResource<Overview>(allowed ? collectionApi : null);
  const [refresh, setRefresh] = useState(0);
  const [action, setAction] = useState<Action | null>(null);
  const [notice, setNotice] = useState("");
  const data = overview.data;

  function reload() {
    overview.reload();
    setRefresh((previous) => previous + 1);
  }
  function complete(message: string) {
    setAction(null);
    setNotice(message);
    reload();
  }

  return (
    <div className="collection-dashboard">
      <AdminTitle
        title="Collection & jobs"
        description="Monitor recording coverage, worker jobs and chart candidate preparation."
        action={
          allowed && (
            <button
              type="button"
              className="ops-button-secondary"
              onClick={reload}
              disabled={overview.loading}
            >
              Refresh
            </button>
          )
        }
      />
      {!allowed && (
        <Notice kind="error">
          You do not have permission to inspect collection jobs.
        </Notice>
      )}
      {overview.loading && !data && (
        <Notice>Loading collection overview…</Notice>
      )}
      {overview.error && <Notice kind="error">{overview.error}</Notice>}
      {notice && <Notice kind="success">{notice}</Notice>}
      {data && (
        <>
          {data.dataset === "fixture" ? (
            <div className="collection-fixture">
              <strong>Fictional collection fixture</strong>
              <span>
                Provider responses and request measurements are simulated.
              </span>
            </div>
          ) : (
            <div className="collection-fixture">
              <strong>External automation is inactive</strong>
              <span>
                Artist links can be saved while provider access and data-use
                approval are pending.
              </span>
            </div>
          )}
          <nav className="collection-jumps" aria-label="Collection sections">
            <a href="#collection-enrollments">Enroll artists</a>
            <a href="#collection-cycles">Cycles</a>
            <a href="#collection-jobs">Jobs</a>
            <a href="#collection-providers">Providers</a>
            <a href="#collection-schedules">Schedules</a>
            <a href="#collection-metrics">Metrics</a>
          </nav>
          <ArtistEnrollments
            writable={can("collection.manage")}
            refresh={refresh}
          />
          <Cycles data={data} />
        </>
      )}
      {allowed && (
        <Suspense fallback={<Notice>Loading job monitor…</Notice>}>
          <JobMonitor
            ask={setAction}
            writable={data?.capabilities.manage ?? false}
            refresh={refresh}
          />
        </Suspense>
      )}
      {data && (
        <>
          {data.capabilities.manage && (
            <RequestCollection cycle={data.current} ask={setAction} />
          )}
          <Providers data={data} ask={setAction} />
          <Schedules data={data} ask={setAction} />
          <Measures metrics={data.metrics} />
        </>
      )}
      {action && (
        <ConfirmAction
          action={action}
          dismiss={() => setAction(null)}
          complete={complete}
        />
      )}
    </div>
  );
}
