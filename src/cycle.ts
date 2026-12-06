import { readFileSync } from "node:fs";
import { hashscanTopicMessage, postAudit, saveArtifact } from "./audit/hcs.ts";
import { decisionMessage } from "./audit/messages.ts";
import { runCommittee } from "./committee.ts";
import { requestApproval } from "./executor/schedule.ts";
import { executeSmallSwap, type Step } from "./executor/swap.ts";
import { agentClient, hashscanTx } from "./lib/hedera.ts";
import { loadPolicy } from "./policy.ts";
import type { Proposal } from "./risk/types.ts";

// Usage: npm run cycle -- [--post] [--execute] [--proposal file.json] [--json]
const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const proposalFile = args[args.indexOf("--proposal") + 1];
const supplied = flag("--proposal") ? (JSON.parse(readFileSync(proposalFile, "utf8")) as Proposal) : undefined;
const post = flag("--post") || flag("--execute");

const result = await runCommittee(loadPolicy(), supplied);
const { snapshot, receipt, decision, decisionHash } = result;
saveArtifact("snapshots", snapshot.hash, snapshot);
saveArtifact("receipts", receipt.hash, receipt);
saveArtifact("decisions", decisionHash, { ...decision, hash: decisionHash });

if (flag("--json")) {
  console.log(JSON.stringify({ ...decision, receipt, hash: decisionHash }, null, 2));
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
}

if (post) {
  const client = agentClient();
  try {
    const logged = await postAudit(client, decisionMessage(result));
    console.log(`Logged decision to HCS: ${hashscanTopicMessage(logged.topicId, logged.sequence)}`);

    const { proposal, verdict, requiresHuman } = decision;
    if (flag("--execute") && verdict === "PASS" && proposal.kind !== "hold") {
      if (proposal.kind !== "swap") {
        console.log(`Execution of ${proposal.kind} isn't implemented yet; decision logged only.`);
      } else if (requiresHuman) {
        const pending = await requestApproval(client, proposal, decisionHash);
        const msg = await postAudit(client, { type: "rino.approval.v1", at: new Date().toISOString(), decision: decisionHash, schedule: pending.scheduleId, token: pending.tokenId, amount: pending.amount });
        console.log(`Awaiting co-signature: schedule ${pending.scheduleId} (https://hashscan.io/testnet/schedule/${pending.scheduleId}); logged ${hashscanTopicMessage(msg.topicId, msg.sequence)}`);
      } else {
        let steps: Step[] = [];
        try {
          const done = await executeSmallSwap(client, proposal);
          steps = done.steps;
          const msg = await postAudit(client, { type: "rino.execution.v1", at: new Date().toISOString(), decision: decisionHash, status: "executed", amountIn: done.amountIn, amountOut: done.amountOut, expectedOut: done.expectedOut, call: done.callHash, steps });
          console.log(`Executed: ${done.amountIn} in -> ${done.amountOut} out (expected ${done.expectedOut}); logged ${hashscanTopicMessage(msg.topicId, msg.sequence)}`);
        } catch (err) {
          steps = (err as { steps?: Step[] }).steps ?? steps;
          const msg = await postAudit(client, { type: "rino.execution.v1", at: new Date().toISOString(), decision: decisionHash, status: "aborted", error: (err as Error).message.slice(0, 300), steps });
          console.log(`Execution aborted: ${(err as Error).message}; logged ${hashscanTopicMessage(msg.topicId, msg.sequence)}`);
        }
        for (const s of steps) console.log(`  ${s.step}: ${hashscanTx(s.txId)}`);
      }
    }
  } finally {
    client.close();
  }
}
