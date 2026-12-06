import { useState } from "react";
import { api, type Approval, type SettleOutcome } from "../api";
import { describeProposal, hashscan, hbar, short, USDC_ID, usdc } from "../format";
import type { Wallet } from "../wallet";
import { Badge, Button, Card, CheckList, Ext, Links, VerdictBadge } from "./ui";

function Outcome({ approval }: { approval: Approval }) {
  const p = approval.preview;
  if (!p || approval.proposal.kind !== "swap") return null;
  const outIsUsdc = approval.proposal.tokenOut === USDC_ID;
  const fmtOut = outIsUsdc ? usdc : hbar;
  const fmtIn = outIsUsdc ? hbar : usdc;
  const [inName, outName] = outIsUsdc ? ["HBAR", "USDC"] : ["USDC", "HBAR"];
  const lossBps = p.exitReturn ? Math.round((1 - Number(p.exitReturn) / Number(approval.proposal.amountIn)) * 10_000) : null;
  return (
    <div className="rounded-lg bg-zinc-950/60 p-3 text-sm">
      <p className="text-zinc-400">If executed now (re-simulated against live Hedera state):</p>
      <p className="mt-1">
        You receive <span className="font-semibold">≈ {p.expectedOut ? fmtOut(p.expectedOut) : "?"} {outName}</span> for {fmtIn(approval.proposal.amountIn)} {inName}.
      </p>
      {p.exitReturn && (
        <p>
          Exiting straight back returns <span className="font-semibold">≈ {fmtIn(p.exitReturn)} {inName}</span>{" "}
          <span className="text-zinc-400">
            ({lossBps} bps round-trip cost{p.exitScaled ? ", rehearsed at a smaller size" : ""})
          </span>
        </p>
      )}
    </div>
  );
}

export function Approvals({ approvals, wallet, account, onChanged }: { approvals: Approval[]; wallet: Wallet | null; account: string | null; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: "green" | "red" } | null>(null);
  const [settled, setSettled] = useState<SettleOutcome[]>([]);
  const waiting = approvals.filter((a) => a.status === "waiting");

  async function cosign(a: Approval) {
    if (!wallet || !account) return;
    setBusy(a.scheduleId);
    setMessage(null);
    try {
      const { transaction, expectedSigner } = await api.signTransaction(a.scheduleId, account);
      if (account !== expectedSigner) setMessage({ text: `Heads up: ${account} isn't the configured signer (${expectedSigner}); the network will reject its signature.`, tone: "red" });
      const { transactionId } = await wallet.signAndExecute(account, transaction);
      setMessage({ text: `Co-signed in your wallet${transactionId ? ` (${transactionId})` : ""}. Settling…`, tone: "green" });
      await new Promise((r) => setTimeout(r, 5000));
      setSettled(await api.settle());
      onChanged();
    } catch (err) {
      setMessage({ text: (err as Error).message, tone: "red" });
    } finally {
      setBusy(null);
    }
  }

  async function settleOnly() {
    setBusy("settle");
    try {
      setSettled(await api.settle());
      onChanged();
    } finally {
      setBusy(null);
    }
  }

  if (!waiting.length && !settled.length && !approvals.length) return null;
  return (
    <Card title="Awaiting human co-signature" action={approvals.some((a) => a.status === "executed") && <Button variant="secondary" onClick={settleOnly} disabled={busy !== null}>Settle executed</Button>}>
      <div className="space-y-4">
        {waiting.map((a) => (
          <div key={a.scheduleId} className="space-y-2 rounded-lg border border-sky-500/30 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-semibold">{describeProposal(a.proposal)}</span>
                {a.preview && <VerdictBadge verdict={a.preview.verdict} />}
              </div>
              <span className="text-xs text-zinc-400">
                <Ext href={hashscan.schedule(a.scheduleId)}>schedule {a.scheduleId}</Ext> · decision {short(a.decisionHash)} · {a.signatures} signature(s)
              </span>
            </div>
            <Outcome approval={a} />
            {a.preview && <CheckList checks={a.preview.checks} onlyIssues />}
            <div className="flex items-center gap-3">
              <Button onClick={() => cosign(a)} disabled={!account || busy !== null || a.preview?.verdict !== "PASS"}>
                {busy === a.scheduleId ? "Waiting for wallet…" : "Co-sign in HashPack"}
              </Button>
              {!account && <span className="text-xs text-zinc-400">Connect the signer's wallet to approve.</span>}
              {a.preview && a.preview.verdict !== "PASS" && <Badge tone="amber">Re-check no longer passes; don't sign</Badge>}
            </div>
          </div>
        ))}
        {message && <p className={`text-sm ${message.tone === "green" ? "text-emerald-300" : "text-rose-300"}`}>{message.text}</p>}
        {settled.map((s) => (
          <div key={s.scheduleId} className="text-sm">
            <p>
              <Badge tone={s.status === "executed" ? "green" : "amber"}>{s.status}</Badge> {s.detail}
            </p>
            <Links links={s.links} />
          </div>
        ))}
      </div>
    </Card>
  );
}
