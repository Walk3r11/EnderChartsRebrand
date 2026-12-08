import assert from "node:assert/strict";
import test from "node:test";
import { indexableOrigin } from "../lib/site-indexing.ts";

test("indexing needs an explicit production switch and HTTPS canonical origin", () => {
  const allowed = {
    APP_ENV: "production",
    AUTH_PUBLIC_ORIGIN: "https://charts.example.com",
    ENDERCHARTS_INDEXABLE: "1",
  };
  assert.equal(indexableOrigin(allowed).origin, allowed.AUTH_PUBLIC_ORIGIN);
  for (const overrides of [
    { APP_ENV: "staging" },
    { ENDERCHARTS_INDEXABLE: "0" },
    { ENDERCHARTS_FIXTURES: "1" },
    { AUTH_PUBLIC_ORIGIN: "http://charts.example.com" },
    { AUTH_PUBLIC_ORIGIN: "https://charts.example.com/search" },
    { AUTH_PUBLIC_ORIGIN: "https://charts.example.test" },
    { AUTH_PUBLIC_ORIGIN: "https://charts.example.test." },
    { AUTH_PUBLIC_ORIGIN: "https://charts.example.com:8443" },
    { AUTH_PUBLIC_ORIGIN: "https://127.0.0.4" },
    { AUTH_PUBLIC_ORIGIN: "https://[::1]" },
  ]) {
    assert.equal(indexableOrigin({ ...allowed, ...overrides }), null);
  }
});
