import { decodeFunctionResult, encodeFunctionData, encodePacked, parseAbi, type Hex } from "viem";
import { compile } from "../../src/lib/compile.ts";
import { SAUCERSWAP, mirror, requireEnv, simulate, toAddress } from "../../src/lib/hedera.ts";

const POOL = "0x914B98992d7eD602D1f5d9084ECe8160Fc0e741a" as Hex; // WHBAR/USDC 0.3%, token0 = USDC
const USDC = toAddress("0.0.5449");
const WHBAR = toAddress(SAUCERSWAP.whbarToken);
const FEE = 3000;
const TICK_SPACING = 60;

const { abi } = compile("contracts/ProbeHarness.sol", "ProbeHarness");
const harness = toAddress(requireEnv("HARNESS_CONTRACT_ID"));
const owner = toAddress(requireEnv("HEDERA_ACCOUNT_ID"));

type LpResult = {
  deposited0: bigint;
  deposited1: bigint;
  returned0: bigint;
  returned1: bigint;
  hbarSpent: bigint;
  sqrtPriceBefore: bigint;
  sqrtPriceAfter: bigint;
};

async function slot0(): Promise<{ sqrtPriceX96: bigint; tick: number }> {
  const s = await simulate({ to: POOL, data: "0x3850c7bd" });
  if (!s.ok) throw new Error(s.error);
  return { sqrtPriceX96: BigInt(`0x${s.result.slice(2, 66)}`), tick: Number(BigInt.asIntN(24, BigInt(`0x${s.result.slice(66, 130)}`))) };
}

async function mintFeeHbar(): Promise<number> {
  const abiFee = parseAbi(["function mintFee() view returns (uint256)"]);
  const s = await simulate({ to: toAddress(SAUCERSWAP.factoryV2), data: encodeFunctionData({ abi: abiFee, functionName: "mintFee" }) });
  if (!s.ok) throw new Error(s.error);
  const { current_rate } = await mirror<{ current_rate: { cent_equivalent: number; hbar_equivalent: number } }>("/api/v1/network/exchangerate");
  return (Number(BigInt(s.result)) * current_rate.hbar_equivalent) / current_rate.cent_equivalent / 1e8;
}

/** Uniswap v3 LiquidityAmounts.getLiquidityForAmounts for an in-range position (float, rounded down 0.1%). */
function liquidityFor(sqrtPriceX96: bigint, tickLower: number, tickUpper: number, amount0: bigint, amount1: bigint): bigint {
  const p = Number(sqrtPriceX96) / 2 ** 96;
  const a = Math.sqrt(1.0001 ** tickLower);
  const b = Math.sqrt(1.0001 ** tickUpper);
  const l0 = (Number(amount0) * p * b) / (b - p);
  const l1 = Number(amount1) / (p - a);
  return BigInt(Math.floor(Math.min(l0, l1) * 0.999));
}

function valueInUsdc(a0: bigint, a1: bigint, sqrtPriceX96: bigint): number {
  const price = (Number(sqrtPriceX96) / 2 ** 96) ** 2; // WHBAR base units per USDC base unit
  return (Number(a0) + Number(a1) / price) / 1e6;
}

async function run(label: string, probe: Record<string, unknown>, value: bigint): Promise<void> {
  const started = Date.now();
  const sim = await simulate({ from: owner, to: harness, value, gas: 15_000_000, data: encodeFunctionData({ abi, functionName: "probeLpRoundTrip", args: [probe] }) });
  const ms = Date.now() - started;
  if (!sim.ok) {
    console.log(`${label}: FAILED in ${ms} ms -> HTTP ${sim.status} ${sim.error.slice(0, 400)}`);
    return;
  }
  const r = decodeFunctionResult({ abi, functionName: "probeLpRoundTrip", data: sim.result }) as unknown as LpResult;
  const hold = valueInUsdc(r.deposited0, r.deposited1, r.sqrtPriceAfter);
  const lp = valueInUsdc(r.returned0, r.returned1, r.sqrtPriceAfter);
  const move = (Number(r.sqrtPriceAfter) / Number(r.sqrtPriceBefore)) ** 2 - 1;
  console.log(`${label}: ok in ${ms} ms`);
  console.log(`   deposited ${Number(r.deposited0) / 1e6} USDC + ${Number(r.deposited1) / 1e8} WHBAR`);
  console.log(`   returned  ${Number(r.returned0) / 1e6} USDC + ${Number(r.returned1) / 1e8} WHBAR; HBAR spent on the mint fee ${Number(r.hbarSpent) / 1e8}`);
  console.log(`   price moved ${(move * 100).toFixed(2)}% (WHBAR per USDC); position worth ${lp.toFixed(4)} USDC vs ${hold.toFixed(4)} if held (${(((lp - hold) / hold) * 100).toFixed(3)}%)`);
}

const { sqrtPriceX96, tick } = await slot0();
const width = 480; // ~ +/-5% around the current price
const tickLower = Math.floor((tick - width) / TICK_SPACING) * TICK_SPACING;
const tickUpper = Math.ceil((tick + width) / TICK_SPACING) * TICK_SPACING;
const liquidity = liquidityFor(sqrtPriceX96, tickLower, tickUpper, 2_000_000n, 300_000_000n);
console.log(`Pool tick ${tick}; range [${tickLower}, ${tickUpper}]; liquidity ${liquidity} for <= 2 USDC + 3 WHBAR`);
const feeHbar = await mintFeeHbar();
const headroom = Number(process.argv[2] ?? 1.001); // the pool keeps any HBAR sent above the fee
const value = BigInt(Math.ceil(feeHbar * headroom * 1e8)); // tinybars
console.log(`Mint fee ${feeHbar.toFixed(4)} HBAR; sending ${Number(value) / 1e8} HBAR with each probe\n`);

const base = {
  pool: POOL,
  tickLower,
  tickUpper,
  liquidity,
  router: toAddress(SAUCERSWAP.routerV2),
  shockPath: encodePacked(["address", "uint24", "address"], [WHBAR, FEE, USDC]),
  shockTokenIn: WHBAR,
  shockAmountIn: 0n,
};
await run("1. Add then remove liquidity", base, value);
await run("2. Add, 8 WHBAR price shock, remove", { ...base, shockAmountIn: 800_000_000n }, value);
