"use client";

import { useState, type FormEvent } from "react";
import { api, ApiError, errorMessage } from "../_components/client";
import { Field, Notice } from "../_components/ui";

export function LoginForm() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    setPending(true);
    try {
      await api("/api/auth/sign-in/email", {
        method: "POST",
        body: { email: form.get("email"), password: form.get("password") },
      });
      window.location.assign("/admin");
    } catch (exception) {
      setPending(false);
      setError(
        exception instanceof ApiError && [400, 401].includes(exception.status)
          ? "Email or password is incorrect."
          : errorMessage(exception),
      );
    }
  }

  return (
    <form
      className="ops-form"
      onSubmit={(event) => void login(event)}
      aria-busy={pending}
    >
      {error && <Notice kind="error">{error}</Notice>}
      <Field label="Email address">
        <input
          name="email"
          autoComplete="username"
          type="email"
          required
          maxLength={254}
        />
      </Field>
      <Field label="Password">
        <input
          name="password"
          autoComplete="current-password"
          type="password"
          required
          maxLength={128}
        />
      </Field>
      <button className="ops-button" type="submit" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
