import assert from "node:assert/strict";
import { test } from "node:test";
import type { TreasurySnapshot } from "../observer/snapshot.ts";
import type { TreasuryPolicy } from "../policy.ts";
import { applyCritique, type Critique } from "./critic.ts";
import { buildFacts } from "./facts.ts";
import { toProposal, type StrategistOutput } from "./strategist.ts";

const plan = (options: StrategistOutput["options"], chosenIndex: number): StrategistOutput => ({ situation: "s", options, chosenIndex, confidence: 0.7, rationale: "r" });
const hold = { action: "hold" as const, amountHbar: 0, amountUsdc: 0, rangePct: null, expectedEffect: "", risks: "" };

test("toProposal converts whole tokens to smallest units", () => {
  const p = toProposal(plan([hold, { ...hold, action: "swap_hbar_to_usdc", amountHbar: 12.5 }], 1));
  assert.deepEqual(p, { kind: "swap", tokenIn: "HBAR", tokenOut: "0.0.5449", amountIn: "1250000000", rationale: "r" });
  const lp = toProposal(plan([hold, { ...hold, action: "add_liquidity", amountHbar: 3, amountUsdc: 2.25, rangePct: 8 }], 1));
  assert.deepEqual(lp, { kind: "add_liquidity", amountHbar: "300000000", amountUsdc: "2250000", rangePct: 8, rationale: "r" });
});

test("toProposal turns malformed choices into a hold", () => {
  assert.equal(toProposal(plan([hold, { ...hold, action: "swap_usdc_to_hbar", amountUsdc: 0 }], 1)).kind, "hold");
  assert.equal(toProposal(plan([hold, { ...hold, action: "add_liquidity", amountHbar: 1, amountUsdc: 1, rangePct: null }], 1)).kind, "hold");
  assert.equal(toProposal(plan([hold, hold], 7)).kind, "hold");
});

const critique = (stance: Critique["stance"], sizeMultiplier: number): Critique => ({ stance, sizeMultiplier, concerns: [], summary: "" });
const swap = { kind: "swap" as const, tokenIn: "HBAR", tokenOut: "0.0.5449", amountIn: "1000000000", rationale: "r" };

test("the critic can deny or shrink but never enlarge", () => {
  assert.equal(applyCritique(swap, critique("deny", 1)).denied, true);
  const shrunk = applyCritique(swap, critique("shrink", 0.5));
  assert.equal(shrunk.proposal.kind === "swap" && shrunk.proposal.amountIn, "500000000");
  // Multipliers outside [0.1, 0.9] are clamped, so "shrink" by 3x can't grow the move.
  const clamped = applyCritique(swap, critique("shrink", 3));
  assert.equal(clamped.proposal.kind === "swap" && clamped.proposal.amountIn, "900000000");
  assert.deepEqual(applyCritique(swap, critique("agree", 2)).proposal, swap);
});

test("facts compute how much HBAR to sell to reach the target", () => {
  const snapshot = {
    takenAt: "t",
    network: "testnet",
    vault: { hbar: "10000000000", whbar: "0", usdc: "0" },
    operating: { hbar: "0", whbar: "0", usdc: "0" },
    allowance: { hbar: "0", whbar: "0", usdc: "0" },
    pool: { usdcPerHbar: 2, fee: 3000 },
    quotes: [],
    oracles: [],
    derived: { totalHbar: 100, totalUsdc: 0, valueUsdcAtPool: 200, hbarShareAtPool: 1, hbarUsd: 0.05, hbarUsdSources: [], oracleSpreadBps: 0, poolPremium: 40 },
  } as unknown as TreasurySnapshot;
  const policy = { allocation: { targetHbarShare: 0.6, bandPct: 10 }, limits: { autoExecuteMaxHbar: 20, maxPriceImpactBps: 100, lpShockPct: 5, maxLpShockLossBps: 300 } } as TreasuryPolicy;
  const facts = buildFacts(snapshot, policy);
  assert.equal(facts.allocation.hbarToSellToReachTarget, 40);
  assert.equal(facts.allocation.outsideBand, true);
});
