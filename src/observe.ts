import { observe } from "./observer/snapshot.ts";

const snapshot = await observe();

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(snapshot, null, 2));
} else {
  const { derived: d, pool, allowance } = snapshot;
  const hbar = (tinybar: string) => (Number(tinybar) / 1e8).toFixed(4);
  const usdc = (units: string) => (Number(units) / 1e6).toFixed(4);
  console.log(`Rino treasury snapshot ${snapshot.takenAt} (${snapshot.network})  sha256 ${snapshot.hash.slice(0, 16)}…`);
  console.log(`  vault      ${snapshot.vault.id}: ${hbar(snapshot.vault.hbar)} HBAR, ${hbar(snapshot.vault.whbar)} WHBAR, ${usdc(snapshot.vault.usdc)} USDC`);
  console.log(`  operating  ${snapshot.operating.id}: ${hbar(snapshot.operating.hbar)} HBAR, ${hbar(snapshot.operating.whbar)} WHBAR, ${usdc(snapshot.operating.usdc)} USDC`);
  console.log(`  allowance  ${hbar(allowance.hbar)} HBAR, ${hbar(allowance.whbar)} WHBAR, ${usdc(allowance.usdc)} USDC left`);
  console.log(`  pool       ${pool.id} tick ${pool.tick}: ${pool.usdcPerHbar.toFixed(4)} USDC per HBAR`);
  for (const q of snapshot.quotes) console.log(`  quote      ${q.side}: price ${q.effectivePrice.toFixed(4)}, impact ${q.impactBps} bps`);
  for (const o of snapshot.oracles) {
    const status = o.price === null ? `unavailable (${o.error})` : `${o.price} (${o.fresh ? "fresh" : "STALE"}, ${Math.round((o.ageSec ?? 0) / 60)} min old)`;
    console.log(`  oracle     ${o.source.padEnd(9)} ${o.pair.padEnd(9)} ${status}`);
  }
  console.log(`  HBAR/USD   ${d.hbarUsd?.toFixed(5) ?? "n/a"} from ${d.hbarUsdSources.join(", ") || "no fresh source"}, spread ${d.oracleSpreadBps ?? "n/a"} bps`);
  console.log(`  pool vs oracle premium ${d.poolPremium?.toFixed(2) ?? "n/a"}x${(d.poolPremium ?? 1) > 1.5 ? " (testnet pool is not anchored to real prices)" : ""}`);
  console.log(`  value      ${d.valueUsdcAtPool.toFixed(2)} USDC at pool price; $${d.valueUsdAtOracle?.toFixed(2) ?? "n/a"} at oracle price; ${(d.hbarShareAtPool * 100).toFixed(1)}% in HBAR`);
}
