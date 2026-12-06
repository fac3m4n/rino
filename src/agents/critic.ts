import { z } from "zod";
import type { Proposal, RiskReceipt } from "../risk/types.ts";
import type { Facts } from "./facts.ts";
import { prompt, structured } from "./llm.ts";
import type { StrategistOutput } from "./strategist.ts";

export const criticSchema = z.object({
  stance: z.enum(["agree", "shrink", "deny"]),
  sizeMultiplier: z.number().min(0).max(1).describe("1 for agree or deny; 0.1-0.9 for shrink."),
  concerns: z.array(z.string()).max(5),
  summary: z.string(),
});

export type Critique = z.infer<typeof criticSchema>;

const scale = (amount: string, multiplier: number) => ((BigInt(amount) * BigInt(Math.floor(multiplier * 1000))) / 1000n).toString();

/** The critic can only tighten: deny, or shrink by a factor in [0.1, 0.9]. Anything else leaves the move unchanged. */
export function applyCritique(proposal: Proposal, critique: Critique): { proposal: Proposal; denied: boolean; shrunkBy: number | null } {
  if (critique.stance === "deny") return { proposal, denied: true, shrunkBy: null };
  if (critique.stance !== "shrink" || proposal.kind === "hold") return { proposal, denied: false, shrunkBy: null };
  const m = Math.min(0.9, Math.max(0.1, critique.sizeMultiplier));
  if (proposal.kind === "swap") return { proposal: { ...proposal, amountIn: scale(proposal.amountIn, m) }, denied: false, shrunkBy: m };
  return { proposal: { ...proposal, amountHbar: scale(proposal.amountHbar, m), amountUsdc: scale(proposal.amountUsdc, m) }, denied: false, shrunkBy: m };
}

export async function runCritic(input: { proposal: Proposal; plan: StrategistOutput; facts: Facts; receipt: RiskReceipt }) {
  const receipt = { verdict: input.receipt.verdict, requiresHuman: input.receipt.requiresHuman, checks: input.receipt.checks.map(({ layer, name, status, detail }) => ({ layer, name, status, detail })) };
  return structured({
    name: "risk_critique",
    instructions: prompt("critic"),
    input: { proposal: input.proposal, strategist: { situation: input.plan.situation, rationale: input.plan.rationale, options: input.plan.options }, facts: input.facts, receipt },
    schema: criticSchema,
  });
}
