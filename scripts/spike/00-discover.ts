import { decodeFunctionResult, encodeFunctionData, encodePacked, parseAbi, type Hex } from "viem";
import { BONZO, SAUCERSWAP, simulate, toAddress, toEntityId } from "../../src/lib/hedera.ts";

const dataProviderAbi = parseAbi(["function getAllReservesTokens() view returns ((string symbol, address tokenAddress)[])"]);
const factoryAbi = parseAbi(["function getPool(address, address, uint24) view returns (address)"]);
const quoterAbi = parseAbi([
  "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)",
]);

async function call<T>(to: Hex, abi: readonly unknown[], functionName: string, args: unknown[] = []): Promise<T> {
  const data = encodeFunctionData({ abi, functionName, args } as never);
  const sim = await simulate({ to, data });
  if (!sim.ok) throw new Error(`${functionName}: ${sim.status} ${sim.error}`);
  return decodeFunctionResult({ abi, functionName, data: sim.result } as never) as T;
}

const reserves = await call<{ symbol: string; tokenAddress: Hex }[]>(BONZO.dataProvider, dataProviderAbi, "getAllReservesTokens");
console.log("Bonzo testnet reserves:");
for (const r of reserves) console.log(`  ${r.symbol.padEnd(8)} ${r.tokenAddress} (${toEntityId(r.tokenAddress)})`);

const whbar = toAddress(SAUCERSWAP.whbarToken);
const usdc = reserves.find((r) => r.symbol.toUpperCase().startsWith("USDC"))?.tokenAddress;
if (!usdc) throw new Error("No USDC reserve found on Bonzo testnet");

console.log(`\nSaucerSwap V2 WHBAR/USDC pools (USDC ${toEntityId(usdc)}):`);
for (const fee of [500, 1500, 3000, 10000]) {
  const pool = await call<Hex>(toAddress(SAUCERSWAP.factoryV2), factoryAbi, "getPool", [whbar, usdc, fee]);
  if (/^0x0{40}$/.test(pool)) {
    console.log(`  fee ${fee}: no pool`);
    continue;
  }
  const path = encodePacked(["address", "uint24", "address"], [whbar, fee, usdc]);
  try {
    const [out] = await call<[bigint]>(toAddress(SAUCERSWAP.quoterV2), quoterAbi, "quoteExactInput", [path, 100_000_000n]);
    console.log(`  fee ${fee}: pool ${pool} (${toEntityId(pool)}), 1 WHBAR -> ${Number(out) / 1e6} USDC`);
  } catch (err) {
    console.log(`  fee ${fee}: pool ${pool}, quote failed: ${(err as Error).message.slice(0, 120)}`);
  }
}
