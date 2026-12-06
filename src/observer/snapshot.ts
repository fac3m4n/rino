import { createHash } from "node:crypto";
import { TOKENS } from "../config.ts";
import { requireEnv } from "../lib/hedera.ts";
import { readAllowance, readBalances, readPool, readQuotes, type AccountBalances, type Allowance, type PoolState, type Quote } from "./chain.ts";
import { readChainlink, readPyth, readSupra, type OracleReading } from "./oracles.ts";

export type TreasurySnapshot = {
  version: 1;
  network: string;
  takenAt: string;
  vault: AccountBalances;
  operating: AccountBalances;
  allowance: Allowance;
  pool: PoolState;
  quotes: Quote[];
  oracles: OracleReading[];
  derived: {
    hbarUsd: number | null;
    hbarUsdSources: string[];
    oracleSpreadBps: number | null;
    usdcUsd: number;
    usdcUsdAssumed: boolean;
    /** Pool USDC-per-HBAR over oracle HBAR/USD. ~1 on mainnet; testnet pools aren't anchored to real prices. */
    poolPremium: number | null;
    totalHbar: number;
    totalUsdc: number;
    valueUsdcAtPool: number;
    valueUsdAtOracle: number | null;
    hbarShareAtPool: number;
  };
  hash: string;
};

const QUOTE_HBAR_IN = 10n * 10n ** 8n;
const QUOTE_USDC_IN = 10n * 10n ** 6n;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** One HBAR/USD price per provider; USDT pairs are a fallback for USD. */
export function hbarConsensus(readings: OracleReading[]): { price: number | null; sources: string[]; spreadBps: number | null } {
  const pick = (source: OracleReading["source"]) =>
    readings.find((r) => r.source === source && r.fresh && r.pair === "HBAR_USD") ?? readings.find((r) => r.source === source && r.fresh && r.pair.startsWith("HBAR_"));
  const chosen = (["supra", "chainlink", "pyth"] as const).map(pick).filter((r): r is OracleReading => Boolean(r));
  if (!chosen.length) return { price: null, sources: [], spreadBps: null };
  const prices = chosen.map((r) => r.price as number);
  const price = median(prices);
  const spreadBps = Math.round(((Math.max(...prices) - Math.min(...prices)) / price) * 10_000);
  return { price, sources: chosen.map((r) => `${r.source}:${r.pair}`), spreadBps };
}

export function hashSnapshot(snapshot: Omit<TreasurySnapshot, "hash">): string {
  return createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
}

export async function observe(): Promise<TreasurySnapshot> {
  const vaultId = requireEnv("VAULT_ACCOUNT_ID");
  const operatingId = requireEnv("OPERATING_ACCOUNT_ID");

  const [vault, operating, allowance, pool, oracles] = await Promise.all([
    readBalances(vaultId),
    readBalances(operatingId),
    readAllowance(vaultId, operatingId),
    readPool(),
    Promise.all([readSupra("HBAR_USD"), readSupra("HBAR_USDT"), readChainlink("HBAR_USD"), readChainlink("USDC_USD"), readPyth("HBAR_USD")]),
  ]);
  const quotes = await readQuotes(pool.usdcPerHbar, QUOTE_HBAR_IN, QUOTE_USDC_IN);

  const consensus = hbarConsensus(oracles);
  const usdcFeed = oracles.find((r) => r.source === "chainlink" && r.pair === "USDC_USD" && r.fresh);
  const usdcUsd = usdcFeed?.price ?? 1;

  const hbarUnits = 10 ** TOKENS.WHBAR.decimals;
  const usdcUnits = 10 ** TOKENS.USDC.decimals;
  const totalHbar = (Number(vault.hbar) + Number(vault.whbar) + Number(operating.hbar) + Number(operating.whbar)) / hbarUnits;
  const totalUsdc = (Number(vault.usdc) + Number(operating.usdc)) / usdcUnits;
  const hbarValueAtPool = totalHbar * pool.usdcPerHbar;

  const body: Omit<TreasurySnapshot, "hash"> = {
    version: 1,
    network: requireEnv("HEDERA_NETWORK"),
    takenAt: new Date().toISOString(),
    vault,
    operating,
    allowance,
    pool,
    quotes,
    oracles,
    derived: {
      hbarUsd: consensus.price,
      hbarUsdSources: consensus.sources,
      oracleSpreadBps: consensus.spreadBps,
      usdcUsd,
      usdcUsdAssumed: !usdcFeed,
      poolPremium: consensus.price ? (pool.usdcPerHbar * usdcUsd) / consensus.price : null,
      totalHbar,
      totalUsdc,
      valueUsdcAtPool: hbarValueAtPool + totalUsdc,
      valueUsdAtOracle: consensus.price ? totalHbar * consensus.price + totalUsdc * usdcUsd : null,
      hbarShareAtPool: hbarValueAtPool / (hbarValueAtPool + totalUsdc || 1),
    },
  };
  return { ...body, hash: hashSnapshot(body) };
}
