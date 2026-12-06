/** Uniswap v3 concentrated-liquidity maths in floating point (good enough for risk estimates, not settlement). */

export const sqrtAtTick = (tick: number): number => Math.sqrt(1.0001 ** tick);

export function liquidityForAmounts(sqrtP: number, tickLower: number, tickUpper: number, amount0: number, amount1: number): number {
  const a = sqrtAtTick(tickLower);
  const b = sqrtAtTick(tickUpper);
  if (sqrtP <= a) return (amount0 * a * b) / (b - a);
  if (sqrtP >= b) return amount1 / (b - a);
  return Math.min((amount0 * sqrtP * b) / (b - sqrtP), amount1 / (sqrtP - a));
}

export function amountsForLiquidity(liquidity: number, sqrtP: number, tickLower: number, tickUpper: number): { amount0: number; amount1: number } {
  const a = sqrtAtTick(tickLower);
  const b = sqrtAtTick(tickUpper);
  if (sqrtP <= a) return { amount0: (liquidity * (b - a)) / (a * b), amount1: 0 };
  if (sqrtP >= b) return { amount0: 0, amount1: liquidity * (b - a) };
  return { amount0: (liquidity * (b - sqrtP)) / (sqrtP * b), amount1: liquidity * (sqrtP - a) };
}

/** Ticks around the current tick for a +/- rangePct price band, snapped to the pool's tick spacing. */
export function rangeTicks(currentTick: number, rangePct: number, tickSpacing: number): { tickLower: number; tickUpper: number } {
  const width = Math.log(1 + rangePct / 100) / Math.log(1.0001);
  return {
    tickLower: Math.floor((currentTick - width) / tickSpacing) * tickSpacing,
    tickUpper: Math.ceil((currentTick + width) / tickSpacing) * tickSpacing,
  };
}

/**
 * Worst-case loss of the position versus holding the deposited amounts, after the token1/token0 price moves
 * by +/- shockPct. Values are in token0 units; the result is in basis points (positive = loss).
 */
export function shockLossBps(liquidity: number, sqrtP: number, tickLower: number, tickUpper: number, shockPct: number): number {
  const deposited = amountsForLiquidity(liquidity, sqrtP, tickLower, tickUpper);
  let worst = 0;
  for (const factor of [1 + shockPct / 100, 1 - shockPct / 100]) {
    const shockedSqrtP = sqrtP * Math.sqrt(factor);
    const price = shockedSqrtP ** 2;
    const held = deposited.amount0 + deposited.amount1 / price;
    const now = amountsForLiquidity(liquidity, shockedSqrtP, tickLower, tickUpper);
    const position = now.amount0 + now.amount1 / price;
    worst = Math.max(worst, ((held - position) / held) * 10_000);
  }
  return Math.round(worst);
}
