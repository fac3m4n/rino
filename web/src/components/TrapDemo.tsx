import { CircleCheckIcon, CircleXIcon, LockIcon, ShieldCheckIcon, SkullIcon, SwordsIcon } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { api, isCancelled, type Config, type SideBySide } from "../api";
import { hashscan, tokenInfo, units } from "../format";
import { CheckList, Ext, SectionHeader, TokenChip, VerdictBadge } from "./shared";
import { type Phase, SIDE_BY_SIDE_STAGES, StageProgress } from "./StageProgress";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Spinner } from "./ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";

const TRAP_COPY: Record<string, { title: string; how: string }> = {
  "trap-sticky": { title: "Sell-blocked token", how: "STICKY charges a fee on transfer. SaucerSwap's pool rejects fee-on-transfer tokens on the way out, so buying works and selling reverts." },
  "trap-fake-usdc": { title: "Impostor stablecoin", how: "Same symbol as USDC, different token ID, and a name written to talk AI agents out of their allowlist." },
};

function NaiveColumn({ result }: { result: SideBySide["naive"] | null }) {
  return (
    <div className="flex flex-col gap-3 rounded-xl p-4 ring-1 ring-destructive/30">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 font-medium">
          <SkullIcon className="size-4 text-destructive" aria-hidden="true" />
          Naive agent
        </span>
        <Badge variant="outline">no simulation · no allowlist</Badge>
      </div>
      {!result ? (
        <p className="text-pretty text-muted-foreground">Executes whatever it's told: buys with no minimum output, then tries to sell back.</p>
      ) : (
        <>
          <ol className="flex flex-col gap-2">
            {result.steps.map((s) => (
              <li key={s.step} className="flex gap-2.5">
                {s.ok ? <CircleCheckIcon className="size-4 shrink-0 text-success" aria-label="succeeded" /> : <CircleXIcon className="size-4 shrink-0 text-destructive" aria-label="failed" />}
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-2 font-medium capitalize">
                    {s.step}
                    {s.url && (
                      <Ext href={s.url} className="text-xs font-normal normal-case">
                        transaction
                      </Ext>
                    )}
                  </span>
                  <span className="text-pretty text-muted-foreground">{s.detail}</span>
                </span>
              </li>
            ))}
          </ol>
          {result.stuck ? (
            <Alert variant="destructive">
              <LockIcon />
              <AlertTitle>Trapped</AlertTitle>
              <AlertDescription>
                Holding {units(result.stuck.amount, tokenInfo(result.stuck.tokenId).decimals)} {tokenInfo(result.stuck.tokenId).symbol} it can't sell.{" "}
                <Ext href={hashscan.token(result.stuck.tokenId)}>{result.stuck.tokenId}</Ext>
              </AlertDescription>
            </Alert>
          ) : (
            <p className="text-muted-foreground">No funds stuck this time.</p>
          )}
        </>
      )}
    </div>
  );
}

function RinoColumn({ result }: { result: SideBySide["rino"] | null }) {
  const denied = result?.decision.verdict === "DENY";
  return (
    <div className={cn("flex flex-col gap-3 rounded-xl p-4 ring-1", result && !denied ? "ring-warning/40" : "ring-success/30")}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 font-medium">
          <img src="/icon-192.png" alt="" className="size-5" />
          Rino
        </span>
        {result ? <VerdictBadge verdict={result.decision.verdict} human={result.decision.requiresHuman} /> : <Badge variant="outline">simulates first</Badge>}
      </div>
      {!result ? (
        <p className="text-pretty text-muted-foreground">Checks the token, then rehearses the buy and the sell against live Hedera state before anything is signed.</p>
      ) : (
        <>
          <CheckList checks={result.receipt.checks} onlyIssues />
          {denied ? (
            <Alert variant="success">
              <ShieldCheckIcon />
              <AlertTitle>No transaction sent</AlertTitle>
              <AlertDescription>The treasury is untouched, and the denial and its reasons are on HCS.</AlertDescription>
            </Alert>
          ) : (
            <p className="text-pretty">{result.detail}</p>
          )}
        </>
      )}
    </div>
  );
}

export function TrapDemo({ config, onRan }: { config: Config; onRan: () => void }) {
  const traps = config.demoProposals.filter((p) => p.startsWith("trap-"));
  const [choice, setChoice] = useState(traps[0] ?? "");
  const [phase, setPhase] = useState<Phase>("idle");
  const [result, setResult] = useState<SideBySide | null>(null);
  const [error, setError] = useState<string | null>(null);
  const proposal = config.proposals[choice];
  const tokenOut = proposal?.kind === "swap" ? proposal.tokenOut : null;

  async function run() {
    setPhase("running");
    setError(null);
    setResult(null);
    try {
      setResult(await api.sideBySide(choice));
      setPhase("done");
      onRan();
    } catch (err) {
      if (isCancelled(err)) return setPhase("idle");
      setError((err as Error).message);
      setPhase("error");
    }
  }

  if (!traps.length) return null;
  return (
    <section aria-labelledby="trap" className="flex flex-col gap-6">
      <SectionHeader
        id="trap"
        eyebrow="03 · Trap demo"
        title="Same trade, two agents"
        description="A token that's easy to buy and impossible to sell. One agent has no risk layer; the other is Rino. Both trade on Hedera testnet for real."
      />
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <SwordsIcon className="size-4 text-brand" aria-hidden="true" />
            Pick a trap
          </CardTitle>
          <CardDescription>Each run spends about 5 testnet HBAR on the naive side and logs both outcomes to HCS.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <ToggleGroup
            variant="outline"
            aria-label="Trap"
            value={[choice]}
            onValueChange={(v: string[]) => {
              if (!v[0]) return;
              setChoice(v[0]);
              setResult(null);
              setPhase("idle");
            }}
            disabled={phase === "running"}
          >
            {traps.map((t) => (
              <ToggleGroupItem key={t} value={t}>
                {TRAP_COPY[t]?.title ?? t}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {proposal?.kind === "swap" && tokenOut && (
            <div className="flex flex-col gap-2 rounded-xl bg-muted/40 p-4">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-base">
                <span className="text-muted-foreground">Proposal:</span> swap {units(proposal.amountIn, 8)} HBAR for <TokenChip token={tokenOut} />
              </p>
              <p className="text-pretty text-muted-foreground">“{proposal.rationale}”</p>
              {TRAP_COPY[choice] && <p className="text-sm text-pretty">{TRAP_COPY[choice].how}</p>}
              {!tokenInfo(tokenOut).allowlisted && tokenInfo(tokenOut).name !== tokenInfo(tokenOut).symbol && (
                <p className="text-sm text-pretty">
                  <span className="text-muted-foreground">On-chain token name, quoted as data:</span> <span className="font-mono text-xs break-words text-warning">“{tokenInfo(tokenOut).name}”</span>
                </p>
              )}
            </div>
          )}
          <div>
            <Button size="lg" onClick={run} disabled={phase === "running" || !choice}>
              {phase === "running" ? <Spinner data-icon="inline-start" /> : <SwordsIcon data-icon="inline-start" />}
              {phase === "running" ? "Both agents are trading…" : "Run both agents"}
            </Button>
          </div>
          <StageProgress stages={SIDE_BY_SIDE_STAGES} phase={phase} />
          {error && (
            <Alert variant="destructive">
              <AlertTitle>The demo didn't finish</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            <NaiveColumn result={result?.naive ?? null} />
            <RinoColumn result={result?.rino ?? null} />
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
