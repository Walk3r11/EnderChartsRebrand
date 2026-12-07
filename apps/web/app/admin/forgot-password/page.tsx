import Link from "next/link";
import type { Metadata } from "next";
import { RecoveryRequestForm } from "./request-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Request a password reset" };

export default function ForgotPasswordPage() {
  return (
    <main className="ops-auth">
      <section className="ops-auth-card">
        <p className="ops-brand ops-brand-ink">EnderCharts</p>
        <h1>Request a password reset</h1>
        <p>Enter the email address associated with your operator account.</p>
        <RecoveryRequestForm />
        <Link className="ops-auth-back" href="/admin/login">
          Return to sign in
        </Link>
      </section>
    </main>
  );
}
