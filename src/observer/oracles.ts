import { decodeFunctionResult, encodeFunctionData, parseAbi, type Hex } from "viem";
import { ORACLES } from "../config.ts";
import { simulate } from "../lib/hedera.ts";

export type OracleReading = {
  source: "supra" | "chainlink" | "pyth";
  pair: string;
  price: number | null;
  publishedAt: string | null;
  ageSec: number | null;
  fresh: boolean;
  error?: string;
};

const supraAbi = parseAbi(["function getSvalue(uint256) view returns ((uint256 round, uint256 decimals, uint256 time, uint256 price))"]);
const chainlinkAbi = parseAbi(["function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)", "function decimals() view returns (uint8)"]);

function reading(source: OracleReading["source"], pair: string, price: number, publishedSec: number, maxAgeSec: number): OracleReading {
  const ageSec = Math.max(0, Math.floor(Date.now() / 1000) - publishedSec);
  return { source, pair, price, publishedAt: new Date(publishedSec * 1000).toISOString(), ageSec, fresh: price > 0 && ageSec <= maxAgeSec };
}

function failed(source: OracleReading["source"], pair: string, error: string): OracleReading {
  return { source, pair, price: null, publishedAt: null, ageSec: null, fresh: false, error };
}

async function call<T>(to: Hex, abi: readonly unknown[], functionName: string, args: unknown[] = []): Promise<T> {
  const sim = await simulate({ to, data: encodeFunctionData({ abi, functionName, args } as never) });
  if (!sim.ok) throw new Error(`HTTP ${sim.status}`);
  return decodeFunctionResult({ abi, functionName, data: sim.result } as never) as T;
}

export async function readSupra(pair: keyof typeof ORACLES.supra.pairs): Promise<OracleReading> {
  try {
    const r = await call<{ decimals: bigint; time: bigint; price: bigint }>(ORACLES.supra.address, supraAbi, "getSvalue", [ORACLES.supra.pairs[pair]]);
    // Supra timestamps are milliseconds.
    const published = Number(r.time) > 1e12 ? Math.floor(Number(r.time) / 1000) : Number(r.time);
    return reading("supra", pair, Number(r.price) / 10 ** Number(r.decimals), published, ORACLES.supra.maxAgeSec);
  } catch (err) {
    return failed("supra", pair, (err as Error).message);
  }
}

export async function readChainlink(pair: keyof typeof ORACLES.chainlink.feeds): Promise<OracleReading> {
  const feed = ORACLES.chainlink.feeds[pair];
  try {
    const [decimals, round] = await Promise.all([
      call<number>(feed, chainlinkAbi, "decimals"),
      call<readonly [bigint, bigint, bigint, bigint, bigint]>(feed, chainlinkAbi, "latestRoundData"),
    ]);
    const [, answer, , updatedAt] = round;
    return reading("chainlink", pair, Number(answer) / 10 ** decimals, Number(updatedAt), ORACLES.chainlink.maxAgeSec);
  } catch (err) {
    return failed("chainlink", pair, (err as Error).message);
  }
}

export async function readPyth(pair: keyof typeof ORACLES.pyth.feeds): Promise<OracleReading> {
  const apiKey = process.env.PYTH_API_KEY;
  if (!apiKey) return failed("pyth", pair, "PYTH_API_KEY not set (Hermes requires a key)");
  try {
    const res = await fetch(`${ORACLES.pyth.hermes}/v2/updates/price/latest?ids[]=${ORACLES.pyth.feeds[pair]}&parsed=true`, {
      headers: { authorization: `Bearer ${apiKey}` },
    });
    if (!res.ok) return failed("pyth", pair, `Hermes HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = (await res.json()) as { parsed: { price: { price: string; conf: string; expo: number; publish_time: number } }[] };
    const p = body.parsed[0].price;
    const price = Number(p.price) * 10 ** p.expo;
    if (Number(p.conf) > Number(p.price)) return failed("pyth", pair, "confidence wider than price");
    return reading("pyth", pair, price, p.publish_time, ORACLES.pyth.maxAgeSec);
  } catch (err) {
    return failed("pyth", pair, (err as Error).message);
  }
}
