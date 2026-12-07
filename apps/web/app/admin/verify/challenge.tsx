"use client";

import { StaffCodeForm } from "../_components/staff-code";

export function StaffChallenge() {
  return <StaffCodeForm onVerified={() => window.location.replace("/admin")} />;
}
