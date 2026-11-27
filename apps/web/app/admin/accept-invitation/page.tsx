import Link from "next/link";
import type { Metadata } from "next";
import { AcceptInvitation } from "./form";

export const metadata: Metadata = {
  title: "Accept operator invitation",
  referrer: "no-referrer",
};

export default function AcceptInvitationPage() {
  return (
    <main className="ops-auth">
      <section className="ops-auth-card">
        <p className="ops-brand ops-brand-ink">EnderCharts</p>
        <h1>Accept operator invitation</h1>
        <p>Set a password for your invited operator account.</p>
        <AcceptInvitation />
        <Link className="ops-auth-back" href="/admin/login">
          Go to operator sign in
        </Link>
      </section>
    </main>
  );
}
