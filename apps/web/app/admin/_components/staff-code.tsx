"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { api, ApiError, errorMessage } from "./client";
import { stepUpRequired } from "./staff-status";
import { Field, Notice } from "./ui";

import { useHydrated } from "./use-hydrated";

export function StaffCodeForm({ onVerified }: { onVerified: () => void }) {
  const hydrated = useHydrated();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");
  const description = useId();

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const code = new FormData(form).get("code");
    setProblem("");
    setPending(true);
    try {
      await api("/api/auth/staff/verify", {
        method: "POST",
        body: { code: typeof code === "string" ? code.trim() : "" },
      });
      form.reset();
      onVerified();
    } catch (exception) {
      setProblem(
        exception instanceof ApiError &&
          [400, 401, 403].includes(exception.status)
          ? "That code could not be verified. Try a fresh authenticator code or an unused recovery code."
          : errorMessage(exception),
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      method="post"
      className="ops-form"
      onSubmit={(event) => void verify(event)}
      aria-busy={pending || !hydrated}
    >
      {problem && <Notice kind="error">{problem}</Notice>}
      <p id={description} className="ops-muted">
        Use the six-digit code from your authenticator or an unused recovery
        code.
      </p>
      <Field label="Verification code">
        <input
          name="code"
          disabled={!hydrated}
          autoComplete="one-time-code"
          autoCapitalize="none"
          spellCheck={false}
          required
          maxLength={128}
          aria-describedby={description}
          aria-invalid={problem ? true : undefined}
        />
      </Field>
      <button
        className="ops-button"
        type="submit"
        disabled={pending || !hydrated}
      >
        {pending ? "Verifying…" : "Verify identity"}
      </button>
    </form>
  );
}

export function StepUpDialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [verified, setVerified] = useState(false);

  useEffect(() => {
    function open() {
      if (dialog.current?.open === false) {
        setVerified(false);
        dialog.current.showModal();
      }
    }

    window.addEventListener(stepUpRequired, open);
    return () => window.removeEventListener(stepUpRequired, open);
  }, []);

  return (
    <dialog
      className="ops-security-dialog"
      ref={dialog}
      aria-labelledby={title}
    >
      <h2 id={title}>Verify your identity</h2>
      {verified ? (
        <Notice kind="success">
          Identity verified. Close this dialog and repeat the action you
          reviewed.
        </Notice>
      ) : (
        <>
          <p>
            A current verification is required for this action. Your changes are
            still here for review.
          </p>
          <StaffCodeForm onVerified={() => setVerified(true)} />
        </>
      )}
      <form method="dialog" className="ops-actions">
        <button type="submit" className="ops-button-secondary">
          {verified ? "Close" : "Cancel"}
        </button>
      </form>
    </dialog>
  );
}
