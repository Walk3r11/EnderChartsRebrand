import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const development = process.env.NODE_ENV === "development";
const documentPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${development ? " 'unsafe-eval'" : ""}`,
  "script-src-attr 'none'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  `connect-src 'self'${development ? " ws://127.0.0.1:* ws://localhost:*" : ""}`,
  "object-src 'none'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join("; ");

/** @type {import("next").NextConfig} */
const config = {
  output: "standalone",
  agentRules: false,
  // Auth callbacks may contain tokens in their URL. The dev script also suppresses internal file traces.
  logging: false,
  outputFileTracingRoot: root,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/((?!api(?:/|$)|_next(?:/|$)|health(?:/|$)).*)",
        headers: [
          { key: "Content-Security-Policy", value: documentPolicy },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
      {
        source: "/admin/:page(reset-password|accept-invitation)",
        headers: [
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
  // Limit parallel page workers on constrained Docker builders.
  experimental: { cpus: 2 },
  turbopack: { root },
};

export default config;
