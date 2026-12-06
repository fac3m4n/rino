import { readFileSync } from "node:fs";

export type TreasuryPolicy = {
  name: string;
  /** Token ID -> label. Anything not listed is denied. */
  allowlist: Record<string, string>;
  allocation: { targetHbarShare: number; bandPct: number };
  limits: {
    minFreshOracles: number;
    maxOracleSpreadBps: number;
    /** Allowed drift of the pool/oracle premium from its recorded baseline. */
    maxPremiumDriftBps: number;
    maxPriceImpactBps: number;
    maxRoundTripLossBps: number;
    lpShockPct: number;
    maxLpShockLossBps: number;
    /** Larger moves always go to a human co-signer. */
    autoExecuteMaxHbar: number;
  };
};

export function loadPolicy(path = "policy/treasury.policy.json"): TreasuryPolicy {
  return JSON.parse(readFileSync(path, "utf8")) as TreasuryPolicy;
}
