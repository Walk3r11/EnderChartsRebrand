"use client";

import {
  createContext,
  useContext,
  useEffect,
  useReducer,
  useState,
  type ReactNode,
} from "react";

import { api, errorMessage, type AdminUser } from "./client";

const UserContext = createContext<AdminUser | null>(null);

export function AdminProvider({
  user,
  children,
}: {
  user: AdminUser;
  children: ReactNode;
}) {
  return <UserContext.Provider value={user}>{children}</UserContext.Provider>;
}

export function useAdmin() {
  const user = useContext(UserContext);
  if (!user) throw new Error("The administrator session is unavailable.");
  return {
    user,
    can: (permission: string) => user.permissions.includes(permission),
  };
}

export function AdminTitle({
  title,
  description,
  action,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <header className="ops-page-title">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {action}
    </header>
  );
}

export function Panel({
  title,
  description,
  children,
  className,
}: {
  title?: string;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={["ops-panel", className].filter(Boolean).join(" ")}>
      {title && <h2>{title}</h2>}
      {description && <p className="ops-panel-description">{description}</p>}
      {children}
    </section>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className="ops-field">
      <span>{label}</span>
      {children}
      {hint && <span className="ops-field-hint">{hint}</span>}
    </label>
  );
}

export function Notice({
  children,
  kind = "info",
}: {
  children: ReactNode;
  kind?: "info" | "error" | "success" | "warning";
}) {
  return (
    <div
      className={`ops-notice ops-notice-${kind}`}
      role={kind === "error" ? "alert" : "status"}
    >
      {children}
    </div>
  );
}

export function Status({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "good" | "warning" | "danger";
}) {
  return <span className={`ops-status ops-status-${tone}`}>{children}</span>;
}

type Resource<T> = { data: T; error: null } | { data: null; error: string };

export function useResource<T>(path: string | null) {
  const [revision, reload] = useReducer((value: number) => value + 1, 0);
  const [result, setResult] = useState<{
    path: string;
    revision: number;
    value: Resource<T>;
  } | null>(null);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    void api<T>(path, { signal: controller.signal }).then(
      (data) => {
        if (!controller.signal.aborted)
          setResult({ path, revision, value: { data, error: null } });
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setResult({
            path,
            revision,
            value: { data: null, error: errorMessage(error) },
          });
      },
    );
    return () => controller.abort();
  }, [path, revision]);

  const current = result?.path === path ? result.value : null;
  return {
    data: current?.data ?? null,
    error: current?.error ?? null,
    loading: path !== null && (!current || result?.revision !== revision),
    reload,
  };
}

export function displayCount(count: string | number | null | undefined) {
  if (count == null) return "—";
  return typeof count === "string" && /^\d+$/.test(count)
    ? new Intl.NumberFormat("en").format(BigInt(count))
    : new Intl.NumberFormat("en").format(Number(count));
}
