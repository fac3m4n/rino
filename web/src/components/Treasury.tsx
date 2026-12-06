import { InfoIcon, LandmarkIcon, ShieldIcon } from "lucide-react";
import type { Config, Snapshot } from "../api";
import { ago, hashscan, hbar, pct, usd, usdc } from "../format";
import { Ext, SectionHeader } from "./shared";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "./ui/card";
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from "./ui/popover";
import { Skeleton } from "./ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";

function AllocationBar({ share, target, bandPct }: { share: number; target: number; bandPct: number }) {
  const lo = Math.max(0, target - bandPct / 100);
  const hi = Math.min(1, target + bandPct / 100);
  return (
    <div className="flex flex-col gap-2">
      <div className="relative h-3 overflow-hidden rounded-full bg-muted" role="img" aria-label={`HBAR share ${pct(share)}; target band ${pct(lo, 0)} to ${pct(hi, 0)}`}>
        <div className="absolute inset-y-0 bg-success/25" style={{ left: `${lo * 100}%`, width: `${(hi - lo) * 100}%` }} />
        <div className="absolute inset-y-0 left-0 rounded-full bg-primary" style={{ width: `${share * 100}%` }} />
        <div className="absolute inset-y-0 w-0.5 bg-success" style={{ left: `${target * 100}%` }} />
      </div>
      <div className="flex justify-between font-mono text-[11px] text-muted-foreground">
        <span>0% HBAR</span>
        <span>
          band {pct(lo, 0)}–{pct(hi, 0)}
        </span>
        <span>100%</span>
      </div>
    </div>
  );
}

function PremiumExplainer({ premium }: { premium: number }) {
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="ghost" size="xs" className="text-muted-foreground" />}>
        <InfoIcon data-icon="inline-start" />
        Why {premium.toFixed(1)}×?
      </PopoverTrigger>
      <PopoverContent className="w-80">
        <PopoverHeader>
          <PopoverTitle>The testnet pool isn't priced like mainnet</PopoverTitle>
          <PopoverDescription>
            SaucerSwap's testnet WHBAR/USDC pool has no arbitrage, so it trades about {premium.toFixed(0)}× above the oracle price. Rino records that premium once as a baseline and blocks any move if it drifts more than 3% from it.
            On mainnet the baseline is 1×, so the same check catches a manipulated pool.
          </PopoverDescription>
        </PopoverHeader>
      </PopoverContent>
    </Popover>
  );
}

function TreasurySkeleton() {
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      {[0, 1, 2, 3].map((i) => (
        <Card key={i}>
          <CardHeader>
            <Skeleton className="h-4 w-32" />
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-4 w-24" />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export function Treasury({ snapshot, config }: { snapshot: Snapshot | null; config: Config }) {
  const { targetHbarShare: target, bandPct } = config.policy.allocation;
  const cap = config.policy.limits.autoExecuteMaxHbar;
  return (
    <section aria-labelledby="treasury" className="flex flex-col gap-6">
      <SectionHeader
        id="treasury"
        eyebrow="01 · Treasury health"
        title="What the committee is looking after"
        description="The DAO's funds sit in a 2-of-3 vault. The agents spend through a capped allowance, so even a misbehaving agent can't drain it."
        action={snapshot && <span className="font-mono text-xs text-muted-foreground">snapshot {ago(snapshot.takenAt)}</span>}
      />
      {!snapshot ? (
        <TreasurySkeleton />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <LandmarkIcon className="size-4 text-brand" aria-hidden="true" />
                Vault
              </CardTitle>
              <CardDescription>2-of-3 threshold key</CardDescription>
              <CardAction>
                <Ext href={hashscan.account(snapshot.vault.id)} className="font-mono text-xs">
                  {snapshot.vault.id}
                </Ext>
              </CardAction>
            </CardHeader>
            <CardContent className="flex flex-col gap-1">
              <p className="text-3xl font-semibold tracking-tight tabular-nums">
                {hbar(snapshot.vault.hbar)} <span className="text-base font-normal text-muted-foreground">HBAR</span>
              </p>
              <p className="text-lg tabular-nums">
                {usdc(snapshot.vault.usdc)} <span className="text-sm text-muted-foreground">USDC</span>
              </p>
            </CardContent>
            <CardFooter className="flex-wrap gap-1.5">
              <Badge variant="outline">agent key</Badge>
              <Badge variant="outline">signer {config.accounts.signer}</Badge>
              <Badge variant="outline">admin {config.accounts.admin}</Badge>
            </CardFooter>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Allocation</CardTitle>
              <CardDescription>HBAR share at pool price</CardDescription>
              <CardAction>{snapshot.derived.hbarShareAtPool >= target - bandPct / 100 && snapshot.derived.hbarShareAtPool <= target + bandPct / 100 ? <Badge variant="success">in band</Badge> : <Badge variant="warning">out of band</Badge>}</CardAction>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <p className="text-3xl font-semibold tracking-tight tabular-nums">
                {pct(snapshot.derived.hbarShareAtPool)} <span className="text-base font-normal text-muted-foreground">HBAR · target {pct(target, 0)}</span>
              </p>
              <AllocationBar share={snapshot.derived.hbarShareAtPool} target={target} bandPct={bandPct} />
            </CardContent>
            <CardFooter className="text-muted-foreground">Worth {snapshot.derived.valueUsdcAtPool.toFixed(2)} USDC at pool price</CardFooter>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldIcon className="size-4 text-brand" aria-hidden="true" />
                Spending cap
              </CardTitle>
              <CardDescription>On-chain allowance from the vault</CardDescription>
              <CardAction>
                <Ext href={hashscan.account(snapshot.operating.id)} className="font-mono text-xs">
                  {snapshot.operating.id}
                </Ext>
              </CardAction>
            </CardHeader>
            <CardContent className="flex flex-col gap-1">
              <p className="text-3xl font-semibold tracking-tight tabular-nums">
                {hbar(snapshot.allowance.hbar)} <span className="text-base font-normal text-muted-foreground">HBAR left</span>
              </p>
              <p className="text-lg tabular-nums">
                {usdc(snapshot.allowance.usdc)} <span className="text-sm text-muted-foreground">USDC left</span>
              </p>
            </CardContent>
            <CardFooter className="flex-col items-start gap-1 text-muted-foreground">
              <span>Moves over {cap} HBAR need a co-signature</span>
              <span>{hbar(snapshot.operating.hbar)} HBAR on hand for fees</span>
            </CardFooter>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Prices</CardTitle>
              <CardDescription>
                {snapshot.derived.hbarUsd ? `HBAR ${usd(snapshot.derived.hbarUsd, 4)}` : "No consensus"} · spread {snapshot.derived.oracleSpreadBps ?? "n/a"} bps
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Oracle</TableHead>
                    <TableHead className="text-right">Price</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {snapshot.oracles.map((o) => (
                    <TableRow key={`${o.source}-${o.pair}`}>
                      <TableCell>
                        <span className="capitalize">{o.source}</span> <span className="font-mono text-[11px] text-muted-foreground">{o.pair.replace("_", "/")}</span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {o.price === null ? <Badge variant="outline">unavailable</Badge> : o.fresh ? usd(o.price, 4) : <Badge variant="warning">{usd(o.price, 4)} stale</Badge>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
            <CardFooter className="justify-between gap-2 text-muted-foreground">
              <span className="tabular-nums">Pool {snapshot.pool.usdcPerHbar.toFixed(4)} USDC/HBAR</span>
              {(snapshot.derived.poolPremium ?? 1) > 1.5 && <PremiumExplainer premium={snapshot.derived.poolPremium!} />}
            </CardFooter>
          </Card>
        </div>
      )}
    </section>
  );
}
