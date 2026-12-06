import { FileSearchIcon, FingerprintIcon, GavelIcon, type LucideIcon, PenLineIcon, ReceiptIcon, SkullIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type Decision, type Receipt, type TimelineEntry } from "../api";
import { amount, dateTime, describeProposal, hashscan, hbar, short, tokenInfo, units } from "../format";
import { DecisionView } from "./DecisionView";
import { Ext, SectionHeader, VerdictBadge } from "./shared";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent } from "./ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "./ui/empty";
import { ScrollArea } from "./ui/scroll-area";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "./ui/sheet";
import { Skeleton } from "./ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "./ui/tabs";

type Body = Record<string, unknown>;
type SwapRef = { tokenIn: string; tokenOut: string };

const KINDS: Record<string, { filter: string; icon: LucideIcon; label: string }> = {
  "rino.decision.v1": { filter: "decisions", icon: GavelIcon, label: "Decision" },
  "rino.execution.v1": { filter: "trades", icon: ReceiptIcon, label: "Execution" },
  "rino.approval.v1": { filter: "cosign", icon: PenLineIcon, label: "Co-sign request" },
  "rino.identity.v1": { filter: "identity", icon: FingerprintIcon, label: "Agent identity" },
  "rino.demo.naive.v1": { filter: "demo", icon: SkullIcon, label: "Trap demo" },
};

const FILTERS = [
  { value: "all", label: "All" },
  { value: "decisions", label: "Decisions" },
  { value: "trades", label: "Trades" },
  { value: "cosign", label: "Co-sign" },
  { value: "demo", label: "Trap demo" },
  { value: "identity", label: "Identities" },
];

function Summary({ body, swap }: { body: Body; swap?: SwapRef }) {
  const type = String(body.type);
  if (type === "rino.decision.v1") {
    const critic = body.critic as { stance: string; shrunkBy: number | null } | null;
    return (
      <span className="flex flex-wrap items-center gap-2">
        <VerdictBadge verdict={String(body.verdict)} human={Boolean(body.human)} />
        <span className="font-medium">{describeProposal(body.proposal as Parameters<typeof describeProposal>[0])}</span>
        {critic && (
          <Badge variant={critic.stance === "agree" ? "outline" : critic.stance === "deny" ? "destructive" : "warning"}>
            critic {critic.stance}
            {critic.shrunkBy ? ` ×${critic.shrunkBy}` : ""}
          </Badge>
        )}
      </span>
    );
  }
  if (type === "rino.execution.v1") {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <Badge variant={body.status === "executed" ? "success" : body.status === "aborted" ? "destructive" : "warning"}>{String(body.status).replaceAll("_", " ")}</Badge>
        {body.amountIn !== undefined && swap && (
          <span className="tabular-nums">
            {amount(swap.tokenIn, String(body.amountIn))} → {amount(swap.tokenOut, String(body.amountOut))}
          </span>
        )}
        {Array.isArray(body.steps) &&
          (body.steps as { step: string; txId: string }[]).map((s) => (
            <Ext key={s.txId} href={hashscan.tx(s.txId)} className="text-xs">
              {s.step}
            </Ext>
          ))}
      </span>
    );
  }
  if (type === "rino.approval.v1") {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <Badge variant="info">co-sign requested</Badge>
        <span className="tabular-nums">{hbar(String(body.amount))} HBAR held until approved</span>
        <Ext href={hashscan.schedule(String(body.schedule))} className="font-mono text-xs">
          {String(body.schedule)}
        </Ext>
      </span>
    );
  }
  if (type === "rino.identity.v1") {
    const canonical = body.canonical as { name: string } | undefined;
    return (
      <span className="flex min-w-0 flex-wrap items-center gap-2">
        <Badge variant="secondary">HCS-14</Badge>
        <span className="font-medium">{canonical?.name ?? String(body.role)}</span>
        <span className="truncate font-mono text-xs text-muted-foreground">{String(body.uaid).slice(0, 34)}…</span>
      </span>
    );
  }
  if (type === "rino.demo.naive.v1") {
    const naive = body.naive as { executed?: boolean; steps: string[]; stuck: { tokenId: string; amount: string } | null };
    return (
      <span className="flex flex-wrap items-center gap-2">
        <Badge variant="destructive">naive agent</Badge>
        <span className="text-muted-foreground">{naive.steps.length ? naive.steps.map((s) => s.replace(":", " ")).join(" · ") : naive.executed === false ? "declined to trade" : "no steps recorded"}</span>
        {naive.stuck && (
          <span className="text-destructive">
            stuck with {units(naive.stuck.amount, tokenInfo(naive.stuck.tokenId).decimals)} {tokenInfo(naive.stuck.tokenId).symbol}
          </span>
        )}
      </span>
    );
  }
  return <span className="text-muted-foreground">{type}</span>;
}

type Loaded = { decision: Decision; receipt: Receipt | null } | { error: string } | null;

function DecisionSheet({ entry, onClose }: { entry: TimelineEntry | null; onClose: () => void }) {
  const [state, setState] = useState<Loaded>(null);
  const hash = entry?.body ? String(entry.body.decision) : null;

  useEffect(() => {
    if (!hash) return;
    let live = true;
    setState(null);
    api
      .decision(hash)
      .then(async (decision) => ({ decision, receipt: await api.receipt(decision.receiptHash).catch(() => null) }))
      .then((loaded) => live && setState(loaded))
      .catch((err: Error) => live && setState({ error: err.message }));
    return () => {
      live = false;
    };
  }, [hash]);

  return (
    <Sheet open={entry !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full data-[side=right]:sm:max-w-3xl">
        <SheetHeader>
          <SheetTitle>Why the committee decided this</SheetTitle>
          <SheetDescription>
            {entry && (
              <>
                HCS message <Ext href={entry.url}>#{entry.sequence}</Ext> · {dateTime(entry.consensusAt)} · decision <span className="font-mono">{hash && short(hash, 12)}</span>
              </>
            )}
          </SheetDescription>
        </SheetHeader>
        <ScrollArea className="min-h-0 flex-1 px-4 pb-4">
          {!(state && "decision" in state) && typeof entry?.body?.why === "string" && <p className="mb-4 text-pretty text-muted-foreground italic">“{entry.body.why}”</p>}
          {!state && (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-6 w-64" />
              <Skeleton className="h-40 w-full" />
              <Skeleton className="h-40 w-full" />
            </div>
          )}
          {state && "error" in state && (
            <Alert>
              <FileSearchIcon />
              <AlertTitle>Full document not found</AlertTitle>
              <AlertDescription>{state.error}. The decision hash on HCS still pins what was decided.</AlertDescription>
            </Alert>
          )}
          {state && "decision" in state && <DecisionView decision={state.decision} receipt={state.receipt} />}
        </ScrollArea>
      </SheetContent>
    </Sheet>
  );
}

export function Timeline({ entries, topicId }: { entries: TimelineEntry[]; topicId: string }) {
  const [filter, setFilter] = useState("all");
  const [open, setOpen] = useState<TimelineEntry | null>(null);

  const swaps = new Map<string, SwapRef>();
  for (const e of entries) {
    const p = e.body?.proposal as { kind?: string; tokenIn?: string; tokenOut?: string } | undefined;
    if (e.body?.type === "rino.decision.v1" && p?.kind === "swap" && p.tokenIn && p.tokenOut) swaps.set(String(e.body.decision), { tokenIn: p.tokenIn, tokenOut: p.tokenOut });
  }
  const shown = entries.filter((e) => filter === "all" || KINDS[String(e.body?.type)]?.filter === filter);

  return (
    <section aria-labelledby="audit" className="flex flex-col gap-6">
      <SectionHeader
        id="audit"
        eyebrow="05 · Audit trail"
        title="Every decision, on Hedera Consensus Service"
        description="Decisions, trades, co-sign requests and agent identities, each a message on one HCS topic. The full reasoning is stored on chain too, so “Why?” works from any copy of this dashboard."
        action={
          <Button variant="outline" render={<a href={hashscan.topic(topicId)} target="_blank" rel="noreferrer" />} nativeButton={false}>
            Topic {topicId} on HashScan
          </Button>
        }
      />
      <Card>
        <CardContent className="flex flex-col gap-4">
          <Tabs value={filter} onValueChange={(v) => setFilter(String(v))}>
            <TabsList variant="line" className="flex-wrap">
              {FILTERS.map((f) => (
                <TabsTrigger key={f.value} value={f.value}>
                  {f.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {!shown.length ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <GavelIcon />
                </EmptyMedia>
                <EmptyTitle>Nothing here yet</EmptyTitle>
                <EmptyDescription>Run a committee round and its decision appears here within a few seconds.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ol className="flex flex-col divide-y">
              {shown.map((e) => {
                const kind = KINDS[String(e.body?.type)];
                const Icon = kind?.icon ?? ReceiptIcon;
                const isDecision = e.body?.type === "rino.decision.v1";
                return (
                  <li key={e.sequence} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
                    <span className="flex w-36 shrink-0 items-center gap-2.5">
                      <span className="flex size-7 items-center justify-center rounded-lg bg-muted text-muted-foreground" title={kind?.label}>
                        <Icon className="size-3.5" aria-label={kind?.label ?? "Message"} />
                      </span>
                      <span className="flex flex-col">
                        <Ext href={e.url} className="font-mono text-xs">
                          #{e.sequence}
                        </Ext>
                        <span className="font-mono text-[11px] text-muted-foreground">{dateTime(e.consensusAt)}</span>
                      </span>
                    </span>
                    <span className="min-w-0 flex-1">{e.body ? <Summary body={e.body} swap={swaps.get(String(e.body.decision))} /> : <span className="text-muted-foreground">{e.raw}</span>}</span>
                    {isDecision && (
                      <Button variant="outline" size="sm" onClick={() => setOpen(e)}>
                        <FileSearchIcon data-icon="inline-start" />
                        Why?
                      </Button>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </CardContent>
      </Card>
      <DecisionSheet entry={open} onClose={() => setOpen(null)} />
    </section>
  );
}
