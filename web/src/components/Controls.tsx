import { useState } from "react";
import { api, type CycleResponse } from "../api";
import { DecisionView } from "./DecisionView";
import { Badge, Button, Card, Links } from "./ui";

const ACTION_TONE: Record<string, "green" | "red" | "amber" | "blue" | "zinc"> = { executed: "green", aborted: "red", awaiting_cosign: "blue", not_implemented: "amber", none: "zinc" };

export function Controls({ demoProposals, onRan }: { demoProposals: string[]; onRan: () => void }) {
  const [running, setRunning] = useState<string | null>(null);
  const [result, setResult] = useState<CycleResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [demo, setDemo] = useState(demoProposals[0] ?? "");

  async function run(label: string, body: { execute?: boolean; post?: boolean; proposal?: string }) {
    setRunning(label);
    setError(null);
    try {
      setResult(await api.cycle(body));
      onRan();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRunning(null);
    }
  }

  return (
    <Card title="Committee">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => run("dry", {})} disabled={running !== null}>
          {running === "dry" ? "Deliberating…" : "Decide (dry run)"}
        </Button>
        <Button onClick={() => run("execute", { execute: true })} disabled={running !== null}>
          {running === "execute" ? "Deciding and acting…" : "Decide & act"}
        </Button>
        <span className="mx-1 h-5 w-px bg-zinc-700" />
        <select value={demo} onChange={(e) => setDemo(e.target.value)} className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-sm" aria-label="Demo proposal">
          {demoProposals.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
        <Button variant="secondary" onClick={() => run("demo", { execute: true, proposal: demo })} disabled={running !== null || !demo}>
          {running === "demo" ? "Assessing…" : "Push proposal through risk"}
        </Button>
      </div>
      <p className="mt-2 text-xs text-zinc-500">A round takes ~20 s: live snapshot, strategist, simulations, critic. "Act" executes a PASS or requests a co-signature; everything is logged to HCS.</p>
      {error && <p className="mt-3 text-sm text-rose-300">{error}</p>}
      {result && (
        <div className="mt-4 space-y-3 border-t border-zinc-800 pt-4">
          <DecisionView decision={result.decision} receipt={result.receipt} />
          <div className="space-y-1">
            <p className="text-sm">
              <Badge tone={ACTION_TONE[result.action] ?? "zinc"}>{result.action.replace("_", " ")}</Badge> {result.detail}
            </p>
            <Links links={[...(result.logged ? [result.logged] : []), ...result.links]} />
          </div>
        </div>
      )}
    </Card>
  );
}
