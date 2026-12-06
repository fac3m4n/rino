import { createHash } from "node:crypto";
import { applyCritique, runCritic, type Critique } from "./agents/critic.ts";
import { buildFacts, candidateSizesHbar, hbarToTarget } from "./agents/facts.ts";
import { runStrategist, type StrategistOutput } from "./agents/strategist.ts";
import { readSizedQuotes } from "./observer/chain.ts";
import { observe, type TreasurySnapshot } from "./observer/snapshot.ts";
import type { TreasuryPolicy } from "./policy.ts";
import { assess } from "./risk/assess.ts";
import type { Proposal, RiskReceipt, Verdict } from "./risk/types.ts";

export type Decision = {
  version: 1;
  decidedAt: string;
  snapshotHash: string;
  model: string | null;
  strategist: StrategistOutput;
  proposal: Proposal;
  receiptHash: string;
  critique: Critique | null;
  shrunkBy: number | null;
  verdict: Verdict;
  requiresHuman: boolean;
};

export type CommitteeResult = { snapshot: TreasurySnapshot; receipt: RiskReceipt; decision: Decision; decisionHash: string };

/** One committee round: observe, propose (or take a supplied proposal), assess, critique, re-assess if shrunk. */
export async function runCommittee(policy: TreasuryPolicy, supplied?: Proposal): Promise<CommitteeResult> {
  const snapshot = await observe();
  const gap = hbarToTarget(snapshot, policy);
  const sizes = candidateSizesHbar(snapshot, policy);
  const sizedQuotes = gap > 0
    ? await readSizedQuotes("sell_hbar", sizes, snapshot.pool.usdcPerHbar)
    : await readSizedQuotes("buy_hbar", sizes.map((s) => s * snapshot.pool.usdcPerHbar), snapshot.pool.usdcPerHbar);
  const facts = buildFacts(snapshot, policy, sizedQuotes);

  let model: string | null = null;
  let strategist: StrategistOutput;
  let proposal: Proposal;
  if (supplied) {
    strategist = { situation: "Proposal supplied by the operator, not the Strategist.", options: [], chosenIndex: 0, confidence: 0, rationale: supplied.rationale };
    proposal = supplied;
  } else {
    const plan = await runStrategist(facts);
    ({ model } = plan);
    strategist = plan.output;
    proposal = plan.proposal;
  }

  let receipt = await assess(proposal, snapshot, policy);
  let critique: Critique | null = null;
  let shrunkBy: number | null = null;
  let verdict: Verdict = receipt.verdict;
  if (proposal.kind !== "hold" && receipt.verdict !== "DENY") {
    const result = await runCritic({ proposal, plan: strategist, facts, receipt });
    model ??= result.model;
    critique = result.output;
    const applied = applyCritique(proposal, critique);
    if (applied.denied) verdict = "DENY";
    if (applied.shrunkBy !== null) {
      shrunkBy = applied.shrunkBy;
      proposal = applied.proposal;
      // Re-simulate so the receipt matches exactly what would be executed.
      receipt = await assess(proposal, snapshot, policy);
      verdict = receipt.verdict;
    }
  }

  const decision: Decision = {
    version: 1,
    decidedAt: new Date().toISOString(),
    snapshotHash: snapshot.hash,
    model,
    strategist,
    proposal,
    receiptHash: receipt.hash,
    critique,
    shrunkBy,
    verdict,
    requiresHuman: receipt.requiresHuman,
  };
  return { snapshot, receipt, decision, decisionHash: createHash("sha256").update(JSON.stringify(decision)).digest("hex") };
}
