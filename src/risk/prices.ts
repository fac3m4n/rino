import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dataDir } from "../lib/hedera.ts";
import type { TreasurySnapshot } from "../observer/snapshot.ts";
import type { TreasuryPolicy } from "../policy.ts";
import type { Check } from "./types.ts";

export type PremiumBaseline = { premium: number; recordedAt: string; network: string };

/**
 * Testnet pools aren't anchored to real prices, so the pool/oracle premium is compared with a recorded
 * baseline instead of 1. A sudden drift in either the pool or the oracles is what the breaker catches.
 * PREMIUM_BASELINE pins it on hosts without persistent disk, where a fresh recording would hide drift.
 */
export function loadOrRecordBaseline(snapshot: TreasurySnapshot): PremiumBaseline | null {
  if (snapshot.network === "mainnet") return { premium: 1, recordedAt: snapshot.takenAt, network: "mainnet" };
  const pinned = Number(process.env.PREMIUM_BASELINE);
  if (pinned > 0) return { premium: pinned, recordedAt: "PREMIUM_BASELINE", network: snapshot.network };
  const path = `${dataDir()}/premium-baseline.json`;
  if (existsSync(path)) {
    const stored = JSON.parse(readFileSync(path, "utf8")) as PremiumBaseline;
    if (stored.network === snapshot.network) return stored;
  }
  if (snapshot.derived.poolPremium === null) return null;
  const baseline = { premium: snapshot.derived.poolPremium, recordedAt: snapshot.takenAt, network: snapshot.network };
  mkdirSync(dataDir(), { recursive: true });
  writeFileSync(path, `${JSON.stringify(baseline, null, 2)}\n`);
  return baseline;
}

export function evaluatePrices(snapshot: TreasurySnapshot, policy: TreasuryPolicy, baseline: PremiumBaseline | null): Check[] {
  const { derived } = snapshot;
  const { limits } = policy;
  const checks: Check[] = [];

  const fresh = derived.hbarUsdSources.length;
  checks.push({
    layer: "price",
    name: "oracle_freshness",
    status: fresh >= limits.minFreshOracles ? "pass" : "unknown",
    detail: `${fresh} fresh HBAR/USD source(s) (${derived.hbarUsdSources.join(", ") || "none"}); policy needs ${limits.minFreshOracles}`,
  });

  if (derived.oracleSpreadBps !== null) {
    checks.push({
      layer: "price",
      name: "oracle_agreement",
      status: derived.oracleSpreadBps <= limits.maxOracleSpreadBps ? "pass" : "fail",
      detail: `Oracles disagree by ${derived.oracleSpreadBps} bps (max ${limits.maxOracleSpreadBps})`,
      evidence: { hbarUsd: derived.hbarUsd },
    });
  }

  if (derived.poolPremium === null || !baseline) {
    checks.push({ layer: "price", name: "pool_vs_oracle", status: "unknown", detail: "No oracle consensus to compare the pool against" });
  } else {
    const driftBps = Math.round(Math.abs(derived.poolPremium / baseline.premium - 1) * 10_000);
    checks.push({
      layer: "price",
      name: "pool_vs_oracle",
      status: driftBps <= limits.maxPremiumDriftBps ? "pass" : "fail",
      detail: `Pool/oracle premium ${derived.poolPremium.toFixed(3)}x vs baseline ${baseline.premium.toFixed(3)}x: drift ${driftBps} bps (max ${limits.maxPremiumDriftBps})`,
      evidence: { baselineRecordedAt: baseline.recordedAt, poolUsdcPerHbar: snapshot.pool.usdcPerHbar },
    });
  }
  return checks;
}
