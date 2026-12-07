import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { operatorSession } from "../_components/session";
import { SignOut } from "../_components/sign-out";
import { AdminShell } from "../_components/shell";

export const dynamic = "force-dynamic";

export default async function ProtectedLayout({
  children,
}: {
  children: ReactNode;
}) {
  const session = await operatorSession();
  if (session.state === "guest") redirect("/admin/login");
  if (session.state === "challenge") redirect("/admin/verify");
  if (session.state !== "operator") {
    return (
      <main className="ops-auth">
        <section className="ops-auth-card">
          <p className="ops-brand ops-brand-ink">EnderCharts</p>
          <h1>
            {session.state === "forbidden"
              ? "Access denied"
              : "Administration unavailable"}
          </h1>
          <p>
            {session.state === "forbidden"
              ? "This account does not have operator access."
              : "The administration service could not verify your session. Try again shortly."}
          </p>
          <div className="ops-actions">
            {session.state === "forbidden" ? (
              <SignOut className="ops-button" />
            ) : (
              <Link href="/admin" className="ops-button">
                Try again
              </Link>
            )}
            <Link href="/" className="ops-button-secondary">
              Public site
            </Link>
          </div>
        </section>
      </main>
    );
  }
  return <AdminShell user={session.user}>{children}</AdminShell>;
}
