import assert from "node:assert/strict";
import { test } from "node:test";
import { usdcPerHbar } from "./chain.ts";
import type { OracleReading } from "./oracles.ts";
import { hbarConsensus } from "./snapshot.ts";

const reading = (source: OracleReading["source"], pair: string, price: number | null, fresh = true): OracleReading => ({
  source,
  pair,
  price,
  publishedAt: null,
  ageSec: 0,
  fresh,
});

test("usdcPerHbar converts the pool's token1/token0 sqrt price", () => {
  // Testnet WHBAR/USDC pool at tick 42789 on 2026-12-06; the quoter returned ~1.383 USDC per WHBAR.
  assert.ok(Math.abs(usdcPerHbar(672980551505925356606503984095n) - 1.386) < 0.001);
});

test("hbarConsensus takes one price per provider and prefers USD pairs", () => {
  const result = hbarConsensus([
    reading("supra", "HBAR_USD", 0.05),
    reading("supra", "HBAR_USDT", 0.06),
    reading("chainlink", "HBAR_USD", 0.052),
  ]);
  assert.deepEqual(result.sources, ["supra:HBAR_USD", "chainlink:HBAR_USD"]);
  assert.ok(Math.abs((result.price ?? 0) - 0.051) < 1e-12);
  assert.equal(result.spreadBps, 392);
});

test("hbarConsensus ignores stale and unavailable readings", () => {
  const result = hbarConsensus([reading("supra", "HBAR_USD", 0.05, false), reading("supra", "HBAR_USDT", 0.0503), reading("pyth", "HBAR_USD", null, false)]);
  assert.deepEqual(result.sources, ["supra:HBAR_USDT"]);
  assert.equal(result.spreadBps, 0);
});

test("hbarConsensus returns null when nothing is fresh", () => {
  assert.equal(hbarConsensus([reading("chainlink", "HBAR_USD", 0.05, false)]).price, null);
});
