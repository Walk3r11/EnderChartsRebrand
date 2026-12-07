import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { operatorSession } from "../_components/session";
import { SignOut } from "../_components/sign-out";
import { StaffChallenge } from "./challenge";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Verify operator sign in",
  referrer: "no-referrer",
};

export default async function VerifyOperatorPage() {
  const session = await operatorSession();
  if (session.state === "operator") redirect("/admin");
  if (session.state === "guest" || session.state === "forbidden")
    redirect("/admin/login");

  return (
    <main className="ops-auth">
      <section className="ops-auth-card">
        <p className="ops-brand ops-brand-ink">EnderCharts</p>
        <h1>Verify operator sign in</h1>
        {session.state === "challenge" ? (
          session.staff.enrolled ? (
            <StaffChallenge />
          ) : (
            <p>
              Contact your system operator to enroll an authenticator. Your
              account needs an enrolled authenticator before you can continue.
            </p>
          )
        ) : (
          <p>
            Verification is temporarily unavailable. Reload this page or return
            to sign in.
          </p>
        )}
        <div className="ops-actions ops-stack">
          {session.state === "challenge" ? (
            <SignOut className="ops-button-secondary" />
          ) : (
            <Link href="/admin/login" className="ops-button-secondary">
              Return to sign in
            </Link>
          )}
        </div>
      </section>
    </main>
  );
}
