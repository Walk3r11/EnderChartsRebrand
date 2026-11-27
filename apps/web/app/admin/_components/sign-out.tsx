"use client";

import { useState } from "react";
import { api, errorMessage } from "./client";

export function SignOut({ className }: { className?: string }) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function signOut() {
    setError("");
    setPending(true);
    try {
      await api("/api/auth/sign-out", { method: "POST" });
      window.location.replace("/admin/login");
    } catch (exception) {
      setError(errorMessage(exception));
      setPending(false);
    }
  }

  return (
    <>
      <button
        className={className}
        type="button"
        disabled={pending}
        onClick={() => void signOut()}
      >
        {pending ? "Signing out…" : "Sign out"}
      </button>
      {error && (
        <p role="alert" className="ops-sign-out-error">
          {error}
        </p>
      )}
    </>
  );
}
