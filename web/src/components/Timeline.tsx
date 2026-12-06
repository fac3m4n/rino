import { useState } from "react";
import { api, type Decision, type Receipt, type TimelineEntry } from "../api";
import { describeProposal, hashscan, hbar, short, time, USDC_ID, usdc } from "../format";
import { DecisionView } from "./DecisionView";
import { Badge, Card, Ext, VerdictBadge } from "./ui";

type Body = Record<string, unknown>;
type SwapRef = { tokenIn: string; tokenOut: string };

const amount = (token: string, units: unknown) => (token === USDC_ID ? `${usdc(String(units))} USDC` : `${hbar(String(units))} HBAR`);

function Summary({ body, swap }: { body: Body; swap?: SwapRef }) {
  const type = String(body.type);
  if (type === "rino.decision.v1") {
    const critic = body.critic as { stance: string; shrunkBy: number | null } | null;
    return (
      <span className="flex flex-wrap items-center gap-2">
        <VerdictBadge verdict={String(body.verdict)} human={Boolean(body.human)} />
        <span>{describeProposal(body.proposal as Parameters<typeof describeProposal>[0])}</span>
        {critic && <Badge tone={critic.stance === "agree" ? "green" : critic.stance === "deny" ? "red" : "amber"}>critic {critic.stance}{critic.shrunkBy ? ` ×${critic.shrunkBy}` : ""}</Badge>}
      </span>
    );
  }
  if (type === "rino.execution.v1") {
    const tone = body.status === "executed" ? "green" : body.status === "aborted" ? "red" : "amber";
    return (
      <span className="flex flex-wrap items-center gap-2">
        <Badge tone={tone}>{String(body.status).replaceAll("_", " ")}</Badge>
        {body.amountIn !== undefined && (
          <span className="text-zinc-300">{swap ? `${amount(swap.tokenIn, body.amountIn)} → ${amount(swap.tokenOut, body.amountOut)}` : `${String(body.amountIn)} in → ${String(body.amountOut)} out`}</span>
        )}
        {Array.isArray(body.steps) &&
          (body.steps as { step: string; txId: string }[]).map((s) => (
            <Ext key={s.txId} href={hashscan.tx(s.txId)}>
              {s.step}
            </Ext>
          ))}
      </span>
    );
  }
  if (type === "rino.approval.v1") {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <Badge tone="blue">co-sign requested</Badge>
        <Ext href={hashscan.schedule(String(body.schedule))}>schedule {String(body.schedule)}</Ext>
        <span className="text-zinc-400">{hbar(String(body.amount))} HBAR released on approval</span>
      </span>
    );
  }
  if (type === "rino.identity.v1") {
    const canonical = body.canonical as { name: string } | undefined;
    return (
      <span className="flex flex-wrap items-center gap-2">
        <Badge tone="blue">HCS-14 identity</Badge>
        <span className="text-zinc-300">{canonical?.name ?? String(body.role)}</span>
        <span className="font-mono text-xs text-zinc-500">{String(body.uaid).slice(0, 30)}…</span>
      </span>
    );
  }
  if (type === "rino.demo.naive.v1") {
    const naive = body.naive as { steps: string[]; stuck: { amount: string } | null };
    return (
      <span className="flex flex-wrap items-center gap-2">
        <Badge tone="red">demo: naive agent</Badge>
        <span className="text-zinc-300">{naive.steps.join(", ")}</span>
        {naive.stuck && <span className="text-rose-300">stuck with {(Number(naive.stuck.amount) / 1e6).toLocaleString()} tokens</span>}
      </span>
    );
  }
  return <span className="text-zinc-400">{type}</span>;
}

function Detail({ hash }: { hash: string }) {
  const [state, setState] = useState<{ decision: Decision; receipt: Receipt | null } | { error: string } | null>(null);
  if (!state) {
    api
      .decision(hash)
      .then(async (decision) => setState({ decision, receipt: await api.receipt(decision.receiptHash).catch(() => null) }))
      .catch((err: Error) => setState({ error: err.message }));
    return <p className="text-sm text-zinc-500">Loading decision document…</p>;
  }
  if ("error" in state) return <p className="text-sm text-zinc-500">Full document not stored on this server ({state.error}); the hash on HCS still pins it.</p>;
  return <DecisionView decision={state.decision} receipt={state.receipt} />;
}

export function Timeline({ entries, topicId }: { entries: TimelineEntry[]; topicId: string }) {
  const [open, setOpen] = useState<number | null>(null);
  // Execution messages reference their decision; decisions carry the token pair needed to format amounts.
  const swaps = new Map<string, SwapRef>();
  for (const e of entries) {
    const p = e.body?.proposal as { kind?: string; tokenIn?: string; tokenOut?: string } | undefined;
    if (e.body?.type === "rino.decision.v1" && p?.kind === "swap" && p.tokenIn && p.tokenOut) swaps.set(String(e.body.decision), { tokenIn: p.tokenIn, tokenOut: p.tokenOut });
  }
  return (
    <Card title="Audit trail · Hedera Consensus Service" action={<Ext href={hashscan.topic(topicId)}>topic {topicId}</Ext>}>
      {!entries.length && <p className="text-sm text-zinc-500">No decisions logged yet.</p>}
      <ol className="divide-y divide-zinc-800">
        {entries.map((e) => {
          const decisionHash = e.body?.type === "rino.decision.v1" ? String(e.body.decision) : null;
          return (
            <li key={e.sequence} className="py-2">
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <Ext href={e.url}>#{e.sequence}</Ext>
                <span className="w-20 font-mono text-xs text-zinc-500">{time(e.consensusAt)}</span>
                <div className="flex-1">{e.body ? <Summary body={e.body} swap={swaps.get(String(e.body.decision))} /> : <span className="text-zinc-500">{e.raw}</span>}</div>
                {decisionHash && (
                  <button type="button" className="text-xs text-sky-400 hover:underline" onClick={() => setOpen(open === e.sequence ? null : e.sequence)}>
                    {open === e.sequence ? "hide why" : `why? ${short(decisionHash, 8)}`}
                  </button>
                )}
              </div>
              {decisionHash && open === e.sequence && (
                <div className="mt-3 rounded-lg bg-zinc-950/60 p-3">
                  {typeof e.body?.why === "string" && <p className="mb-2 text-sm italic text-zinc-400">"{e.body.why}"</p>}
                  <Detail hash={decisionHash} />
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
