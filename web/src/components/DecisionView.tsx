import { LightbulbIcon, type LucideIcon, ScaleIcon, ShieldCheckIcon, ShrinkIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { Decision, Receipt, StrategistOption } from "../api";
import { describeProposal, proposalHbar } from "../format";
import { CheckList, CheckSummary, VerdictBadge } from "./shared";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Progress, ProgressLabel, ProgressValue } from "./ui/progress";

const ACTION_LABEL: Record<string, string> = { swap_hbar_to_usdc: "Swap HBAR → USDC", swap_usdc_to_hbar: "Swap USDC → HBAR", add_liquidity: "Add liquidity", hold: "Hold" };

function optionSize(o: StrategistOption) {
  return [o.amountHbar ? `${o.amountHbar} HBAR` : null, o.amountUsdc ? `${o.amountUsdc} USDC` : null, o.rangePct ? `±${o.rangePct}%` : null].filter(Boolean).join(" + ");
}

function Column({ icon: Icon, step, title, aside, children }: { icon: LucideIcon; step: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-xl bg-muted/40 p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 font-medium">
          <span className="flex size-7 items-center justify-center rounded-lg bg-primary/20 text-brand">
            <Icon className="size-3.5" aria-hidden="true" />
          </span>
          <span className="font-mono text-xs text-muted-foreground">{step}</span>
          {title}
        </span>
        {aside}
      </div>
      {children}
    </div>
  );
}

/** The "why" behind one committee round: strategist options, the risk receipt, and the critic. */
export function DecisionView({ decision, receipt }: { decision: Decision; receipt?: Receipt | null }) {
  const s = decision.strategist;
  const scripted = s.options.length === 0;
  const size = proposalHbar(decision.proposal);
  const before = decision.shrunkBy && size ? size / decision.shrunkBy : null;

  return (
    <div className="@container flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <VerdictBadge verdict={decision.verdict} human={decision.requiresHuman} />
        <span className="text-lg font-medium">{describeProposal(decision.proposal)}</span>
      </div>

      <div className="grid gap-3 @4xl:grid-cols-3">
        <Column icon={LightbulbIcon} step="01" title="Strategist" aside={decision.model && !scripted ? <Badge variant="outline">{decision.model}</Badge> : <Badge variant="outline">scripted</Badge>}>
          {scripted ? (
            <p className="text-pretty text-muted-foreground">A scripted demo proposal skipped the strategist and went straight to risk: “{decision.proposal.rationale}”</p>
          ) : (
            <>
              <p className="text-pretty text-muted-foreground">{s.situation}</p>
              <ol className="flex flex-col gap-2" aria-label="Options considered">
                {s.options.map((o, i) => {
                  const chosen = i === s.chosenIndex;
                  return (
                    <li key={i} className={cn("flex flex-col gap-1 rounded-lg p-2.5 ring-1", chosen ? "bg-primary/10 ring-primary/60" : "ring-foreground/10")}>
                      <span className="flex items-center justify-between gap-2">
                        <span className={cn("font-medium", !chosen && "text-muted-foreground")}>
                          {ACTION_LABEL[o.action] ?? o.action}
                          {optionSize(o) && <span className="font-normal"> · {optionSize(o)}</span>}
                        </span>
                        {chosen ? <Badge>chosen</Badge> : <span className="font-mono text-[11px] text-muted-foreground">option {i + 1}</span>}
                      </span>
                      <span className="text-xs text-pretty text-muted-foreground">{o.expectedEffect}</span>
                    </li>
                  );
                })}
              </ol>
              <Progress value={Math.round(s.confidence * 100)}>
                <ProgressLabel className="text-xs text-muted-foreground">Confidence</ProgressLabel>
                <ProgressValue className="text-xs" />
              </Progress>
              <p className="text-sm text-pretty">{s.rationale}</p>
            </>
          )}
        </Column>

        <Column icon={ShieldCheckIcon} step="02" title="Risk agent" aside={receipt && <CheckSummary checks={receipt.checks} />}>
          {receipt && receipt.checks.length === 0 ? (
            <p className="text-pretty text-muted-foreground">Nothing to simulate: holding doesn't touch the chain.</p>
          ) : receipt ? (
            <CheckList checks={receipt.checks} />
          ) : (
            <p className="text-muted-foreground">The simulation receipt isn't available for this decision; its hash on HCS still pins it.</p>
          )}
        </Column>

        <Column
          icon={ScaleIcon}
          step="03"
          title="Critic"
          aside={decision.critique && <Badge variant={decision.critique.stance === "agree" ? "success" : decision.critique.stance === "deny" ? "destructive" : "warning"}>{decision.critique.stance}</Badge>}
        >
          {decision.critique ? (
            <>
              {decision.shrunkBy && (
                <Alert variant="warning">
                  <ShrinkIcon />
                  <AlertTitle>Shrank the move ×{decision.shrunkBy}</AlertTitle>
                  <AlertDescription>
                    {before && size ? `${before.toFixed(2)} HBAR → ${size.toFixed(2)} HBAR, then re-simulated at the new size.` : "Re-simulated at the smaller size."}
                  </AlertDescription>
                </Alert>
              )}
              <p className="text-sm text-pretty">{decision.critique.summary}</p>
              {decision.critique.concerns.length > 0 && (
                <ul className="flex list-disc flex-col gap-1 pl-4 text-xs text-muted-foreground">
                  {decision.critique.concerns.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <p className="text-pretty text-muted-foreground">{decision.verdict === "DENY" ? "Not consulted: the risk agent already denied the move, and the critic can only make decisions stricter." : "Not consulted for a hold."}</p>
          )}
        </Column>
      </div>
    </div>
  );
}
