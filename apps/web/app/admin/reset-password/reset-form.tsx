"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { api, ApiError, errorMessage } from "../_components/client";
import { Field, Notice } from "../_components/ui";

export function ResetPasswordForm() {
  const token = useRef<string | null>(null);
  const confirmation = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<
    "checking" | "ready" | "invalid" | "saved"
  >("checking");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");
  const confirmationHint = useId();

  useEffect(() => {
    if (token.current === null) {
      const values = new URLSearchParams(window.location.hash.slice(1)).getAll(
        "token",
      );
      const candidate = values.length === 1 ? values[0] : null;
      token.current =
        candidate && /^[A-Za-z0-9_-]{12,256}$/.test(candidate) ? candidate : "";
    }
    if (window.location.search || window.location.hash)
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname,
      );
    const usable = Boolean(token.current);
    const timer = window.setTimeout(() => {
      setState(usable ? "ready" : "invalid");
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  async function reset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const newPassword = fields.get("newPassword");
    if (!token.current || typeof newPassword !== "string") return;
    if (newPassword !== fields.get("repeatPassword")) {
      setProblem("Enter the same password in both fields.");
      confirmation.current?.focus();
      return;
    }

    setPending(true);
    setProblem("");
    try {
      await api("/api/auth/reset-password", {
        method: "POST",
        body: { token: token.current, newPassword },
      });
      token.current = "";
      form.reset();
      setState("saved");
    } catch (exception) {
      if (
        exception instanceof ApiError &&
        [400, 401, 403, 404, 409].includes(exception.status)
      ) {
        token.current = "";
        form.reset();
        setState("invalid");
      } else {
        setProblem(errorMessage(exception));
      }
    } finally {
      setPending(false);
    }
  }

  if (state === "saved")
    return (
      <Notice kind="success">
        Password updated and prior sessions revoked. Sign in with your new
        password.
      </Notice>
    );
  if (state === "checking") return <Notice>Checking the reset link…</Notice>;
  if (state === "invalid")
    return (
      <>
        <Notice kind="error">
          This reset link is missing, expired, or already used.
        </Notice>
        <Link
          className="ops-button-secondary ops-stack"
          href="/admin/forgot-password"
        >
          Request another reset link
        </Link>
      </>
    );

  return (
    <form
      method="post"
      className="ops-form"
      aria-busy={pending}
      onSubmit={(event) => void reset(event)}
    >
      {problem && <Notice kind="error">{problem}</Notice>}
      <Field label="New password">
        <input
          name="newPassword"
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          maxLength={128}
          aria-describedby={confirmationHint}
        />
      </Field>
      <p className="ops-muted" id={confirmationHint}>
        Use at least 12 characters.
      </p>
      <Field label="Repeat password">
        <input
          ref={confirmation}
          name="repeatPassword"
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          maxLength={128}
          aria-invalid={
            problem === "Enter the same password in both fields."
              ? true
              : undefined
          }
        />
      </Field>
      <button className="ops-button" type="submit" disabled={pending}>
        {pending ? "Updating…" : "Update password"}
      </button>
    </form>
  );
}
