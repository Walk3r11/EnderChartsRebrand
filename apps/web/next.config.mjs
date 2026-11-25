import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));

/** @type {import("next").NextConfig} */
const config = {
  output: "standalone",
  agentRules: false,
  // Auth callbacks may contain tokens in their URL. The dev script also suppresses internal file traces.
  logging: false,
  outputFileTracingRoot: root,
  poweredByHeader: false,
  turbopack: { root },
};

export default config;
