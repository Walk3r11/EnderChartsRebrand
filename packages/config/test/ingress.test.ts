import { describe, expect, it } from "vitest";
import { readIngressKey, trustedIngressAddress } from "../src/ingress.js";

describe("trusted ingress attribution", () => {
  const key = "1a".repeat(32);

  it("accepts a configured shared key and normalizes equivalent addresses", () => {
    expect(trustedIngressAddress(readIngressKey(key), key, "192.0.2.4")).toBe(
      "192.0.2.4",
    );
    expect(trustedIngressAddress(key, key, "::ffff:192.0.2.4")).toBe(
      "192.0.2.4",
    );
    expect(trustedIngressAddress(key, key, "2001:DB8:0:0:0:0:0:4")).toBe(
      "2001:db8::4",
    );
  });

  it("ignores absent or incorrect credentials and invalid or ambiguous attribution", () => {
    expect(trustedIngressAddress(undefined, key, "192.0.2.4")).toBeUndefined();
    expect(trustedIngressAddress(key, null, "192.0.2.4")).toBeUndefined();
    expect(
      trustedIngressAddress(key, "1b".repeat(32), "192.0.2.4"),
    ).toBeUndefined();
    expect(
      trustedIngressAddress(key, key, "192.0.2.4, 192.0.2.5"),
    ).toBeUndefined();
    expect(trustedIngressAddress(key, key, "fe80::1%eth0")).toBeUndefined();
    expect(() => readIngressKey("short")).toThrow("AUTH_INGRESS_SHARED_SECRET");
  });
});
