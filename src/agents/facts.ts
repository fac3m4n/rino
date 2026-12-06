import { TOKENS } from "../config.ts";
import type { SizedQuote } from "../observer/chain.ts";
import type { TreasurySnapshot } from "../observer/snapshot.ts";
import type { TreasuryPolicy } from "../policy.ts";

export type Facts = ReturnType<typeof buildFacts>;

/** HBAR to sell (positive) or buy (negative) to land on the target share, at the pool price. */
export function hbarToTarget(snapshot: TreasurySnapshot, policy: TreasuryPolicy): number {
  const { derived: d, pool } = snapshot;
  return d.valueUsdcAtPool > 0 ? ((d.hbarShareAtPool - policy.allocation.targetHbarShare) * d.valueUsdcAtPool) / pool.usdcPerHbar : 0;
}

/** Trade sizes worth quoting for the Strategist: the auto-execute cap, half the gap and the full gap. */
export function candidateSizesHbar(snapshot: TreasurySnapshot, policy: TreasuryPolicy): number[] {
  const gap = Math.abs(hbarToTarget(snapshot, policy));
  if (gap < 0.5) return [];
  const sizes = [Math.min(policy.limits.autoExecuteMaxHbar, gap), gap / 2, gap].map((s) => Math.round(s * 100) / 100);
  return [...new Set(sizes)].filter((s) => s > 0).sort((a, b) => a - b);
}

/** Deterministic, rounded view of the snapshot for the LLMs. Holds no free text from chain data. */
export function buildFacts(snapshot: TreasurySnapshot, policy: TreasuryPolicy, sizedQuotes: SizedQuote[] = []) {
  const { derived: d, pool } = snapshot;
  const hbar = (units: string) => round(Number(units) / 10 ** TOKENS.WHBAR.decimals, 4);
  const usdc = (units: string) => round(Number(units) / 10 ** TOKENS.USDC.decimals, 4);
  const target = policy.allocation.targetHbarShare;
  const value = d.valueUsdcAtPool;

  return {
    takenAt: snapshot.takenAt,
    network: snapshot.network,
    holdings: {
      vault: { hbar: hbar(snapshot.vault.hbar), whbar: hbar(snapshot.vault.whbar), usdc: usdc(snapshot.vault.usdc) },
      operating: { hbar: hbar(snapshot.operating.hbar), whbar: hbar(snapshot.operating.whbar), usdc: usdc(snapshot.operating.usdc) },
      totalHbar: round(d.totalHbar, 4),
      totalUsdc: round(d.totalUsdc, 4),
      valueUsdcAtPool: round(value, 2),
    },
    allocation: {
      hbarShare: round(d.hbarShareAtPool, 4),
      targetHbarShare: target,
      bandPct: policy.allocation.bandPct,
      outsideBand: Math.abs(d.hbarShareAtPool - target) * 100 > policy.allocation.bandPct,
      hbarToSellToReachTarget: round(hbarToTarget(snapshot, policy), 4),
    },
    limits: {
      autoExecuteMaxHbar: policy.limits.autoExecuteMaxHbar,
      remainingAllowance: { hbar: hbar(snapshot.allowance.hbar), whbar: hbar(snapshot.allowance.whbar), usdc: usdc(snapshot.allowance.usdc) },
      maxPriceImpactBps: policy.limits.maxPriceImpactBps,
      lpShockPct: policy.limits.lpShockPct,
      maxLpShockLossBps: policy.limits.maxLpShockLossBps,
    },
    market: {
      poolUsdcPerHbar: round(pool.usdcPerHbar, 6),
      poolFeeBps: pool.fee / 100,
      // priceImpactBps is what the risk policy caps (vs a tiny trade); costVsMidBps adds the pool fee.
      sizedQuotes: sizedQuotes.map((q) => ({
        side: q.side,
        amountIn: q.side === "sell_hbar" ? `${q.amountIn} HBAR` : `${q.amountIn} USDC`,
        amountOut: q.side === "sell_hbar" ? `${q.amountOut} USDC` : `${q.amountOut} HBAR`,
        priceImpactBps: q.priceImpactBps,
        costVsMidBps: q.costVsMidBps,
      })),
      oracleHbarUsd: d.hbarUsd === null ? null : round(d.hbarUsd, 6),
      oracleSpreadBps: d.oracleSpreadBps,
      poolPremiumVsOracle: d.poolPremium === null ? null : round(d.poolPremium, 3),
    },
    oracleStatus: {
      freshSources: d.hbarUsdSources,
      requiredFresh: policy.limits.minFreshOracles,
      requirementMet: d.hbarUsdSources.length >= policy.limits.minFreshOracles,
      maxSpreadBps: policy.limits.maxOracleSpreadBps,
      // "Unavailable" sources aren't configured or entitled; only "stale" ones signal a data problem.
      stale: snapshot.oracles.filter((o) => o.price !== null && !o.fresh).map((o) => `${o.source}:${o.pair}`),
      unavailable: snapshot.oracles.filter((o) => o.price === null).map((o) => `${o.source}:${o.pair}`),
    },
    allowedActions: ["swap_hbar_to_usdc", "swap_usdc_to_hbar", "add_liquidity", "hold"],
  };
}

function round(value: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}
