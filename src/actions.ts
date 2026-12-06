import { existsSync, readdirSync, readFileSync } from "node:fs";
import { hashscanTopicMessage, postAudit, saveArtifact } from "./audit/hcs.ts";
import { decisionMessage } from "./audit/messages.ts";
import { postDecisionDocument, readTopic } from "./audit/topic.ts";
import { runCommittee, type CommitteeResult } from "./committee.ts";
import { executeAddLiquidity } from "./executor/liquidity.ts";
import { requestApproval, type PendingApproval } from "./executor/schedule.ts";
import { executeSmallSwap, returnToVault, type Step } from "./executor/swap.ts";
import { agentClient, dataDir, hashscanTx, mirror } from "./lib/hedera.ts";
import { observe } from "./observer/snapshot.ts";
import { loadPolicy } from "./policy.ts";
import { assess } from "./risk/assess.ts";
import type { Proposal } from "./risk/types.ts";

export type Link = { label: string; url: string };
export type CycleOutcome = {
  result: CommitteeResult;
  logged: Link | null;
  action: "none" | "executed" | "aborted" | "awaiting_cosign" | "not_implemented";
  detail: string;
  links: Link[];
};

/** One committee round; with `execute`, also acts on a PASS (directly, or by requesting a co-signature). */
export async function runCycle(opts: { post?: boolean; execute?: boolean; proposal?: Proposal } = {}): Promise<CycleOutcome> {
  const result = await runCommittee(loadPolicy(), opts.proposal);
  const { snapshot, receipt, decision, decisionHash } = result;
  saveArtifact("snapshots", snapshot.hash, snapshot);
  saveArtifact("receipts", receipt.hash, receipt);
  saveArtifact("decisions", decisionHash, { ...decision, hash: decisionHash });

  const outcome: CycleOutcome = { result, logged: null, action: "none", detail: `Decision ${decision.verdict}`, links: [] };
  if (!opts.post && !opts.execute) return outcome;

  const client = agentClient();
  try {
    const logged = await postAudit(client, decisionMessage(result));
    outcome.logged = { label: `HCS #${logged.sequence}`, url: hashscanTopicMessage(logged.topicId, logged.sequence) };
    await postDecisionDocument(client, decisionHash, receipt.hash, { decision: { ...decision, hash: decisionHash }, receipt });

    const { proposal, verdict, requiresHuman } = decision;
    if (!opts.execute || verdict !== "PASS" || proposal.kind === "hold") return outcome;
    if (proposal.kind === "add_liquidity") {
      if (requiresHuman) return { ...outcome, action: "not_implemented", detail: "Co-signed liquidity moves aren't implemented yet; decision logged only." };
      let steps: Step[] = [];
      try {
        const done = await executeAddLiquidity(client, proposal);
        steps = done.steps;
        const msg = await postAudit(client, { type: "rino.execution.v1", at: new Date().toISOString(), decision: decisionHash, status: "executed", kind: "add_liquidity", position: done.tokenSN, deposited: done.deposited, mintFee: done.mintFee, steps });
        return {
          ...outcome,
          action: "executed",
          detail: `Minted LP position #${done.tokenSN}: ${done.deposited[0]} USDC units + ${done.deposited[1]} tinybar, mint fee ${done.mintFee} tinybar`,
          links: [...steps.map((s) => ({ label: s.step, url: hashscanTx(s.txId) })), { label: `HCS #${msg.sequence}`, url: hashscanTopicMessage(msg.topicId, msg.sequence) }],
        };
      } catch (err) {
        steps = (err as { steps?: Step[] }).steps ?? steps;
        const msg = await postAudit(client, { type: "rino.execution.v1", at: new Date().toISOString(), decision: decisionHash, status: "aborted", kind: "add_liquidity", error: (err as Error).message.slice(0, 300), steps });
        return {
          ...outcome,
          action: "aborted",
          detail: `Liquidity execution aborted: ${(err as Error).message}`,
          links: [...steps.map((s) => ({ label: s.step, url: hashscanTx(s.txId) })), { label: `HCS #${msg.sequence}`, url: hashscanTopicMessage(msg.topicId, msg.sequence) }],
        };
      }
    }

    if (requiresHuman) {
      const pending = await requestApproval(client, proposal, decisionHash);
      // The proposal rides along so pending approvals can be rebuilt from HCS alone (no server storage).
      const msg = await postAudit(client, { type: "rino.approval.v1", at: new Date().toISOString(), decision: decisionHash, schedule: pending.scheduleId, token: pending.tokenId, amount: pending.amount, proposal: { ...proposal, rationale: "" } });
      return {
        ...outcome,
        action: "awaiting_cosign",
        detail: `Schedule ${pending.scheduleId} is waiting for a human co-signature`,
        links: [
          { label: `Schedule ${pending.scheduleId}`, url: `https://hashscan.io/testnet/schedule/${pending.scheduleId}` },
          { label: `HCS #${msg.sequence}`, url: hashscanTopicMessage(msg.topicId, msg.sequence) },
        ],
      };
    }

    let steps: Step[] = [];
    try {
      const done = await executeSmallSwap(client, proposal);
      steps = done.steps;
      const msg = await postAudit(client, {
        type: "rino.execution.v1",
        at: new Date().toISOString(),
        decision: decisionHash,
        status: "executed",
        tokenIn: proposal.tokenIn,
        tokenOut: proposal.tokenOut,
        amountIn: done.amountIn,
        amountOut: done.amountOut,
        expectedOut: done.expectedOut,
        call: done.callHash,
        steps,
      });
      return {
        ...outcome,
        action: "executed",
        detail: `Swapped ${done.amountIn} for ${done.amountOut} (simulated ${done.expectedOut})`,
        links: [...steps.map((s) => ({ label: s.step, url: hashscanTx(s.txId) })), { label: `HCS #${msg.sequence}`, url: hashscanTopicMessage(msg.topicId, msg.sequence) }],
      };
    } catch (err) {
      steps = (err as { steps?: Step[] }).steps ?? steps;
      const msg = await postAudit(client, { type: "rino.execution.v1", at: new Date().toISOString(), decision: decisionHash, status: "aborted", error: (err as Error).message.slice(0, 300), steps });
      return {
        ...outcome,
        action: "aborted",
        detail: `Execution aborted: ${(err as Error).message}`,
        links: [...steps.map((s) => ({ label: s.step, url: hashscanTx(s.txId) })), { label: `HCS #${msg.sequence}`, url: hashscanTopicMessage(msg.topicId, msg.sequence) }],
      };
    }
  } finally {
    client.close();
  }
}

type Schedule = { executed_timestamp: string | null; deleted: boolean; expiration_time: string | null; signatures: unknown[] };
export type PendingStatus = PendingApproval & { status: "waiting" | "executed" | "deleted"; signatures: number };

/**
 * Approvals not yet settled, rebuilt from HCS: approval messages minus schedules that already have an
 * execution message. Local files from older runs are merged in so nothing in flight is lost.
 */
export async function listPending(): Promise<PendingStatus[]> {
  const entries = await readTopic();
  const settled = new Set(entries.filter((e) => e.body?.type === "rino.execution.v1" && e.body.schedule).map((e) => String(e.body!.schedule)));
  const open = new Map<string, PendingApproval>();
  for (const e of entries) {
    const b = e.body;
    if (b?.type !== "rino.approval.v1" || !b.proposal || settled.has(String(b.schedule))) continue;
    open.set(String(b.schedule), {
      scheduleId: String(b.schedule),
      txId: "",
      decisionHash: String(b.decision),
      proposal: b.proposal as Proposal,
      tokenId: String(b.token),
      amount: String(b.amount),
      createdAt: String(b.at),
    });
  }
  const dir = `${dataDir()}/pending`;
  if (existsSync(dir)) {
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
      const local = JSON.parse(readFileSync(`${dir}/${file}`, "utf8")) as PendingApproval;
      if (!settled.has(local.scheduleId) && !open.has(local.scheduleId)) open.set(local.scheduleId, local);
    }
  }
  return Promise.all(
    [...open.values()].map(async (pending) => {
      const schedule = await mirror<Schedule>(`/api/v1/schedules/${pending.scheduleId}`);
      const status = schedule.executed_timestamp ? "executed" : schedule.deleted ? "deleted" : "waiting";
      return { ...pending, status, signatures: schedule.signatures.length };
    }),
  );
}

export type SettleOutcome = { scheduleId: string; status: string; detail: string; links: Link[] };

/**
 * Finishes co-signed moves. The schedule has moved funds to the operating account; the move is re-assessed
 * against fresh prices first, and the funds go back to the vault if it no longer passes.
 */
export async function settlePending(): Promise<SettleOutcome[]> {
  const ready = (await listPending()).filter((p) => p.status === "executed" && p.proposal.kind === "swap");
  if (!ready.length) return [];
  const policy = loadPolicy();
  const client = agentClient();
  const outcomes: SettleOutcome[] = [];
  try {
    for (const pending of ready) {
      if (pending.proposal.kind !== "swap") continue;
      const receipt = await assess(pending.proposal, await observe(), policy);
      let steps: Step[] = [];
      let message: Record<string, unknown>;
      let detail: string;
      if (receipt.verdict === "PASS") {
        try {
          const done = await executeSmallSwap(client, pending.proposal, { fundedBySchedule: true });
          steps = done.steps;
          message = { status: "executed", tokenIn: pending.proposal.tokenIn, tokenOut: pending.proposal.tokenOut, amountIn: done.amountIn, amountOut: done.amountOut, expectedOut: done.expectedOut, call: done.callHash };
          detail = `Co-signed and executed: ${done.amountIn} in, ${done.amountOut} out`;
        } catch (err) {
          steps = (err as { steps?: Step[] }).steps ?? [];
          message = { status: "aborted", error: (err as Error).message.slice(0, 300) };
          detail = `Execution aborted, funds returned: ${(err as Error).message}`;
        }
      } else {
        steps.push({ step: "return_released_funds", txId: await returnToVault(client, pending.tokenId, BigInt(pending.amount)) });
        message = { status: "cancelled_on_recheck", verdict: receipt.verdict, flags: receipt.checks.filter((c) => c.status !== "pass").map((c) => `${c.status}:${c.name}`) };
        detail = `Re-check returned ${receipt.verdict}; released funds sent back to the vault`;
      }
      saveArtifact("receipts", receipt.hash, receipt);
      // This execution message is also what marks the schedule as settled for listPending().
      const logged = await postAudit(client, { type: "rino.execution.v1", at: new Date().toISOString(), decision: pending.decisionHash, schedule: pending.scheduleId, recheck: receipt.hash, ...message, steps });
      outcomes.push({
        scheduleId: pending.scheduleId,
        status: String(message.status),
        detail,
        links: [...steps.map((s) => ({ label: s.step, url: hashscanTx(s.txId) })), { label: `HCS #${logged.sequence}`, url: hashscanTopicMessage(logged.topicId, logged.sequence) }],
      });
    }
  } finally {
    client.close();
  }
  return outcomes;
}
