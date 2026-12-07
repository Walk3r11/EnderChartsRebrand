"use client";

import { useRef, useState } from "react";
import { api, errorMessage } from "../../_components/client";
import { StaffCodeForm } from "../../_components/staff-code";
import {
  staffStatusPath,
  type StaffStatus,
} from "../../_components/staff-status";
import {
  AdminTitle,
  Notice,
  Panel,
  Status,
  useResource,
} from "../../_components/ui";

type Session = {
  id: string;
  createdAt: string;
  expiresAt: string;
  current: boolean;
};

function VerificationSettings() {
  const { data, error, loading, reload } =
    useResource<StaffStatus>(staffStatusPath);
  const [completed, setCompleted] = useState(false);

  return (
    <Panel title="Staff verification">
      {error && <Notice kind="error">{error}</Notice>}
      {loading && <Notice>Checking verification status…</Notice>}
      {completed && (
        <Notice kind="success">Identity verified for sensitive actions.</Notice>
      )}
      {data &&
        (data.required ? (
          data.enrolled ? (
            <>
              <p className="ops-muted">
                {data.recent
                  ? "Your verification is current for sensitive actions."
                  : "Verify again before making sensitive changes."}
              </p>
              <details className="ops-details ops-stack">
                <summary>Refresh verification</summary>
                <StaffCodeForm
                  onVerified={() => {
                    setCompleted(true);
                    reload();
                  }}
                />
              </details>
            </>
          ) : (
            <Notice kind="warning">
              Contact your system operator to enroll an authenticator.
            </Notice>
          )
        ) : (
          <p className="ops-muted">
            Staff verification is disabled in this environment.
          </p>
        ))}
    </Panel>
  );
}

function sessionDate(iso: string) {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(iso));
}

function Sessions() {
  const endpoint = "/api/v1/me/sessions";
  const sessions = useResource<{ items: Session[] }>(endpoint);
  const heading = useRef<HTMLHeadingElement>(null);
  const [confirm, setConfirm] = useState<"all" | Session | null>(null);
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState(false);
  const [problem, setProblem] = useState("");

  async function revoke() {
    if (!confirm) return;
    setBusy(true);
    setProblem("");
    setSuccess(false);
    try {
      if (confirm === "all") {
        await api(endpoint + "/revoke", { method: "POST" });
        window.location.replace("/admin/login");
        return;
      }
      await api(`${endpoint}/${encodeURIComponent(confirm.id)}`, {
        method: "DELETE",
      });
      setConfirm(null);
      setSuccess(true);
      sessions.reload();
      heading.current?.focus();
    } catch (exception) {
      setProblem(errorMessage(exception));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel>
      <h2 ref={heading} tabIndex={-1}>
        Active sessions
      </h2>
      <p className="ops-muted">
        Times are in UTC. Revoke a sign-in you no longer need or sign out
        everywhere.
      </p>
      {sessions.loading && <Notice>Loading sessions…</Notice>}
      {sessions.error && <Notice kind="error">{sessions.error}</Notice>}
      {problem && <Notice kind="error">{problem}</Notice>}
      {success && <Notice kind="success">Session revoked.</Notice>}
      {sessions.data &&
        (sessions.data.items.length > 0 ? (
          <div className="ops-table-wrap">
            <table className="ops-table">
              <thead>
                <tr>
                  <th scope="col">Session</th>
                  <th scope="col">Signed in</th>
                  <th scope="col">Expires</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {sessions.data.items.map((session) => (
                  <tr key={session.id}>
                    <td>
                      {session.current ? (
                        <Status tone="good">This browser</Status>
                      ) : (
                        "Another sign-in"
                      )}
                    </td>
                    <td>
                      <time dateTime={session.createdAt}>
                        {sessionDate(session.createdAt)}
                      </time>
                    </td>
                    <td>
                      <time dateTime={session.expiresAt}>
                        {sessionDate(session.expiresAt)}
                      </time>
                    </td>
                    <td>
                      {!session.current && (
                        <button
                          type="button"
                          className="ops-button-secondary"
                          disabled={busy || confirm !== null}
                          aria-label={`Revoke session from ${sessionDate(session.createdAt)} UTC`}
                          onClick={() => setConfirm(session)}
                        >
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="ops-muted">No active sessions returned.</p>
        ))}
      {sessions.data && confirm === null && (
        <button
          className="ops-button-danger ops-stack"
          type="button"
          onClick={() => setConfirm("all")}
        >
          Sign out everywhere
        </button>
      )}
      {confirm && (
        <div className="ops-form ops-stack">
          <Notice kind="warning">
            {confirm === "all"
              ? "Sign out this browser and revoke all other sessions?"
              : "Revoke the selected sign-in?"}
          </Notice>
          <div className="ops-actions">
            <button
              className="ops-button-danger"
              type="button"
              disabled={busy}
              onClick={() => void revoke()}
            >
              {busy
                ? "Revoking…"
                : confirm === "all"
                  ? "Confirm sign out everywhere"
                  : "Confirm revocation"}
            </button>
            <button
              className="ops-button-secondary"
              type="button"
              disabled={busy}
              onClick={() => setConfirm(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </Panel>
  );
}

export default function AccountSecurityPage() {
  return (
    <>
      <AdminTitle
        title="Account security"
        description="Manage staff verification and revoke active sign-ins."
      />
      <VerificationSettings />
      <Sessions />
    </>
  );
}
