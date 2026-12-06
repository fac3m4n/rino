import { createHash } from "node:crypto";
import { TOKENS } from "../config.ts";
import type { TreasurySnapshot } from "../observer/snapshot.ts";
import type { TreasuryPolicy } from "../policy.ts";
import { evaluatePrices, loadOrRecordBaseline } from "./prices.ts";
import { evaluateAddLiquidity, evaluateSwap } from "./simulate.ts";
import { evaluateToken, fetchToken, resolveToken } from "./tokens.ts";
import type { Check, Proposal, RiskReceipt, Verdict } from "./types.ts";

const sha256 = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** Fail closed: any failure denies, any unknown escalates, warnings alone still pass. */
export function aggregate(checks: Check[]): Verdict {
  if (checks.some((c) => c.status === "fail")) return "DENY";
  if (checks.some((c) => c.status === "unknown")) return "UNKNOWN";
  return "PASS";
}

/** HBAR-equivalent size of a proposal at the pool price, used to route small vs large moves. */
export function proposalSizeHbar(p: Proposal, snapshot: TreasurySnapshot): number {
  const hbar = (units: string) => Number(units) / 10 ** TOKENS.WHBAR.decimals;
  const usdcAsHbar = (units: string) => Number(units) / 10 ** TOKENS.USDC.decimals / snapshot.pool.usdcPerHbar;
  if (p.kind === "swap") return resolveToken(p.tokenIn) === TOKENS.WHBAR.id ? hbar(p.amountIn) : resolveToken(p.tokenIn) === TOKENS.USDC.id ? usdcAsHbar(p.amountIn) : Infinity;
  if (p.kind === "add_liquidity") return hbar(p.amountHbar) + usdcAsHbar(p.amountUsdc);
  return 0;
}

/** What the move pulls from the vault, per token, in smallest units (the LP mint fee is small and paid from the HBAR side). */
export function vaultPull(p: Proposal): { hbar: bigint; usdc: bigint } {
  if (p.kind === "swap") {
    const tokenIn = resolveToken(p.tokenIn);
    return { hbar: tokenIn === TOKENS.WHBAR.id ? BigInt(p.amountIn) : 0n, usdc: tokenIn === TOKENS.USDC.id ? BigInt(p.amountIn) : 0n };
  }
  if (p.kind === "add_liquidity") return { hbar: BigInt(p.amountHbar), usdc: BigInt(p.amountUsdc) };
  return { hbar: 0n, usdc: 0n };
}

function tokensOf(p: Proposal): string[] {
  if (p.kind === "swap") return [...new Set([resolveToken(p.tokenIn), resolveToken(p.tokenOut)])];
  if (p.kind === "add_liquidity") return [TOKENS.WHBAR.id, TOKENS.USDC.id];
  return [];
}

export async function assess(proposal: Proposal, snapshot: TreasurySnapshot, policy: TreasuryPolicy): Promise<RiskReceipt> {
  const checks: Check[] = [];

  for (const tokenId of tokensOf(proposal)) {
    try {
      checks.push(...evaluateToken(await fetchToken(tokenId), policy));
    } catch (err) {
      checks.push({ layer: "token", name: "lookup", status: "unknown", detail: `Could not read ${tokenId} from the mirror node: ${(err as Error).message}` });
    }
  }

  if (proposal.kind !== "hold") checks.push(...evaluatePrices(snapshot, policy, loadOrRecordBaseline(snapshot)));
  if (proposal.kind === "swap") checks.push(...(await evaluateSwap(proposal, policy)));
  if (proposal.kind === "add_liquidity") checks.push(...(await evaluateAddLiquidity(proposal, snapshot, policy)));

  const size = proposalSizeHbar(proposal, snapshot);
  const { hbar: needHbar, usdc: needUsdc } = vaultPull(proposal);
  const overAllowance = needHbar > BigInt(snapshot.allowance.hbar) || needUsdc > BigInt(snapshot.allowance.usdc);
  const requiresHuman = size > policy.limits.autoExecuteMaxHbar || overAllowance;
  if (proposal.kind !== "hold") {
    checks.push({
      layer: "limits",
      name: "execution_route",
      status: "pass",
      detail: requiresHuman
        ? `Size ≈ ${size.toFixed(2)} HBAR ${overAllowance ? "needs more than the remaining allowance" : `exceeds the auto-execute cap (${policy.limits.autoExecuteMaxHbar} HBAR)`}: needs a human co-signature`
        : `Size ≈ ${size.toFixed(2)} HBAR is within the auto-execute cap and the remaining allowance`,
    });
  }

  const body = {
    version: 1 as const,
    assessedAt: new Date().toISOString(),
    proposal,
    proposalHash: sha256(proposal),
    snapshotHash: snapshot.hash,
    verdict: aggregate(checks),
    requiresHuman,
    checks,
  };
  return { ...body, hash: sha256(body) };
}
