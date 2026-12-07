"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, errorMessage } from "../_components/client";
import { Field, Notice } from "../_components/ui";

export function AcceptInvitation() {
  const token = useRef<string | null>(null);
  const [eligible, setEligible] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [accepted, setAccepted] = useState(false);

  useEffect(() => {
    token.current ??=
      new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
    if (window.location.hash)
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname + window.location.search,
      );
    const usable = token.current.length > 0 && token.current.length <= 256;
    const update = window.setTimeout(() => setEligible(usable), 0);
    return () => window.clearTimeout(update);
  }, []);

  async function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const password = values.get("password");
    if (
      !token.current ||
      typeof password !== "string" ||
      password !== values.get("confirmPassword")
    ) {
      setError("Enter matching passwords.");
      return;
    }
    setError("");
    setPending(true);
    try {
      await api("/api/v1/invitations/accept", {
        method: "POST",
        body: { token: token.current, password },
      });
      token.current = null;
      form.reset();
      setAccepted(true);
    } catch (exception) {
      setError(errorMessage(exception));
    } finally {
      setPending(false);
    }
  }

  if (accepted)
    return (
      <Notice kind="success">
        Invitation accepted. Sign in with your invited email address.
      </Notice>
    );
  if (eligible === null) return <Notice>Checking invitation…</Notice>;
  if (!eligible)
    return (
      <Notice kind="error">
        The invitation link is missing or invalid. Ask the operator who invited
        you for a new link.
      </Notice>
    );

  return (
    <form
      method="post"
      className="ops-form"
      aria-busy={pending}
      onSubmit={(event) => void accept(event)}
    >
      {error && <Notice kind="error">{error}</Notice>}
      <Field label="New password" hint="Use at least 12 characters.">
        <input
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          maxLength={128}
        />
      </Field>
      <Field label="Repeat password">
        <input
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          maxLength={128}
        />
      </Field>
      <button className="ops-button" type="submit" disabled={pending}>
        {pending ? "Accepting…" : "Accept invitation"}
      </button>
    </form>
  );
}
