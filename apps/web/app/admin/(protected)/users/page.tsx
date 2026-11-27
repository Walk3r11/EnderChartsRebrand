"use client";

import { useState, type FormEvent } from "react";
import {
  Messages,
  useMutation,
  value,
  type Paged,
} from "../../_components/catalogue";
import {
  AdminTitle,
  Field,
  Notice,
  Panel,
  Status,
  useAdmin,
  useResource,
} from "../../_components/ui";

const roles = [
  ["user", "Registered user"],
  ["artist", "Artist"],
  ["moderator", "Moderator"],
  ["administrator", "Administrator"],
  ["super_administrator", "Super administrator"],
] as const;
const grants = [
  ["charts.publish", "Publish chart editions"],
  ["charts.correct", "Publish historical corrections"],
] as const;

type Account = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  disabledAt: string | null;
  createdAt: string;
  roles: string[];
  grants: string[];
};

type Invitation = {
  id: string;
  email: string;
  name: string;
  role: string;
  createdAt: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
};

function AccountAccess({
  account,
  refresh,
}: {
  account: Account;
  refresh: () => void;
}) {
  const { user, can } = useAdmin();
  const mutation = useMutation();
  const [selected, setSelected] = useState(
    account.roles.length ? account.roles : ["user"],
  );
  const [permission, setPermission] = useState(account.grants);
  const [confirm, setConfirm] = useState(false);
  const own = account.id === user.id;
  const endpoint = `/api/v1/admin/users/${encodeURIComponent(account.id)}`;
  const privileged =
    selected.includes("administrator") ||
    selected.includes("super_administrator");

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void mutation.mutate(
      `${endpoint}/roles`,
      "PUT",
      {
        roles: selected,
        grants: privileged ? permission : [],
      },
      "Access settings saved. The affected account must sign in again after any change.",
      refresh,
    );
  }

  return (
    <Panel title={account.name}>
      <p className="ops-muted">{account.email}</p>
      <div className="ops-actions ops-divider-pad">
        <Status tone={account.emailVerified ? "good" : "warning"}>
          {account.emailVerified ? "Verified email" : "Email pending"}
        </Status>
        <Status tone={account.disabledAt ? "danger" : "good"}>
          {account.disabledAt ? "Disabled" : "Enabled"}
        </Status>
      </div>
      <div className="ops-form ops-divider-pad">
        <Messages {...mutation} />
        {own && (
          <Notice>
            Your own access settings are shown here. Changes to your account
            require another authorized super administrator.
          </Notice>
        )}
        {can("roles.manage") && !own ? (
          <form
            className="ops-form"
            onSubmit={save}
            aria-busy={mutation.pending}
          >
            <fieldset className="ops-fieldset">
              <legend>Account roles</legend>
              {roles.map(([key, label]) => (
                <label key={key} className="ops-check">
                  <input
                    type="checkbox"
                    checked={selected.includes(key)}
                    disabled={
                      (key === "administrator" ||
                        key === "super_administrator") &&
                      (!account.emailVerified || Boolean(account.disabledAt)) &&
                      !selected.includes(key)
                    }
                    onChange={(event) =>
                      setSelected(
                        event.target.checked
                          ? [...selected, key]
                          : selected.filter((role) => role !== key),
                      )
                    }
                  />
                  {label}
                </label>
              ))}
            </fieldset>
            <fieldset className="ops-fieldset" disabled={!privileged}>
              <legend>Explicit chart permissions</legend>
              {grants.map(([key, label]) => (
                <label key={key} className="ops-check">
                  <input
                    type="checkbox"
                    checked={privileged && permission.includes(key)}
                    onChange={(event) =>
                      setPermission(
                        event.target.checked
                          ? [...permission, key]
                          : permission.filter((grant) => grant !== key),
                      )
                    }
                  />
                  {label}
                </label>
              ))}
            </fieldset>
            <button
              className="ops-button"
              type="submit"
              disabled={mutation.pending || !selected.length}
            >
              Save roles and permissions
            </button>
          </form>
        ) : (
          <p className="ops-muted">
            Assigned roles ·{" "}
            {account.roles
              .map((role) => roles.find(([key]) => key === role)?.[1] ?? role)
              .join(", ") || "Registered user"}
          </p>
        )}
        {can("users.manage") && !own && (
          <div className="ops-actions">
            {!confirm ? (
              <button
                type="button"
                className={
                  account.disabledAt
                    ? "ops-button-secondary"
                    : "ops-button-danger"
                }
                disabled={mutation.pending}
                onClick={() => setConfirm(true)}
              >
                {account.disabledAt ? "Enable account" : "Disable account"}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className={
                    account.disabledAt ? "ops-button" : "ops-button-danger"
                  }
                  disabled={mutation.pending}
                  onClick={() => {
                    void mutation.mutate(
                      endpoint,
                      "PATCH",
                      { disabled: !account.disabledAt },
                      account.disabledAt
                        ? "Account enabled."
                        : "Account disabled and sessions revoked.",
                      refresh,
                    );
                    setConfirm(false);
                  }}
                >
                  {account.disabledAt
                    ? "Confirm enable"
                    : "Confirm disable and revoke sessions"}
                </button>
                <button
                  type="button"
                  className="ops-button-secondary"
                  onClick={() => setConfirm(false)}
                >
                  Cancel
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}

function OperatorInvitations() {
  const { can } = useAdmin();
  const endpoint = "/api/v1/admin/users/invitations";
  const { data, error, loading, reload } = useResource<{
    items: Invitation[];
    enabled: boolean;
  }>(endpoint);
  const mutation = useMutation();

  function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    void mutation.mutate<{ expiresAt: string }>(
      endpoint,
      "POST",
      {
        name: value(form, "name"),
        email: value(form, "email"),
        role: value(form, "role"),
      },
      "Invitation issued through the configured private delivery channel.",
      () => {
        element.reset();
        reload();
      },
    );
  }

  return (
    <Panel
      title="Operator invitations"
      description="Invite a moderator or administrator. Explicit publication and correction grants are assigned separately after acceptance."
    >
      {loading && <Notice>Loading invitation records…</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      {data && !data.enabled && (
        <Notice kind="warning">
          Invitation delivery is unavailable in this environment.
        </Notice>
      )}
      {data?.enabled && can("users.manage") && (
        <form
          className="ops-form"
          onSubmit={invite}
          aria-busy={mutation.pending}
        >
          <Messages {...mutation} />
          <div className="ops-form-row">
            <Field label="Operator name">
              <input name="name" required maxLength={120} />
            </Field>
            <Field
              label="Invited email address"
              hint="Use a fictional .test address for private local delivery."
            >
              <input name="email" type="email" required maxLength={254} />
            </Field>
            <Field label="Initial role">
              <select name="role">
                <option value="moderator">Moderator</option>
                <option value="administrator">Administrator</option>
              </select>
            </Field>
          </div>
          <button
            className="ops-button"
            type="submit"
            disabled={mutation.pending}
          >
            Send invitation
          </button>
        </form>
      )}
      {data?.items.length ? (
        <div className="ops-table-wrap ops-divider-pad">
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Recipient</th>
                <th scope="col">Role</th>
                <th scope="col">Status</th>
                <th scope="col">Expires (UTC)</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.id}>
                  <td>
                    {item.name}
                    <br />
                    <span className="ops-muted">{item.email}</span>
                  </td>
                  <td>
                    {roles.find(([role]) => role === item.role)?.[1] ??
                      item.role}
                  </td>
                  <td>
                    <Status
                      tone={
                        item.acceptedAt
                          ? "good"
                          : item.revokedAt
                            ? "danger"
                            : "neutral"
                      }
                    >
                      {item.acceptedAt
                        ? "Accepted"
                        : item.revokedAt
                          ? "Revoked"
                          : "Issued"}
                    </Status>
                  </td>
                  <td>
                    <time dateTime={item.expiresAt}>
                      {item.expiresAt.slice(0, 16).replace("T", " ")}
                    </time>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        data && (
          <p className="ops-muted ops-divider-pad">
            There are no recorded invitations.
          </p>
        )
      )}
    </Panel>
  );
}

export default function UsersPage() {
  const { can } = useAdmin();
  const allowed = can("users.read");
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const accounts = useResource<Paged<Account>>(
    allowed ? `/api/v1/admin/users?limit=15&offset=${offset}` : null,
  );
  const selectedAccount = accounts.data?.items.find(
    (item) => item.id === selected,
  );

  return (
    <>
      <AdminTitle
        title="Users & access"
        description="Inspect operator accounts, issue invitations, and manage access."
      />
      {!allowed ? (
        <Notice kind="error">
          This account cannot inspect operator accounts.
        </Notice>
      ) : (
        <>
          <div className="ops-grid">
            <Panel title="Accounts">
              {accounts.loading && <Notice>Loading accounts…</Notice>}
              {accounts.error && <Notice kind="error">{accounts.error}</Notice>}
              {accounts.data?.items.length ? (
                <div className="ops-table-wrap">
                  <table className="ops-table">
                    <thead>
                      <tr>
                        <th scope="col">Account</th>
                        <th scope="col">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {accounts.data.items.map((account) => (
                        <tr key={account.id}>
                          <td>
                            <button
                              className="ops-link"
                              type="button"
                              aria-pressed={selected === account.id}
                              onClick={() => setSelected(account.id)}
                            >
                              {account.name}
                            </button>
                            <br />
                            <span className="ops-muted">{account.email}</span>
                          </td>
                          <td>
                            <Status
                              tone={
                                account.disabledAt
                                  ? "danger"
                                  : account.emailVerified
                                    ? "good"
                                    : "warning"
                              }
                            >
                              {account.disabledAt
                                ? "Disabled"
                                : account.emailVerified
                                  ? "Verified"
                                  : "Unverified"}
                            </Status>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <nav className="ops-pager" aria-label="Accounts pagination">
                    <button
                      className="ops-button-secondary"
                      type="button"
                      disabled={offset === 0}
                      onClick={() => {
                        setSelected(null);
                        setOffset(Math.max(0, offset - 15));
                      }}
                    >
                      Previous
                    </button>
                    <button
                      className="ops-button-secondary"
                      type="button"
                      disabled={accounts.data.nextOffset === null}
                      onClick={() => {
                        const next = accounts.data?.nextOffset;
                        if (next != null) {
                          setSelected(null);
                          setOffset(next);
                        }
                      }}
                    >
                      Next
                    </button>
                  </nav>
                </div>
              ) : (
                accounts.data && (
                  <p className="ops-muted">No accounts on this page.</p>
                )
              )}
            </Panel>
            {selectedAccount ? (
              <AccountAccess
                key={selectedAccount.id}
                account={selectedAccount}
                refresh={accounts.reload}
              />
            ) : (
              <Panel title="Account details">
                <p className="ops-muted">
                  Select an account to inspect its roles and permissions.
                </p>
              </Panel>
            )}
          </div>
          <div className="ops-stack">
            <OperatorInvitations />
          </div>
        </>
      )}
    </>
  );
}
