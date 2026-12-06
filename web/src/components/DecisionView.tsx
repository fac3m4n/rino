import type { Decision, Receipt } from "../api";
import { describeProposal } from "../format";
import { Badge, CheckList, VerdictBadge } from "./ui";

/** Strategist options, risk checks, critic and final decision: the "why" behind one committee round. */
export function DecisionView({ decision, receipt }: { decision: Decision; receipt?: Receipt | null }) {
  const s = decision.strategist;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <VerdictBadge verdict={decision.verdict} human={decision.requiresHuman} />
        <span className="font-medium">{describeProposal(decision.proposal)}</span>
      </div>

      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Strategist{decision.model && s.options.length ? ` · ${decision.model} · confidence ${s.confidence}` : ""}</h3>
        <p className="text-sm text-zinc-300">{s.situation}</p>
        {s.options.length > 0 && (
          <ol className="mt-2 space-y-1">
            {s.options.map((o, i) => (
              <li key={i} className={`rounded-md px-2 py-1 text-sm ${i === s.chosenIndex ? "bg-sky-500/10 ring-1 ring-sky-500/40" : "text-zinc-400"}`}>
                <span className="font-mono text-xs">{i === s.chosenIndex ? "→ chosen" : `option ${i}`}</span>{" "}
                <span className="font-medium">
                  {o.action}
                  {o.amountHbar ? ` ${o.amountHbar} HBAR` : ""}
                  {o.amountUsdc ? ` ${o.amountUsdc} USDC` : ""}
                  {o.rangePct ? ` ±${o.rangePct}%` : ""}
                </span>
                <span className="block text-xs text-zinc-400">{o.expectedEffect}</span>
              </li>
            ))}
          </ol>
        )}
        <p className="mt-2 text-sm text-zinc-300">{s.rationale}</p>
      </div>

      {receipt && (
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Risk agent · simulation receipt</h3>
          <CheckList checks={receipt.checks} />
        </div>
      )}

      {decision.critique && (
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Critic</h3>
          <p className="text-sm">
            <Badge tone={decision.critique.stance === "agree" ? "green" : decision.critique.stance === "deny" ? "red" : "amber"}>
              {decision.critique.stance}
              {decision.shrunkBy ? ` ×${decision.shrunkBy}` : ""}
            </Badge>{" "}
            <span className="text-zinc-300">{decision.critique.summary}</span>
          </p>
          {decision.critique.concerns.length > 0 && (
            <ul className="mt-1 list-disc pl-5 text-xs text-zinc-400">
              {decision.critique.concerns.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
