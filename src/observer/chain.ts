import { decodeFunctionResult, encodeFunctionData, encodePacked, parseAbi } from "viem";
import { POOL, SAUCERSWAP, TOKENS } from "../config.ts";
import { mirror, simulate, toAddress } from "../lib/hedera.ts";

/** Amounts are smallest-unit integers kept as decimal strings. */
export type AccountBalances = { id: string; hbar: string; whbar: string; usdc: string };
export type Allowance = { hbar: string; whbar: string; usdc: string };
export type PoolState = { id: string; fee: number; sqrtPriceX96: string; tick: number; liquidity: string; usdcPerHbar: number };
export type Quote = { side: "sell_hbar" | "buy_hbar"; amountIn: string; amountOut: string; effectivePrice: number; impactBps: number };

export async function readBalances(accountId: string): Promise<AccountBalances> {
  const [account, tokens] = await Promise.all([
    mirror<{ balance: { balance: number } }>(`/api/v1/accounts/${accountId}`),
    mirror<{ tokens: { token_id: string; balance: number }[] }>(`/api/v1/accounts/${accountId}/tokens?limit=100`),
  ]);
  const token = (id: string) => String(tokens.tokens.find((t) => t.token_id === id)?.balance ?? 0);
  return { id: accountId, hbar: String(account.balance.balance), whbar: token(TOKENS.WHBAR.id), usdc: token(TOKENS.USDC.id) };
}

/** Remaining amount the operating account may still pull from the vault. */
export async function readAllowance(ownerId: string, spenderId: string): Promise<Allowance> {
  const [crypto, tokens] = await Promise.all([
    mirror<{ allowances: { amount: number }[] }>(`/api/v1/accounts/${ownerId}/allowances/crypto?spender.id=${spenderId}`),
    mirror<{ allowances: { token_id: string; amount: number }[] }>(`/api/v1/accounts/${ownerId}/allowances/tokens?spender.id=${spenderId}`),
  ]);
  const token = (id: string) => String(tokens.allowances.find((a) => a.token_id === id)?.amount ?? 0);
  return { hbar: String(crypto.allowances[0]?.amount ?? 0), whbar: token(TOKENS.WHBAR.id), usdc: token(TOKENS.USDC.id) };
}

/** USDC per HBAR from a token1/token0 sqrt price (raw WHBAR units per raw USDC unit). */
export function usdcPerHbar(sqrtPriceX96: bigint): number {
  const rawWhbarPerRawUsdc = (Number(sqrtPriceX96) / 2 ** 96) ** 2;
  return 10 ** (TOKENS.WHBAR.decimals - TOKENS.USDC.decimals) / rawWhbarPerRawUsdc;
}

export async function readPool(): Promise<PoolState> {
  const [slot0, liquidity] = await Promise.all([
    simulate({ to: POOL.address, data: "0x3850c7bd" }),
    simulate({ to: POOL.address, data: encodeFunctionData({ abi: parseAbi(["function liquidity() view returns (uint128)"]), functionName: "liquidity" }) }),
  ]);
  if (!slot0.ok || !liquidity.ok) throw new Error("Pool read failed");
  const sqrtPriceX96 = BigInt(`0x${slot0.result.slice(2, 66)}`);
  const tick = Number(BigInt.asIntN(24, BigInt(`0x${slot0.result.slice(66, 130)}`)));
  return { id: POOL.id, fee: POOL.fee, sqrtPriceX96: sqrtPriceX96.toString(), tick, liquidity: BigInt(liquidity.result).toString(), usdcPerHbar: usdcPerHbar(sqrtPriceX96) };
}

const quoterAbi = parseAbi([
  "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)",
]);

export type SizedQuote = { side: "sell_hbar" | "buy_hbar"; amountIn: number; amountOut: number; costVsMidBps: number; priceImpactBps: number };

/**
 * Quotes at the sizes the Strategist is likely to consider. `priceImpactBps` is measured against a tiny
 * reference trade (the same way the risk policy caps it); `costVsMidBps` also includes the pool fee.
 */
export async function readSizedQuotes(side: SizedQuote["side"], amounts: number[], midUsdcPerHbar: number): Promise<SizedQuote[]> {
  const [inToken, outToken] = side === "sell_hbar" ? [TOKENS.WHBAR, TOKENS.USDC] : [TOKENS.USDC, TOKENS.WHBAR];
  const route = encodePacked(["address", "uint24", "address"], [toAddress(inToken.id), POOL.fee, toAddress(outToken.id)]);
  const quote = async (amount: number) => {
    const units = BigInt(Math.floor(amount * 10 ** inToken.decimals));
    const sim = await simulate({ to: toAddress(SAUCERSWAP.quoterV2), data: encodeFunctionData({ abi: quoterAbi, functionName: "quoteExactInput", args: [route, units] }) });
    if (!sim.ok) throw new Error(`Quote failed: HTTP ${sim.status}`);
    return Number(decodeFunctionResult({ abi: quoterAbi, functionName: "quoteExactInput", data: sim.result })[0]) / 10 ** outToken.decimals;
  };
  const referenceIn = side === "sell_hbar" ? 0.1 : 0.1 * midUsdcPerHbar;
  const referenceRate = (await quote(referenceIn)) / referenceIn;
  const midRate = side === "sell_hbar" ? midUsdcPerHbar : 1 / midUsdcPerHbar;
  return Promise.all(
    amounts.map(async (amountIn) => {
      const amountOut = await quote(amountIn);
      const rate = amountOut / amountIn;
      return {
        side,
        amountIn,
        amountOut: Math.round(amountOut * 1e6) / 1e6,
        costVsMidBps: Math.round((1 - rate / midRate) * 10_000),
        priceImpactBps: Math.round((1 - rate / referenceRate) * 10_000),
      };
    }),
  );
}

/** Quote both directions through QuoterV2; impact is measured against the pool mid price. */
export async function readQuotes(midUsdcPerHbar: number, hbarIn: bigint, usdcIn: bigint): Promise<Quote[]> {
  const whbar = toAddress(TOKENS.WHBAR.id);
  const usdc = toAddress(TOKENS.USDC.id);
  const quote = async (path: `0x${string}`, amountIn: bigint) => {
    const sim = await simulate({ to: toAddress(SAUCERSWAP.quoterV2), data: encodeFunctionData({ abi: quoterAbi, functionName: "quoteExactInput", args: [path, amountIn] }) });
    if (!sim.ok) throw new Error(`Quote failed: HTTP ${sim.status}`);
    return decodeFunctionResult({ abi: quoterAbi, functionName: "quoteExactInput", data: sim.result })[0];
  };
  const [usdcOut, whbarOut] = await Promise.all([
    quote(encodePacked(["address", "uint24", "address"], [whbar, POOL.fee, usdc]), hbarIn),
    quote(encodePacked(["address", "uint24", "address"], [usdc, POOL.fee, whbar]), usdcIn),
  ]);
  const sellPrice = Number(usdcOut) / 10 ** TOKENS.USDC.decimals / (Number(hbarIn) / 10 ** TOKENS.WHBAR.decimals);
  const buyPrice = Number(usdcIn) / 10 ** TOKENS.USDC.decimals / (Number(whbarOut) / 10 ** TOKENS.WHBAR.decimals);
  const bps = (p: number) => Math.round((Math.abs(p - midUsdcPerHbar) / midUsdcPerHbar) * 10_000);
  return [
    { side: "sell_hbar", amountIn: hbarIn.toString(), amountOut: usdcOut.toString(), effectivePrice: sellPrice, impactBps: bps(sellPrice) },
    { side: "buy_hbar", amountIn: usdcIn.toString(), amountOut: whbarOut.toString(), effectivePrice: buyPrice, impactBps: bps(buyPrice) },
  ];
}
