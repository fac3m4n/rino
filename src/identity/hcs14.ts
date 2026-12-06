import { createHash } from "node:crypto";

/**
 * HCS-14 Universal Agent ID, `uaid:aid` target (https://hol.org/docs/standards/hcs-14/): a SHA-384 hash of
 * six canonical fields, Base58-encoded, followed by routing parameters. Anyone can recompute it from the
 * published canonical fields, which is what makes the identity verifiable.
 */
export type CanonicalAgentData = { registry: string; name: string; version: string; protocol: string; nativeId: string; skills: number[] };
export type RoutingParams = { uid: string; registry?: string; proto?: string; nativeId?: string; domain?: string };

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function base58(bytes: Uint8Array): string {
  let value = BigInt(`0x${Buffer.from(bytes).toString("hex") || "0"}`);
  let out = "";
  while (value > 0n) {
    out = BASE58_ALPHABET[Number(value % 58n)] + out;
    value /= 58n;
  }
  for (const byte of bytes) {
    if (byte !== 0) break;
    out = `1${out}`;
  }
  return out;
}

export function canonicalize(data: CanonicalAgentData): CanonicalAgentData {
  for (const field of ["registry", "name", "version", "protocol", "nativeId"] as const) {
    if (!data[field]?.trim()) throw new Error(`HCS-14: missing ${field}`);
  }
  return {
    registry: data.registry.toLowerCase().trim(),
    name: data.name.trim(),
    version: data.version.trim(),
    protocol: data.protocol.toLowerCase().trim(),
    nativeId: data.nativeId.trim(),
    skills: [...data.skills].sort((a, b) => a - b),
  };
}

/**
 * Base58 SHA-384 of the canonical JSON. The key order follows @hashgraphonline/standards-sdk 0.1.192
 * (skills first), which differs from the lexicographic order in the spec text; matching the SDK keeps
 * IDs identical to what HOL tooling computes (checked against the SDK).
 */
export function aidHash(data: CanonicalAgentData): string {
  const c = canonicalize(data);
  const json = JSON.stringify({ skills: c.skills, name: c.name, nativeId: c.nativeId, protocol: c.protocol, registry: c.registry, version: c.version });
  return base58(createHash("sha384").update(json, "utf8").digest());
}

/** Full `uaid:aid:{hash};uid=…;registry=…;nativeId=…`; like the SDK, `proto` only appears when passed. */
export function createUaid(data: CanonicalAgentData, params: RoutingParams): string {
  const ordered: [string, string | undefined][] = [
    ["uid", params.uid || "0"],
    ["registry", params.registry ?? canonicalize(data).registry],
    ["proto", params.proto],
    ["nativeId", params.nativeId ?? data.nativeId.trim()],
    ["domain", params.domain],
  ];
  const query = ordered.filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${k}=${v}`);
  return `uaid:aid:${aidHash(data)};${query.join(";")}`;
}
