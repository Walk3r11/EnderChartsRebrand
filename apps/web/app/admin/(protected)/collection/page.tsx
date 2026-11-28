import type { Metadata } from "next";
import { CollectionDashboard } from "./dashboard";
import "./collection.css";

export const metadata: Metadata = { title: "Collection & jobs" };

export default function CollectionPage() {
  return <CollectionDashboard />;
}
