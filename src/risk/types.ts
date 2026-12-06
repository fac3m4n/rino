/** Token references are "HBAR" or an HTS token ID; amounts are smallest units as decimal strings. */
export type Proposal =
  | { kind: "swap"; tokenIn: string; tokenOut: string; amountIn: string; rationale: string }
  | { kind: "add_liquidity"; amountHbar: string; amountUsdc: string; rangePct: number; rationale: string }
  | { kind: "hold"; rationale: string };

export type CheckStatus = "pass" | "warn" | "fail" | "unknown";
export type Layer = "token" | "price" | "simulation" | "limits";

export type Check = {
  layer: Layer;
  name: string;
  status: CheckStatus;
  detail: string;
  evidence?: Record<string, unknown>;
};

export type Verdict = "PASS" | "DENY" | "UNKNOWN";

export type RiskReceipt = {
  version: 1;
  assessedAt: string;
  proposal: Proposal;
  proposalHash: string;
  snapshotHash: string;
  verdict: Verdict;
  requiresHuman: boolean;
  checks: Check[];
  hash: string;
};
