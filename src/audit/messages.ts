import type { CommitteeResult } from "../committee.ts";
import { agentAids } from "../identity/agents.ts";
import type { AuditMessage } from "./hcs.ts";

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Compact decision record for HCS: hashes link it to the full snapshot, receipt and decision documents. */
export function decisionMessage({ snapshot, receipt, decision, decisionHash }: CommitteeResult): AuditMessage {
  const chosen = decision.strategist.options[decision.strategist.chosenIndex];
  return {
    type: "rino.decision.v1",
    at: decision.decidedAt,
    decision: decisionHash,
    snapshot: snapshot.hash,
    receipt: receipt.hash,
    verdict: decision.verdict,
    human: decision.requiresHuman,
    // The rationale is already in `why`; repeating it pushes messages past one 1,024-byte HCS chunk.
    proposal: { ...decision.proposal, rationale: undefined },
    strategist: chosen ? { action: chosen.action, options: decision.strategist.options.length, confidence: decision.strategist.confidence } : "supplied",
    critic: decision.critique ? { stance: decision.critique.stance, shrunkBy: decision.shrunkBy } : null,
    flags: receipt.checks.filter((c) => c.status !== "pass").map((c) => `${c.status}:${c.name}`),
    why: clip(decision.strategist.rationale, 200),
    // HCS-14 AIDs of the agents that decided; registered on this topic as rino.identity.v1.
    by: (({ strategist, risk, critic }) => ({ strategist: chosen ? strategist : undefined, risk, critic: decision.critique ? critic : undefined }))(agentAids()),
  };
}
