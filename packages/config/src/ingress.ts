import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

export const ingressIpHeader = "x-endercharts-ingress-client-ip";
export const ingressKeyHeader = "x-endercharts-ingress-key";

export function readIngressKey(value: string | undefined): string | undefined {
  if (!value) return;
  if (!/^[a-f0-9]{64}$/.test(value))
    throw new Error(
      "AUTH_INGRESS_SHARED_SECRET must be 32 random bytes in hexadecimal",
    );
  return value;
}

export function trustedIngressAddress(
  expected: string | undefined,
  presented: unknown,
  address: unknown,
): string | undefined {
  if (
    !expected ||
    typeof presented !== "string" ||
    !/^[a-f0-9]{64}$/.test(presented) ||
    typeof address !== "string" ||
    !isIP(address) ||
    address.includes("%") ||
    !timingSafeEqual(
      Buffer.from(expected, "hex"),
      Buffer.from(presented, "hex"),
    )
  )
    return;
  if (isIP(address) === 4) return address;

  const canonical = new URL(`http://[${address}]`).hostname.slice(1, -1);
  const mapped = /^::ffff:([a-f0-9]+):([a-f0-9]+)$/.exec(canonical);
  if (!mapped) return canonical;
  const high = Number.parseInt(mapped[1]!, 16);
  const low = Number.parseInt(mapped[2]!, 16);
  return [high >> 8, high & 255, low >> 8, low & 255].join(".");
}
