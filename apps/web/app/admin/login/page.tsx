import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { operatorSession } from "../_components/session";
import { LoginForm } from "./form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Operator sign in" };

export default async function AdminLoginPage() {
  const session = await operatorSession();
  if (session.state === "operator") redirect("/admin");

  return (
    <main className="ops-auth">
      <section className="ops-auth-card">
        <p className="ops-brand ops-brand-ink">
          <span className="ops-brand-mark" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          EnderCharts
        </p>
        <h1>Operator sign in</h1>
        <p>
          Use your verified operator account to manage the catalogue and charts.
        </p>
        <LoginForm />
        <Link className="ops-auth-back" href="/">
          Return to public site
        </Link>
      </section>
    </main>
  );
}
