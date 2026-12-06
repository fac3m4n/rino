import type { Config, Snapshot } from "../api";
import { hashscan, hbar, pct, usdc } from "../format";
import { Badge, Card, Ext } from "./ui";

function AllocationBar({ share, target, bandPct }: { share: number; target: number; bandPct: number }) {
  const lo = Math.max(0, target - bandPct / 100);
  const hi = Math.min(1, target + bandPct / 100);
  const inBand = share >= lo && share <= hi;
  return (
    <div>
      <div className="relative h-3 overflow-hidden rounded-full bg-zinc-800" role="img" aria-label={`HBAR share ${pct(share)}, target ${pct(target, 0)}`}>
        <div className="absolute inset-y-0 bg-emerald-500/20" style={{ left: `${lo * 100}%`, width: `${(hi - lo) * 100}%` }} />
        <div className="absolute inset-y-0 left-0 bg-sky-500" style={{ width: `${share * 100}%` }} />
        <div className="absolute inset-y-0 w-0.5 bg-emerald-300" style={{ left: `${target * 100}%` }} />
      </div>
      <div className="mt-2 flex items-center justify-between text-sm">
        <span>
          <span className="text-lg font-semibold">{pct(share)}</span> <span className="text-zinc-400">HBAR</span>
        </span>
        <Badge tone={inBand ? "green" : "amber"}>
          target {pct(target, 0)} ± {bandPct}%
        </Badge>
      </div>
    </div>
  );
}

export function Treasury({ snapshot, config }: { snapshot: Snapshot | null; config: Config }) {
  if (!snapshot) return <Card title="Treasury">Loading live state from Hedera…</Card>;
  const { derived: d } = snapshot;
  const premium = d.poolPremium ?? 1;
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      <Card title={<>Vault · 2-of-3</>} action={<Ext href={hashscan.account(snapshot.vault.id)}>{snapshot.vault.id}</Ext>}>
        <p className="text-2xl font-semibold">{hbar(snapshot.vault.hbar)} <span className="text-base text-zinc-400">HBAR</span></p>
        <p className="text-lg">{usdc(snapshot.vault.usdc)} <span className="text-sm text-zinc-400">USDC</span></p>
        <p className="mt-2 text-xs text-zinc-500">Keys: agent, signer {config.accounts.signer}, admin {config.accounts.admin}</p>
      </Card>

      <Card title="Agent operating account" action={<Ext href={hashscan.account(snapshot.operating.id)}>{snapshot.operating.id}</Ext>}>
        <p className="text-lg">{hbar(snapshot.operating.hbar)} <span className="text-sm text-zinc-400">HBAR for fees</span></p>
        <p className="mt-2 text-sm text-zinc-300">Allowance left (on-chain cap)</p>
        <p className="text-sm text-zinc-400">
          {hbar(snapshot.allowance.hbar)} HBAR · {usdc(snapshot.allowance.usdc)} USDC
        </p>
        <p className="mt-1 text-xs text-zinc-500">Moves over {config.policy.limits.autoExecuteMaxHbar} HBAR need a co-signature</p>
      </Card>

      <Card title="Allocation">
        <AllocationBar share={d.hbarShareAtPool} target={config.policy.allocation.targetHbarShare} bandPct={config.policy.allocation.bandPct} />
        <p className="mt-2 text-sm text-zinc-400">Value {d.valueUsdcAtPool.toFixed(2)} USDC at pool price</p>
      </Card>

      <Card title="Prices">
        <ul className="space-y-1 text-sm">
          {snapshot.oracles.map((o) => (
            <li key={`${o.source}-${o.pair}`} className="flex justify-between gap-2">
              <span className="text-zinc-400">
                {o.source} <span className="font-mono text-xs">{o.pair}</span>
              </span>
              {o.price === null ? <Badge>unavailable</Badge> : <span className={o.fresh ? "" : "text-amber-300"}>${o.price.toFixed(5)}</span>}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-sm">
          Consensus ${d.hbarUsd?.toFixed(5) ?? "n/a"} · spread {d.oracleSpreadBps ?? "n/a"} bps
        </p>
        <p className="text-sm text-zinc-400">
          Pool {snapshot.pool.usdcPerHbar.toFixed(4)} USDC/HBAR{premium > 1.5 && <> · {premium.toFixed(1)}× oracle (testnet pool, tracked vs baseline)</>}
        </p>
      </Card>
    </div>
  );
}
