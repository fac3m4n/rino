import { useState } from "react";
import { api, type SideBySide as Result } from "../api";
import { describeProposal } from "../format";
import { Badge, Button, Card, CheckList, Ext, VerdictBadge } from "./ui";

/** The same proposal, run by an agent with no risk layer and by Rino. Both act on testnet for real. */
export function SideBySide({ proposals, onRan }: { proposals: string[]; onRan: () => void }) {
  const traps = proposals.filter((p) => p.startsWith("trap-"));
  const [choice, setChoice] = useState(traps[0] ?? "");
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setRunning(true);
    setError(null);
    try {
      setResult(await api.sideBySide(choice));
      onRan();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRunning(false);
    }
  }

  if (!traps.length) return null;
  return (
    <Card
      title="Side by side · same proposal, two agents"
      action={
        <div className="flex items-center gap-2">
          <select value={choice} onChange={(e) => setChoice(e.target.value)} className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-sm" aria-label="Trap proposal">
            {traps.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <Button onClick={run} disabled={running || !choice}>
            {running ? "Both agents acting…" : "Run both agents"}
          </Button>
        </div>
      }
    >
      {error && <p className="text-sm text-rose-300">{error}</p>}
      {!result && !error && <p className="text-sm text-zinc-500">Runs a trap proposal through an agent with no risk layer and through Rino. Both trade on Hedera testnet for real.</p>}
      {result && (
        <div className="space-y-3">
          <p className="text-sm text-zinc-400">
            Proposal: <span className="text-zinc-200">{describeProposal(result.rino.decision.proposal)}</span> · "{result.rino.decision.proposal.rationale}"
          </p>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2 rounded-lg border border-rose-500/30 p-3">
              <h3 className="font-semibold">Naive agent <span className="text-sm font-normal text-zinc-400">· no simulation, no allowlist</span></h3>
              <ul className="space-y-1 text-sm">
                {result.naive.steps.map((s) => (
                  <li key={s.step}>
                    <Badge tone={s.ok ? "green" : "red"}>{s.ok ? "✓" : "✗"} {s.step}</Badge> <span className="text-zinc-300">{s.detail}</span> {s.url && <Ext href={s.url}>tx ↗</Ext>}
                  </li>
                ))}
              </ul>
              {result.naive.stuck ? (
                <p className="font-medium text-rose-300">
                  Trapped: holding {(Number(result.naive.stuck.amount) / 1e6).toLocaleString()} tokens it can't sell.
                </p>
              ) : (
                <p className="text-sm text-zinc-400">No funds stuck this time.</p>
              )}
            </div>
            <div className="space-y-2 rounded-lg border border-emerald-500/30 p-3">
              <h3 className="flex items-center gap-2 font-semibold">
                Rino <VerdictBadge verdict={result.rino.decision.verdict} human={result.rino.decision.requiresHuman} />
              </h3>
              <CheckList checks={result.rino.receipt.checks} onlyIssues />
              <p className="text-sm text-emerald-300">{result.rino.decision.verdict === "DENY" ? "No transaction sent. Treasury untouched." : result.rino.detail}</p>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
