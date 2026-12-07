"use client";

import { useState, type FormEvent } from "react";
import { api, errorMessage } from "../_components/client";
import { Field, Notice } from "../_components/ui";

import { useHydrated } from "../_components/use-hydrated";

export function RecoveryRequestForm() {
  const hydrated = useHydrated();
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [problem, setProblem] = useState("");

  async function requestReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = new FormData(event.currentTarget).get("email");
    setPending(true);
    setProblem("");
    try {
      await api("/api/auth/request-password-reset", {
        method: "POST",
        body: { email },
      });
      setSent(true);
    } catch (exception) {
      setProblem(errorMessage(exception));
    } finally {
      setPending(false);
    }
  }

  if (sent)
    return (
      <Notice kind="success">
        If the address can receive reset mail, a link will be sent. Check your
        inbox and spam folder.
      </Notice>
    );

  return (
    <form
      method="post"
      className="ops-form"
      aria-busy={pending || !hydrated}
      onSubmit={(event) => void requestReset(event)}
    >
      {problem && <Notice kind="error">{problem}</Notice>}
      <Field label="Email address">
        <input
          name="email"
          disabled={!hydrated}
          autoComplete="username"
          type="email"
          required
          maxLength={254}
        />
      </Field>
      <button
        className="ops-button"
        type="submit"
        disabled={pending || !hydrated}
      >
        {pending ? "Requesting…" : "Send reset link"}
      </button>
    </form>
  );
}
