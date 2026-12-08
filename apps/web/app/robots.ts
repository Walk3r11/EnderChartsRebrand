import type { MetadataRoute } from "next";
import { indexableOrigin } from "../lib/site-indexing";

export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  const origin = indexableOrigin();
  if (!origin) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/admin", "/api", "/search"],
    },
    sitemap: new URL("/sitemap.xml", origin).href,
  };
}
