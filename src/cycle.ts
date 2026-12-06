import { readFileSync } from "node:fs";
import { runCycle } from "./actions.ts";
import type { Proposal } from "./risk/types.ts";

// Usage: npm run cycle -- [--post] [--execute] [--proposal file.json] [--json]
const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const proposal = flag("--proposal") ? (JSON.parse(readFileSync(args[args.indexOf("--proposal") + 1], "utf8")) as Proposal) : undefined;

const outcome = await runCycle({ post: flag("--post"), execute: flag("--execute"), proposal });
const { snapshot, receipt, decision, decisionHash } = outcome.result;

if (flag("--json")) {
  console.log(JSON.stringify({ ...outcome, result: { ...decision, receipt, hash: decisionHash } }, null, 2));
} else {
  const s = decision.strategist;
  console.log(`Situation: ${s.situation}`);
  s.options.forEach((o, i) =>
    console.log(`  ${i === s.chosenIndex ? "→" : " "} [${i}] ${o.action} ${o.amountHbar ? `${o.amountHbar} HBAR ` : ""}${o.amountUsdc ? `${o.amountUsdc} USDC ` : ""}${o.rangePct ? `±${o.rangePct}% ` : ""}— ${o.expectedEffect}`),
  );
  console.log(`Strategist${decision.model ? ` (${decision.model}, confidence ${s.confidence})` : ""}: ${s.rationale}`);
  for (const c of receipt.checks.filter((c) => c.status !== "pass")) console.log(`  risk ${c.status}: [${c.layer}] ${c.name}: ${c.detail}`);
  if (decision.critique) console.log(`Critic: ${decision.critique.stance}${decision.shrunkBy ? ` (×${decision.shrunkBy})` : ""} — ${decision.critique.summary}`);
  console.log(`Decision: ${decision.verdict}${decision.requiresHuman && decision.verdict !== "DENY" ? " (needs human co-sign)" : ""} for ${JSON.stringify(decision.proposal)}`);
  console.log(`Hashes: snapshot ${snapshot.hash.slice(0, 12)}… receipt ${receipt.hash.slice(0, 12)}… decision ${decisionHash.slice(0, 12)}…`);
  if (outcome.logged) console.log(`Logged decision: ${outcome.logged.url}`);
  if (outcome.action !== "none") console.log(`${outcome.action}: ${outcome.detail}`);
  for (const l of outcome.links) console.log(`  ${l.label}: ${l.url}`);
}
