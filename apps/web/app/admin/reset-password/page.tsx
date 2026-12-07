import Link from "next/link";
import type { Metadata } from "next";
import { ResetPasswordForm } from "./reset-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Reset your password",
  referrer: "no-referrer",
};

export default function ResetPasswordPage() {
  return (
    <main className="ops-auth">
      <section className="ops-auth-card">
        <p className="ops-brand ops-brand-ink">EnderCharts</p>
        <h1>Reset your password</h1>
        <p>Choose a new password for your operator account.</p>
        <ResetPasswordForm />
        <Link className="ops-auth-back" href="/admin/login">
          Return to sign in
        </Link>
      </section>
    </main>
  );
}
