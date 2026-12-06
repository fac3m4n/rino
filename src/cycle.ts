import { createHash } from "node:crypto";
import { applyCritique, runCritic, type Critique } from "./agents/critic.ts";
import { buildFacts, candidateSizesHbar, hbarToTarget } from "./agents/facts.ts";
import { readSizedQuotes } from "./observer/chain.ts";
import { runStrategist } from "./agents/strategist.ts";
import { observe } from "./observer/snapshot.ts";
import { loadPolicy } from "./policy.ts";
import { assess } from "./risk/assess.ts";
import type { Verdict } from "./risk/types.ts";

/** One committee cycle: observe, propose, assess, critique. Execution comes later. */
const policy = loadPolicy();
const snapshot = await observe();
const gap = hbarToTarget(snapshot, policy);
const sizes = candidateSizesHbar(snapshot, policy);
const sizedQuotes = gap > 0 ? await readSizedQuotes("sell_hbar", sizes, snapshot.pool.usdcPerHbar) : await readSizedQuotes("buy_hbar", sizes.map((s) => s * snapshot.pool.usdcPerHbar), snapshot.pool.usdcPerHbar);
const facts = buildFacts(snapshot, policy, sizedQuotes);

const plan = await runStrategist(facts);
let proposal = plan.proposal;
let receipt = await assess(proposal, snapshot, policy);

let critique: Critique | null = null;
let shrunkBy: number | null = null;
let verdict: Verdict = receipt.verdict;
if (proposal.kind !== "hold" && receipt.verdict !== "DENY") {
  critique = (await runCritic({ proposal, plan: plan.output, facts, receipt })).output;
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

const decision = {
  version: 1,
  decidedAt: new Date().toISOString(),
  snapshotHash: snapshot.hash,
  model: plan.model,
  strategist: plan.output,
  proposal,
  receiptHash: receipt.hash,
  critique,
  shrunkBy,
  verdict,
  requiresHuman: receipt.requiresHuman,
};
const decisionHash = createHash("sha256").update(JSON.stringify(decision)).digest("hex");

if (process.argv.includes("--json")) {
  console.log(JSON.stringify({ ...decision, receipt, hash: decisionHash }, null, 2));
} else {
  const s = plan.output;
  console.log(`Situation: ${s.situation}`);
  s.options.forEach((o, i) =>
    console.log(`  ${i === s.chosenIndex ? "→" : " "} [${i}] ${o.action} ${o.amountHbar ? `${o.amountHbar} HBAR ` : ""}${o.amountUsdc ? `${o.amountUsdc} USDC ` : ""}${o.rangePct ? `±${o.rangePct}% ` : ""}— ${o.expectedEffect} Risks: ${o.risks}`),
  );
  console.log(`Strategist (${plan.model}, confidence ${s.confidence}): ${s.rationale}`);
  for (const c of receipt.checks.filter((c) => c.status !== "pass")) console.log(`  risk ${c.status}: [${c.layer}] ${c.name}: ${c.detail}`);
  if (critique) console.log(`Critic: ${critique.stance}${shrunkBy ? ` (×${shrunkBy})` : ""} — ${critique.summary}${critique.concerns.length ? ` Concerns: ${critique.concerns.join("; ")}` : ""}`);
  console.log(`Decision: ${verdict}${receipt.requiresHuman && verdict !== "DENY" ? " (needs human co-sign)" : ""} for ${JSON.stringify(proposal)}`);
  console.log(`Hashes: snapshot ${snapshot.hash.slice(0, 12)}… receipt ${receipt.hash.slice(0, 12)}… decision ${decisionHash.slice(0, 12)}…`);
}
