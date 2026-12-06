import assert from "node:assert/strict";
import { test } from "node:test";
import { base58, createUaid } from "./hcs14.ts";

test("base58 uses the Bitcoin alphabet and keeps leading zero bytes", () => {
  assert.equal(base58(Buffer.from("hello world")), "StV1DL6CwTryKyV");
  assert.equal(base58(Uint8Array.from([0, 0, 1])), "112");
});

// Vectors produced by @hashgraphonline/standards-sdk 0.1.192 HCS14Client.createUaid.
test("matches the HOL standards SDK on its documentation example", () => {
  const uaid = createUaid({ registry: "acme", name: "Support", version: "1.0.0", protocol: "a2a", nativeId: "acme.example", skills: [0, 17] }, { uid: "support" });
  assert.equal(uaid, "uaid:aid:6tBGtdYtv1buF76s9QLtSZjQfTpqheRXxdktpXZqszjNJiNgvHoeNdwAMpPy6zE2uu;uid=support;registry=acme;nativeId=acme.example");
});

test("matches the HOL standards SDK for Rino's Strategist, regardless of skill order", () => {
  const uaid = createUaid(
    { registry: "Rino", name: " Rino Strategist ", version: "1.0.0", protocol: "rino-hcs", nativeId: "hedera:testnet:0.0.11763291", skills: [12, 0, 9] },
    { uid: "strategist" },
  );
  assert.equal(uaid, "uaid:aid:3HEuKqhW3R1dtinW2n6CSEtCMpFRyexhfZmCrVD4wtUp6CskvrJ5SZeTd4bosqmMUY;uid=strategist;registry=rino;nativeId=hedera:testnet:0.0.11763291");
});
