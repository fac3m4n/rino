import { existsSync, readdirSync, readFileSync, renameSync, mkdirSync } from "node:fs";
import { hashscanTopicMessage, postAudit } from "./audit/hcs.ts";
import { executeSmallSwap, returnToVault, type Step } from "./executor/swap.ts";
import type { PendingApproval } from "./executor/schedule.ts";
import { agentClient, hashscanTx, mirror } from "./lib/hedera.ts";
import { observe } from "./observer/snapshot.ts";
import { loadPolicy } from "./policy.ts";
import { assess } from "./risk/assess.ts";

/**
 * Finishes co-signed moves. Once a human signs, the schedule moves funds to the operating account; the
 * move is then re-assessed against fresh prices before executing, and the funds go back if it no longer passes.
 */
type Schedule = { executed_timestamp: string | null; deleted: boolean; expiration_time: string | null };

const dir = "data/pending";
const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")) : [];
if (!files.length) console.log("No pending approvals.");

const policy = loadPolicy();
const client = agentClient();
try {
  for (const file of files) {
    const pending = JSON.parse(readFileSync(`${dir}/${file}`, "utf8")) as PendingApproval;
    const schedule = await mirror<Schedule>(`/api/v1/schedules/${pending.scheduleId}`);
    if (!schedule.executed_timestamp) {
      console.log(`${pending.scheduleId}: ${schedule.deleted ? "deleted" : "waiting for a co-signature"}`);
      continue;
    }
    if (pending.proposal.kind !== "swap") continue;

    const receipt = await assess(pending.proposal, await observe(), policy);
    let steps: Step[] = [];
    let message: Record<string, unknown>;
    if (receipt.verdict === "PASS") {
      try {
        const done = await executeSmallSwap(client, pending.proposal, { fundedBySchedule: true });
        steps = done.steps;
        message = { status: "executed", amountIn: done.amountIn, amountOut: done.amountOut, expectedOut: done.expectedOut, call: done.callHash };
        console.log(`${pending.scheduleId}: co-signed and executed, ${done.amountIn} in -> ${done.amountOut} out`);
      } catch (err) {
        steps = (err as { steps?: Step[] }).steps ?? [];
        message = { status: "aborted", error: (err as Error).message.slice(0, 300) };
        console.log(`${pending.scheduleId}: execution aborted, funds returned: ${(err as Error).message}`);
      }
    } else {
      steps.push({ step: "return_released_funds", txId: await returnToVault(client, pending.tokenId, BigInt(pending.amount)) });
      message = { status: "cancelled_on_recheck", verdict: receipt.verdict, flags: receipt.checks.filter((c) => c.status !== "pass").map((c) => `${c.status}:${c.name}`) };
      console.log(`${pending.scheduleId}: re-check returned ${receipt.verdict}; released funds sent back to the vault`);
    }
    const logged = await postAudit(client, { type: "rino.execution.v1", at: new Date().toISOString(), decision: pending.decisionHash, schedule: pending.scheduleId, recheck: receipt.hash, ...message, steps });
    console.log(`  logged ${hashscanTopicMessage(logged.topicId, logged.sequence)}`);
    for (const s of steps) console.log(`  ${s.step}: ${hashscanTx(s.txId)}`);
    mkdirSync("data/settled", { recursive: true });
    renameSync(`${dir}/${file}`, `data/settled/${file}`);
  }
} finally {
  client.close();
}
