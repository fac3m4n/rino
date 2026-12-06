import { decodeErrorResult, decodeFunctionResult, encodeFunctionData, encodePacked, type Hex } from "viem";
import { compile } from "../../src/lib/compile.ts";
import { BONZO, SAUCERSWAP, requireEnv, simulate, toAddress } from "../../src/lib/hedera.ts";

const USDC = toAddress("0.0.5449");
const WHBAR = toAddress(SAUCERSWAP.whbarToken);

const { abi } = compile("contracts/ProbeHarness.sol", "ProbeHarness");
const harness = toAddress(requireEnv("HARNESS_CONTRACT_ID"));
// HAPI contract calls arrive with the payer's long-zero address as msg.sender, which is the harness owner.
const owner = toAddress(requireEnv("HEDERA_ACCOUNT_ID"));

async function probe(label: string, functionName: string, args: unknown[], from: Hex = owner): Promise<readonly bigint[] | null> {
  const started = Date.now();
  const sim = await simulate({ from, to: harness, data: encodeFunctionData({ abi, functionName, args } as never), gas: 15_000_000 });
  const ms = Date.now() - started;
  if (!sim.ok) {
    let reason = sim.error.slice(0, 300);
    const data = sim.error.match(/0x[0-9a-fA-F]{8,}/)?.[0] as Hex | undefined;
    if (data) {
      try {
        reason = `${decodeErrorResult({ abi, data }).errorName} (${reason.slice(0, 160)})`;
      } catch {}
    }
    console.log(`${label}: FAILED in ${ms} ms -> HTTP ${sim.status}: ${reason}`);
    return null;
  }
  const out = decodeFunctionResult({ abi, functionName, data: sim.result } as never) as readonly bigint[];
  console.log(`${label}: ok in ${ms} ms -> [${out.join(", ")}]`);
  return out;
}

const pathIn = encodePacked(["address", "uint24", "address"], [WHBAR, 3000, USDC]);
const pathOut = encodePacked(["address", "uint24", "address"], [USDC, 3000, WHBAR]);
const amountIn = 5n * 10n ** 8n;

console.log("1. SaucerSwap round trip: 5 WHBAR -> USDC -> WHBAR");
const swap = await probe("   as owner", "probeSwapRoundTrip", [toAddress(SAUCERSWAP.routerV2), pathIn, pathOut, WHBAR, USDC, amountIn]);
if (swap) {
  const [received, returned] = swap;
  const loss = Number(amountIn - returned) / Number(amountIn);
  console.log(`   received ${Number(received) / 1e6} USDC, sold back for ${Number(returned) / 1e8} WHBAR, round-trip loss ${(loss * 100).toFixed(3)}%`);
}
await probe("   as zero address (expect NotOwner)", "probeSwapRoundTrip", [toAddress(SAUCERSWAP.routerV2), pathIn, pathOut, WHBAR, USDC, amountIn], `0x${"0".repeat(40)}`);

console.log("\n2. Bonzo round trip: deposit 5 USDC, withdraw all");
const lend = await probe("   as owner", "probeLendRoundTrip", [BONZO.lendingPool, USDC, 5_000_000n]);
if (lend) console.log(`   deposited ${Number(lend[0]) / 1e6} USDC, withdrew ${Number(lend[1]) / 1e6} USDC`);
