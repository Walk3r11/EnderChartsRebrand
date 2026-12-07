import { createServer, type Server, type ServerResponse } from "node:http";

export function createReadinessCheck(
  canProbe: () => boolean,
  ping: () => Promise<string>,
): () => Promise<boolean> {
  let pending: Promise<boolean> | undefined;

  return async () => {
    if (!canProbe()) return false;

    pending ??= ping()
      .then(
        (response) => response === "PONG",
        () => false,
      )
      .finally(() => {
        pending = undefined;
      });

    return (await pending) && canProbe();
  };
}

export function createHealthServer(
  isLive: () => boolean,
  isReady: () => Promise<boolean>,
  metrics?: () => Promise<unknown>,
): Server {
  return createServer(
    { headersTimeout: 2_000, keepAliveTimeout: 2_000, requestTimeout: 2_000 },
    (request, response) => {
      if (request.method === "GET" && request.url === "/health/live") {
        reply(response, isLive());
        return;
      }

      if (request.method === "GET" && request.url === "/health/ready") {
        void isReady().then(
          (ready) => reply(response, ready),
          () => reply(response, false),
        );
        return;
      }
      if (
        request.method === "GET" &&
        request.url === "/health/metrics" &&
        metrics
      ) {
        void metrics().then(
          (value) => {
            response.writeHead(200, {
              "cache-control": "no-store",
              "content-type": "application/json",
            });
            response.end(JSON.stringify(value));
          },
          () => reply(response, false),
        );
        return;
      }

      response.writeHead(404, {
        "cache-control": "no-store",
        "content-type": "application/json",
      });
      response.end(JSON.stringify({ status: "not_found" }));
    },
  );
}

function reply(response: ServerResponse, healthy: boolean): void {
  response.writeHead(healthy ? 200 : 503, {
    "cache-control": "no-store",
    "content-type": "application/json",
  });
  response.end(JSON.stringify({ status: healthy ? "ok" : "unavailable" }));
}
