import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./admin.css";
import "./workflows.css";

export const metadata: Metadata = {
  title: {
    default: "EnderCharts Administration",
    template: "%s | EnderCharts Administration",
  },
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: { children: ReactNode }) {
  return <div className="ops">{children}</div>;
}
