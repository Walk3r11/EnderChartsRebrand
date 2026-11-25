import process from "node:process";

const webPort = process.env.WEB_PORT ?? "3000";
const apiPort = process.env.API_PORT ?? "3001";
const workerPort = process.env.WORKER_HEALTH_PORT ?? "3002";
const checks = [
  ["web liveness", webPort, "/health/live"],
  ["API liveness", apiPort, "/health/live"],
  ["API readiness", apiPort, "/health/ready"],
  ["worker liveness", workerPort, "/health/live"],
  ["worker readiness", workerPort, "/health/ready"],
];

async function check([label, port, path]) {
  const url = `http://127.0.0.1:${port}${path}`;
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (response.ok && (await response.json()).status === "ok") return label;
    } catch {
      // Startup may not yet be ready.
    }
    if (attempt < 9) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${label} did not become healthy`);
}

const results = await Promise.allSettled(checks.map(check));
for (const result of results) {
  if (result.status === "fulfilled") {
    console.log(`PASS ${result.value}`);
  } else {
    console.error(`FAIL ${result.reason.message}`);
    process.exitCode = 1;
  }
}
