import { BotIcon, CopyIcon, CpuIcon, FlaskConicalIcon, KeyRoundIcon, LightbulbIcon, type LucideIcon, PlayIcon, ScaleIcon, ShieldCheckIcon } from "lucide-react";
import { useState } from "react";
import { api, isCancelled, type AgentIdentity, type Config, type CycleResponse, type TimelineEntry } from "../api";
import { describeProposal, proposalHbar } from "../format";
import { DecisionView } from "./DecisionView";
import { Ext, Links, SectionHeader } from "./shared";
import { CYCLE_STAGES, type Phase, StageProgress } from "./StageProgress";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "./ui/card";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Separator } from "./ui/separator";
import { Spinner } from "./ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import { toast } from "./ui/toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

const ROLE: Record<AgentIdentity["role"], { icon: LucideIcon; engine: "LLM" | "deterministic" }> = {
  strategist: { icon: LightbulbIcon, engine: "LLM" },
  risk: { icon: ShieldCheckIcon, engine: "deterministic" },
  critic: { icon: ScaleIcon, engine: "LLM" },
  executor: { icon: KeyRoundIcon, engine: "deterministic" },
};

function AgentCard({ agent, registration }: { agent: AgentIdentity; registration?: TimelineEntry }) {
  const { icon: Icon, engine } = ROLE[agent.role];
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary/20 text-brand">
            <Icon className="size-4" aria-hidden="true" />
          </span>
          {agent.canonical.name}
        </CardTitle>
        <CardDescription className="flex items-center gap-1.5">
          {engine === "LLM" ? <BotIcon className="size-3.5" aria-hidden="true" /> : <CpuIcon className="size-3.5" aria-hidden="true" />}
          {engine === "LLM" ? "LLM agent" : "Deterministic code, no LLM"}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        <p className="text-pretty text-muted-foreground">{agent.description}</p>
        <div className="flex flex-wrap gap-1">
          {agent.skillNames.map((s) => (
            <Badge key={s} variant="secondary">
              {s}
            </Badge>
          ))}
        </div>
      </CardContent>
      <CardFooter className="justify-between gap-2">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="xs"
                className="min-w-0 font-mono text-muted-foreground"
                onClick={() => navigator.clipboard.writeText(agent.uaid).then(() => toast.add({ title: "UAID copied", description: agent.canonical.name, type: "success" }))}
              />
            }
          >
            <CopyIcon data-icon="inline-start" />
            <span className="truncate">uaid:aid:{agent.aid.slice(0, 10)}…</span>
          </TooltipTrigger>
          <TooltipContent className="max-w-sm font-mono break-all">{agent.uaid}</TooltipContent>
        </Tooltip>
        {registration ? (
          <Ext href={registration.url} className="shrink-0 text-xs">
            HCS #{registration.sequence}
          </Ext>
        ) : (
          <Badge variant="warning">not registered</Badge>
        )}
      </CardFooter>
    </Card>
  );
}

const ACTION: Record<string, { label: string; variant: "success" | "destructive" | "info" | "warning" | "outline" }> = {
  executed: { label: "executed", variant: "success" },
  aborted: { label: "aborted", variant: "destructive" },
  awaiting_cosign: { label: "waiting for co-signature", variant: "info" },
  not_implemented: { label: "logged only", variant: "warning" },
  none: { label: "nothing to execute", variant: "outline" },
};

function proposalLabel(name: string, config: Config) {
  const p = config.proposals[name];
  if (!p) return name;
  const size = proposalHbar(p);
  const notes = [name.startsWith("trap-") ? "trap" : null, size && size > config.policy.limits.autoExecuteMaxHbar ? "over the cap" : null].filter(Boolean);
  return `${describeProposal(p)}${notes.length ? ` (${notes.join(", ")})` : ""}`;
}

type Run = { label: "dry" | "act" | "scripted"; result: CycleResponse | null; error: string | null; phase: Phase };

export function Committee({ config, timeline, onRan }: { config: Config; timeline: TimelineEntry[]; onRan: () => void }) {
  const [run, setRun] = useState<Run>({ label: "dry", result: null, error: null, phase: "idle" });
  const scripted = config.demoProposals.filter((p) => !p.startsWith("trap-"));
  const [proposal, setProposal] = useState<string | null>(scripted.includes("swap-large") ? "swap-large" : (scripted[0] ?? null));
  const busy = run.phase === "running";
  const items = scripted.map((name) => ({ value: name, label: proposalLabel(name, config) }));

  async function start(label: Run["label"], body: { execute?: boolean; proposal?: string }) {
    setRun({ label, result: null, error: null, phase: "running" });
    try {
      const result = await api.cycle(body);
      setRun({ label, result, error: null, phase: "done" });
      toast.add({ title: `Committee verdict: ${result.decision.verdict}`, description: describeProposal(result.decision.proposal), type: result.decision.verdict === "PASS" ? "success" : "warning" });
      onRan();
    } catch (err) {
      setRun({ label, result: null, error: isCancelled(err) ? null : (err as Error).message, phase: isCancelled(err) ? "idle" : "error" });
    }
  }

  const registration = (uaid: string) => timeline.find((e) => e.body?.type === "rino.identity.v1" && e.body.uaid === uaid);
  const outcome = run.result ? (ACTION[run.result.action] ?? ACTION.none) : null;

  return (
    <section aria-labelledby="committee" className="flex flex-col gap-6">
      <SectionHeader
        id="committee"
        eyebrow="02 · Committee in action"
        title="Four agents, one decision"
        description={
          <>
            Two LLM agents argue the move and two deterministic agents prove and execute it. Each has an{" "}
            <Ext href="https://hol.org/docs/standards/hcs-14/">HCS-14</Ext> identity registered on chain, and every HCS message says which agent wrote it.
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {config.agents.map((a) => (
          <AgentCard key={a.role} agent={a} registration={registration(a.uaid)} />
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Run a committee round</CardTitle>
          <CardDescription>Takes about 20 seconds: live snapshot, strategist, simulations, critic. Acting writes to HCS and moves testnet funds.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <Tabs defaultValue="live">
            <TabsList variant="line">
              <TabsTrigger value="live">Let the committee decide</TabsTrigger>
              <TabsTrigger value="scripted">Push a scripted proposal</TabsTrigger>
            </TabsList>
            <TabsContent value="live" className="flex flex-col gap-3 pt-3">
              <p className="text-pretty text-muted-foreground">The strategist reads the live treasury and proposes a move. A dry run stops before anything is logged or traded.</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => start("dry", {})} disabled={busy}>
                  {busy && run.label === "dry" ? <Spinner data-icon="inline-start" /> : <FlaskConicalIcon data-icon="inline-start" />}
                  Dry run
                </Button>
                <Button onClick={() => start("act", { execute: true })} disabled={busy}>
                  {busy && run.label === "act" ? <Spinner data-icon="inline-start" /> : <PlayIcon data-icon="inline-start" />}
                  Decide and act
                </Button>
              </div>
            </TabsContent>
            <TabsContent value="scripted" className="flex flex-col gap-3 pt-3">
              <p className="text-pretty text-muted-foreground">Skip the strategist and send a fixed proposal through risk, critic and execution. The 40 HBAR rebalance is over the cap, so it ends up waiting for a co-signature.</p>
              <div className="flex flex-wrap gap-2">
                <Select items={items} value={proposal} onValueChange={(v) => setProposal(v as string)}>
                  <SelectTrigger className="min-w-72" aria-label="Scripted proposal">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {items.map((i) => (
                        <SelectItem key={i.value} value={i.value}>
                          {i.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <Button onClick={() => proposal && start("scripted", { execute: true, proposal })} disabled={busy || !proposal}>
                  {busy && run.label === "scripted" ? <Spinner data-icon="inline-start" /> : <PlayIcon data-icon="inline-start" />}
                  Send through the committee
                </Button>
              </div>
            </TabsContent>
          </Tabs>

          <StageProgress stages={CYCLE_STAGES} phase={run.phase} />

          {run.error && (
            <Alert variant="destructive">
              <AlertTitle>The round didn't finish</AlertTitle>
              <AlertDescription>{run.error}</AlertDescription>
            </Alert>
          )}

          {run.result && outcome && (
            <>
              <Separator />
              <DecisionView decision={run.result.decision} receipt={run.result.receipt} />
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-muted/40 p-4">
                <Badge variant={outcome.variant}>{outcome.label}</Badge>
                <span className="text-pretty">{run.label === "dry" ? "Dry run: nothing was logged or traded." : run.result.detail}</span>
                {run.result.action === "awaiting_cosign" && (
                  <Button size="sm" render={<a href="#cosign" />} nativeButton={false}>
                    Review and co-sign
                  </Button>
                )}
                <Links links={[...(run.result.logged ? [run.result.logged] : []), ...run.result.links]} />
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
