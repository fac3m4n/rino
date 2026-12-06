import { ArrowRightIcon, ChevronRightIcon, EyeIcon, KeyRoundIcon, LightbulbIcon, type LucideIcon, ScaleIcon, ScrollTextIcon, ShieldCheckIcon } from "lucide-react";
import type { Config, Snapshot, TimelineEntry } from "../api";
import { pct, usd } from "../format";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Skeleton } from "./ui/skeleton";

const PIPELINE: { icon: LucideIcon; title: string; body: string }[] = [
  { icon: EyeIcon, title: "Observe", body: "Vault balances, the SaucerSwap pool and independent price oracles, read live." },
  { icon: LightbulbIcon, title: "Strategist", body: "An LLM compares sized options against policy and picks one." },
  { icon: ShieldCheckIcon, title: "Risk agent", body: "Replays the exact transaction, and the trade back out, on Hedera state." },
  { icon: ScaleIcon, title: "Critic", body: "Reviews the receipts. It can shrink or deny a move, never enlarge it." },
  { icon: KeyRoundIcon, title: "Act", body: "Small moves run inside an on-chain cap. Big ones wait for a human in HashPack." },
  { icon: ScrollTextIcon, title: "Audit", body: "Every decision is hash-pinned to Hedera Consensus Service." },
];

function Stat({ label, value, hint }: { label: string; value: string | null; hint: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      {value === null ? <Skeleton className="h-7 w-24" /> : <span className="text-2xl font-semibold tracking-tight tabular-nums">{value}</span>}
      <span className="text-xs text-muted-foreground">{hint}</span>
    </div>
  );
}

export function Hero({ config, snapshot, timeline }: { config: Config; snapshot: Snapshot | null; timeline: TimelineEntry[] }) {
  const decisions = timeline.filter((e) => e.body?.type === "rino.decision.v1");
  const target = config.policy.allocation.targetHbarShare;

  return (
    <section aria-labelledby="hero-title" className="flex flex-col gap-10" id="top">
      <div className="grid items-center gap-8 lg:grid-cols-[1.4fr_1fr]">
        <div className="flex flex-col gap-5">
          <p className="font-mono text-xs font-medium tracking-wider text-brand uppercase">AI treasury committee for Hedera DAOs</p>
          <h1 id="hero-title" className="text-4xl font-semibold tracking-tight text-balance md:text-5xl">
            Every treasury move, rehearsed on Hedera before it signs.
          </h1>
          <p className="max-w-2xl text-lg text-pretty text-muted-foreground">
            Rino's agents propose, simulate and argue over each move for the {config.policy.name}. It won't buy a token until it has proved it can sell it back. Anything over {config.policy.limits.autoExecuteMaxHbar} HBAR waits for your
            signature.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="lg" render={<a href="#trap" />} nativeButton={false}>
              Watch it dodge a trap
              <ArrowRightIcon data-icon="inline-end" />
            </Button>
            <Button size="lg" variant="outline" render={<a href="#audit" />} nativeButton={false}>
              Read the on-chain audit trail
            </Button>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Live on Hedera {config.network}</CardTitle>
            <CardDescription>A real 2-of-3 vault, read from the mirror node every 30 seconds.</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-6">
            <Stat label="Treasury value" value={snapshot ? `${snapshot.derived.valueUsdcAtPool.toFixed(2)} USDC` : null} hint="at the SaucerSwap testnet pool price" />
            <Stat label="HBAR share" value={snapshot ? pct(snapshot.derived.hbarShareAtPool) : null} hint={`target ${pct(target, 0)} ± ${config.policy.allocation.bandPct}%`} />
            <Stat label="Decisions on HCS" value={String(decisions.length)} hint={`topic ${config.topicId}`} />
            <Stat label="HBAR price" value={snapshot?.derived.hbarUsd ? usd(snapshot.derived.hbarUsd, 4) : snapshot ? "n/a" : null} hint={`median of ${snapshot?.derived.hbarUsdSources.length ?? "…"} oracles`} />
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-col gap-4">
        <h2 className="text-sm font-medium text-muted-foreground">How every decision is made</h2>
        <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          {PIPELINE.map(({ icon: Icon, title, body }, i) => (
            <li key={title} className="relative flex flex-col gap-2 rounded-xl bg-card p-4 ring-1 ring-foreground/10">
              <span className="flex items-center justify-between">
                <span className="flex size-8 items-center justify-center rounded-lg bg-primary/20 text-brand">
                  <Icon className="size-4" aria-hidden="true" />
                </span>
                <span className="font-mono text-xs text-muted-foreground">0{i + 1}</span>
              </span>
              <span className="font-medium">{title}</span>
              <span className="text-sm text-pretty text-muted-foreground">{body}</span>
              {i < PIPELINE.length - 1 && <ChevronRightIcon className="absolute top-1/2 -right-3 hidden size-4 -translate-y-1/2 text-muted-foreground lg:block" aria-hidden="true" />}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
