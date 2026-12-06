import { z } from "zod";
import { TOKENS } from "../config.ts";
import type { Proposal } from "../risk/types.ts";
import type { Facts } from "./facts.ts";
import { prompt, structured } from "./llm.ts";

const option = z.object({
  action: z.enum(["swap_hbar_to_usdc", "swap_usdc_to_hbar", "add_liquidity", "hold"]),
  amountHbar: z.number().min(0).describe("Whole HBAR. Swap input for swap_hbar_to_usdc; HBAR side for add_liquidity; 0 otherwise."),
  amountUsdc: z.number().min(0).describe("Whole USDC. Swap input for swap_usdc_to_hbar; USDC side for add_liquidity; 0 otherwise."),
  rangePct: z.number().min(1).max(50).nullable().describe("Price band ±% for add_liquidity, else null."),
  expectedEffect: z.string(),
  risks: z.string(),
});

export const strategistSchema = z.object({
  situation: z.string().describe("One or two sentences on the treasury's state this cycle."),
  options: z.array(option).min(2).max(4).describe("Genuinely different options, always including hold."),
  chosenIndex: z.number().int().min(0),
  confidence: z.number().min(0).max(1),
  rationale: z.string().describe("Why the chosen option beats the others, with numbers."),
});

export type StrategistOutput = z.infer<typeof strategistSchema>;
export type StrategistOption = z.infer<typeof option>;

const units = (amount: number, decimals: number) => BigInt(Math.floor(amount * 10 ** decimals)).toString();

/** Converts the chosen option into a typed proposal; anything malformed becomes a hold. */
export function toProposal(output: StrategistOutput): Proposal {
  const chosen = output.options[output.chosenIndex];
  const rationale = output.rationale;
  if (!chosen) return { kind: "hold", rationale: `Invalid chosenIndex ${output.chosenIndex}; holding. ${rationale}` };
  switch (chosen.action) {
    case "swap_hbar_to_usdc":
      if (chosen.amountHbar <= 0) break;
      return { kind: "swap", tokenIn: "HBAR", tokenOut: TOKENS.USDC.id, amountIn: units(chosen.amountHbar, TOKENS.WHBAR.decimals), rationale };
    case "swap_usdc_to_hbar":
      if (chosen.amountUsdc <= 0) break;
      return { kind: "swap", tokenIn: TOKENS.USDC.id, tokenOut: "HBAR", amountIn: units(chosen.amountUsdc, TOKENS.USDC.decimals), rationale };
    case "add_liquidity":
      if (chosen.amountHbar <= 0 || chosen.amountUsdc <= 0 || chosen.rangePct === null) break;
      return {
        kind: "add_liquidity",
        amountHbar: units(chosen.amountHbar, TOKENS.WHBAR.decimals),
        amountUsdc: units(chosen.amountUsdc, TOKENS.USDC.decimals),
        rangePct: chosen.rangePct,
        rationale,
      };
    case "hold":
      return { kind: "hold", rationale };
  }
  return { kind: "hold", rationale: `Chosen ${chosen.action} had invalid amounts; holding. ${rationale}` };
}

export async function runStrategist(facts: Facts) {
  const result = await structured({ name: "strategist_plan", instructions: prompt("strategist"), input: facts, schema: strategistSchema });
  return { ...result, proposal: toProposal(result.output) };
}
