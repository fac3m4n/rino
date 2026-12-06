import { decodeFunctionResult, encodeFunctionData, encodePacked, parseAbi, type Abi, type Hex } from "viem";
import { POOL, SAUCERSWAP, TOKENS } from "../config.ts";
import { mirror, requireEnv, simulate, toAddress, type SimResult } from "../lib/hedera.ts";
import type { TreasurySnapshot } from "../observer/snapshot.ts";
import type { TreasuryPolicy } from "../policy.ts";
import harnessAbiJson from "./probe-harness.abi.json" with { type: "json" };
import { liquidityForAmounts, rangeTicks, shockLossBps } from "./lp-math.ts";
import { resolveToken } from "./tokens.ts";
import type { Check, Proposal } from "./types.ts";

const harnessAbi = harnessAbiJson as Abi;
const FEE_TIERS = [3000, 1500, 500, 10000];
const PROBE_GAS = 15_000_000;

const factoryAbi = parseAbi(["function getPool(address, address, uint24) view returns (address)", "function mintFee() view returns (uint256)"]);
const quoterAbi = parseAbi([
  "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)",
]);

function harness(): { address: Hex; owner: Hex; id: string } {
  const id = requireEnv("HARNESS_CONTRACT_ID");
  // HAPI contract calls arrive with the payer's long-zero address as msg.sender; that is the harness owner.
  return { id, address: toAddress(id), owner: toAddress(requireEnv("HEDERA_ACCOUNT_ID")) };
}

async function harnessBalance(tokenId: string): Promise<bigint> {
  const { tokens } = await mirror<{ tokens: { token_id: string; balance: number }[] }>(`/api/v1/accounts/${harness().id}/tokens?limit=100`);
  return BigInt(tokens.find((t) => t.token_id === tokenId)?.balance ?? 0);
}

function simError(sim: Extract<SimResult, { ok: false }>): { message: string; harnessSide: boolean } {
  let message = sim.error;
  try {
    const messages = (JSON.parse(sim.error) as { _status: { messages: { message: string; detail?: string }[] } })._status.messages;
    message = messages.map((m) => [m.message, m.detail].filter(Boolean).join(": ")).join(" / ");
  } catch {}
  // Problems with the probe setup itself say nothing about the trade.
  const harnessSide = /TOKEN_NOT_ASSOCIATED|INSUFFICIENT_TOKEN_BALANCE|NotOwner/.test(message);
  return { message, harnessSide };
}

async function findPoolFee(tokenA: string, tokenB: string): Promise<number | null> {
  for (const fee of FEE_TIERS) {
    const sim = await simulate({
      to: toAddress(SAUCERSWAP.factoryV2),
      data: encodeFunctionData({ abi: factoryAbi, functionName: "getPool", args: [toAddress(tokenA), toAddress(tokenB), fee] }),
    });
    if (sim.ok && !/^0x0*$/.test(sim.result)) return fee;
  }
  return null;
}

async function quote(path: Hex, amountIn: bigint): Promise<bigint | null> {
  const sim = await simulate({ to: toAddress(SAUCERSWAP.quoterV2), data: encodeFunctionData({ abi: quoterAbi, functionName: "quoteExactInput", args: [path, amountIn] }) });
  if (!sim.ok) return null;
  return decodeFunctionResult({ abi: quoterAbi, functionName: "quoteExactInput", data: sim.result })[0];
}

const path = (a: string, fee: number, b: string): Hex => encodePacked(["address", "uint24", "address"], [toAddress(a), fee, toAddress(b)]);

export async function evaluateSwap(p: Extract<Proposal, { kind: "swap" }>, policy: TreasuryPolicy): Promise<Check[]> {
  const tokenIn = resolveToken(p.tokenIn);
  const tokenOut = resolveToken(p.tokenOut);
  const amountIn = BigInt(p.amountIn);
  const checks: Check[] = [];

  const fee = await findPoolFee(tokenIn, tokenOut);
  if (fee === null) {
    return [{ layer: "simulation", name: "pool_exists", status: "unknown", detail: `No SaucerSwap V2 pool for ${tokenIn}/${tokenOut}; can't simulate the trade or its exit` }];
  }

  // Price impact at full size, against a 1/1000-size reference quote.
  const reference = amountIn / 1000n || 1n;
  const [fullOut, refOut] = await Promise.all([quote(path(tokenIn, fee, tokenOut), amountIn), quote(path(tokenIn, fee, tokenOut), reference)]);
  if (fullOut === null || refOut === null || refOut === 0n) {
    checks.push({ layer: "simulation", name: "quote", status: "unknown", detail: "Quoter could not price the trade" });
  } else {
    const impactBps = Math.round((1 - Number(fullOut) / Number(amountIn) / (Number(refOut) / Number(reference))) * 10_000);
    checks.push({
      layer: "simulation",
      name: "price_impact",
      status: impactBps <= policy.limits.maxPriceImpactBps ? "pass" : "fail",
      detail: `Full-size quote: ${amountIn} in -> ${fullOut} out, ${impactBps} bps worse than a small trade (max ${policy.limits.maxPriceImpactBps})`,
      evidence: { feeTier: fee, amountOut: fullOut.toString() },
    });
  }

  // Round trip through the harness: can we get back out, and what does it cost?
  const capacity = ((await harnessBalance(tokenIn)) * 9n) / 10n;
  const probeAmount = amountIn < capacity ? amountIn : capacity;
  if (probeAmount === 0n) {
    checks.push({ layer: "simulation", name: "round_trip", status: "unknown", detail: `Probe harness holds no ${tokenIn}; the exit can't be rehearsed` });
    return checks;
  }
  const h = harness();
  const sim = await simulate({
    from: h.owner,
    to: h.address,
    gas: PROBE_GAS,
    data: encodeFunctionData({
      abi: harnessAbi,
      functionName: "probeSwapRoundTrip",
      args: [toAddress(SAUCERSWAP.routerV2), path(tokenIn, fee, tokenOut), path(tokenOut, fee, tokenIn), toAddress(tokenIn), toAddress(tokenOut), probeAmount],
    }),
  });
  if (!sim.ok) {
    const { message, harnessSide } = simError(sim);
    if (harnessSide) {
      checks.push({ layer: "simulation", name: "round_trip", status: "unknown", detail: `Round-trip simulation couldn't run: ${message}` });
      return checks;
    }
    // Tell "can't buy" apart from the classic trap: entry works, exit reverts.
    const entry = await simulate({
      from: h.owner,
      to: h.address,
      gas: PROBE_GAS,
      data: encodeFunctionData({ abi: harnessAbi, functionName: "swapExactIn", args: [toAddress(SAUCERSWAP.routerV2), path(tokenIn, fee, tokenOut), toAddress(tokenIn), probeAmount, 0n] }),
    });
    checks.push({
      layer: "simulation",
      name: "round_trip",
      status: "fail",
      detail: entry.ok
        ? `Exit trap: buying with ${probeAmount} succeeds (router reports ${decodeFunctionResult({ abi: harnessAbi, functionName: "swapExactIn", data: entry.result })} out), but selling back reverts. Funds would be stuck.`
        : `The trade itself reverts in simulation: ${message}`,
      evidence: { entrySucceeds: entry.ok, revert: message },
    });
    return checks;
  }
  const [received, returned] = decodeFunctionResult({ abi: harnessAbi, functionName: "probeSwapRoundTrip", data: sim.result }) as readonly [bigint, bigint];
  const lossBps = Number(((probeAmount - returned) * 10_000n) / probeAmount);
  checks.push({
    layer: "simulation",
    name: "round_trip",
    status: lossBps <= policy.limits.maxRoundTripLossBps ? "pass" : "fail",
    detail: `Swap and sell-back of ${probeAmount} returned ${returned}: ${lossBps} bps lost (max ${policy.limits.maxRoundTripLossBps})`,
    evidence: { probeAmount: probeAmount.toString(), received: received.toString(), returned: returned.toString(), scaled: probeAmount < amountIn },
  });
  return checks;
}

async function mintFeeTinybar(): Promise<bigint> {
  const sim = await simulate({ to: toAddress(SAUCERSWAP.factoryV2), data: encodeFunctionData({ abi: factoryAbi, functionName: "mintFee" }) });
  if (!sim.ok) throw new Error("mintFee read failed");
  const { current_rate } = await mirror<{ current_rate: { cent_equivalent: number; hbar_equivalent: number } }>("/api/v1/network/exchangerate");
  return (BigInt(sim.result) * BigInt(current_rate.hbar_equivalent)) / BigInt(current_rate.cent_equivalent) + 1n;
}

export async function evaluateAddLiquidity(
  p: Extract<Proposal, { kind: "add_liquidity" }>,
  snapshot: TreasurySnapshot,
  policy: TreasuryPolicy,
): Promise<Check[]> {
  const checks: Check[] = [];
  const sqrtP = Number(BigInt(snapshot.pool.sqrtPriceX96)) / 2 ** 96;
  const { tickLower, tickUpper } = rangeTicks(snapshot.pool.tick, p.rangePct, POOL.tickSpacing);
  // token0 = USDC, token1 = WHBAR
  const liquidity = liquidityForAmounts(sqrtP, tickLower, tickUpper, Number(p.amountUsdc), Number(p.amountHbar));

  const shock = shockLossBps(liquidity, sqrtP, tickLower, tickUpper, policy.limits.lpShockPct);
  checks.push({
    layer: "simulation",
    name: "lp_price_shock",
    status: shock <= policy.limits.maxLpShockLossBps ? "pass" : "fail",
    detail: `A ${policy.limits.lpShockPct}% price move costs the position ${shock} bps vs holding (max ${policy.limits.maxLpShockLossBps}); range ±${p.rangePct}% = ticks [${tickLower}, ${tickUpper}]`,
  });

  const [cap0, cap1, feeTinybar] = await Promise.all([harnessBalance(TOKENS.USDC.id), harnessBalance(TOKENS.WHBAR.id), mintFeeTinybar()]);
  const scale = Math.min(1, (Number(cap0) * 0.9) / Number(p.amountUsdc || 1), (Number(cap1) * 0.9) / Number(p.amountHbar || 1));
  const probeLiquidity = BigInt(Math.floor(liquidity * scale * 0.999));
  if (probeLiquidity === 0n) {
    checks.push({ layer: "simulation", name: "lp_round_trip", status: "unknown", detail: "Probe harness can't fund even a scaled-down position" });
    return checks;
  }
  const h = harness();
  const sim = await simulate({
    from: h.owner,
    to: h.address,
    gas: PROBE_GAS,
    value: feeTinybar,
    data: encodeFunctionData({
      abi: harnessAbi,
      functionName: "probeLpRoundTrip",
      args: [{ pool: POOL.address, tickLower, tickUpper, liquidity: probeLiquidity, router: toAddress(SAUCERSWAP.routerV2), shockPath: "0x", shockTokenIn: toAddress(TOKENS.WHBAR.id), shockAmountIn: 0n }],
    }),
  });
  if (!sim.ok) {
    const { message, harnessSide } = simError(sim);
    checks.push({ layer: "simulation", name: "lp_round_trip", status: harnessSide ? "unknown" : "fail", detail: `Add-then-remove simulation reverted: ${message}` });
    return checks;
  }
  const r = decodeFunctionResult({ abi: harnessAbi, functionName: "probeLpRoundTrip", data: sim.result }) as {
    deposited0: bigint;
    deposited1: bigint;
    returned0: bigint;
    returned1: bigint;
    hbarSpent: bigint;
  };
  const price = sqrtP ** 2; // raw WHBAR per raw USDC
  const value = (a0: bigint, a1: bigint) => Number(a0) + Number(a1) / price;
  const lossBps = Math.round((1 - value(r.returned0, r.returned1) / value(r.deposited0, r.deposited1)) * 10_000);
  checks.push({
    layer: "simulation",
    name: "lp_round_trip",
    status: lossBps <= policy.limits.maxRoundTripLossBps ? "pass" : "fail",
    detail: `Adding then removing liquidity returned all but ${lossBps} bps; mint fee ${(Number(r.hbarSpent) / 1e8).toFixed(4)} HBAR`,
    evidence: {
      scale: Number(scale.toFixed(4)),
      deposited: [r.deposited0.toString(), r.deposited1.toString()],
      returned: [r.returned0.toString(), r.returned1.toString()],
      mintFeeTinybar: r.hbarSpent.toString(),
    },
  });
  return checks;
}
