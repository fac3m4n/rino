import { CheckIcon, PenLineIcon, PlayIcon, ShieldAlertIcon, WalletIcon } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { api, isCancelled, type Approval, type Config, type SettleOutcome } from "../api";
import { amount, ago, describeProposal, hashscan, proposalHbar, short } from "../format";
import type { Wallet } from "../wallet";
import { CheckList, CheckSummary, Ext, Links, SectionHeader } from "./shared";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "./ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "./ui/empty";
import { Spinner } from "./ui/spinner";
import { toast } from "./ui/toast";

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl bg-muted/40 p-4">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-xl font-semibold tracking-tight tabular-nums">{value}</span>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

function Step({ n, done, children }: { n: number; done: boolean; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-2.5">
      <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-full border font-mono text-xs", done ? "border-success/40 bg-success/15 text-success" : "text-muted-foreground")} aria-hidden="true">
        {done ? <CheckIcon className="size-3" /> : n}
      </span>
      <span className={cn(!done && "text-muted-foreground")}>{children}</span>
    </li>
  );
}

function ApprovalCard({ approval: a, config, wallet, account, busy, onCosign }: { approval: Approval; config: Config; wallet: Wallet | null; account: string | null; busy: boolean; onCosign: () => void }) {
  const p = a.preview;
  const swap = a.proposal.kind === "swap" ? a.proposal : null;
  const size = proposalHbar(a.proposal);
  const lossBps = swap && p?.exitReturn ? Math.round((1 - Number(p.exitReturn) / Number(swap.amountIn)) * 10_000) : null;
  const stillPasses = p?.verdict === "PASS";
  const isSigner = account === config.accounts.signer;

  return (
    <Card className="ring-2 ring-primary/70">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-lg">
          <PenLineIcon className="size-5 text-brand" aria-hidden="true" />
          {describeProposal(a.proposal)}
        </CardTitle>
        <CardDescription className="text-pretty">
          {size ? `${size} HBAR is over the ${config.policy.limits.autoExecuteMaxHbar} HBAR the agents may move alone.` : "This move needs a human."} Rino scheduled the vault transfer on Hedera; it only runs once the signer approves.
        </CardDescription>
        <CardAction className="flex flex-col items-end gap-1">
          <Ext href={hashscan.schedule(a.scheduleId)} className="font-mono text-xs">
            schedule {a.scheduleId}
          </Ext>
          <span className="font-mono text-[11px] text-muted-foreground">decision {short(a.decisionHash, 8)}</span>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">If you sign now. Re-simulated against live Hedera state on every refresh; requested {ago(a.createdAt)}.</p>
          {swap && p ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <Tile label="The vault sends" value={amount(swap.tokenIn, swap.amountIn)} />
              <Tile label="It receives about" value={p.expectedOut ? amount(swap.tokenOut, p.expectedOut) : "unknown"} hint="exact-call simulation" />
              <Tile label="Selling straight back returns" value={p.exitReturn ? amount(swap.tokenIn, p.exitReturn) : "unknown"} hint={lossBps !== null ? `${lossBps} bps round-trip cost${p.exitScaled ? ", rehearsed smaller" : ""}` : undefined} />
            </div>
          ) : (
            <p className="text-muted-foreground">No preview for this kind of move.</p>
          )}
          {p && (
            <div className="flex flex-col gap-2">
              <span className="flex items-center gap-2 text-sm font-medium">
                Risk re-check <CheckSummary checks={p.checks} />
              </span>
              <CheckList checks={p.checks} onlyIssues />
            </div>
          )}
        </div>
        <div className="flex flex-col gap-4 rounded-xl bg-muted/40 p-4">
          <span className="font-medium">How approval works</span>
          <ol className="flex flex-col gap-3 text-sm">
            <Step n={1} done={Boolean(account)}>
              Connect the signer's HashPack ({config.accounts.signer})
            </Step>
            <Step n={2} done={false}>
              Approve the scheduled transfer: {a.signatures} signature{a.signatures === 1 ? "" : "s"} so far
            </Step>
            <Step n={3} done={false}>
              Rino re-simulates, swaps, and returns the proceeds to the vault
            </Step>
          </ol>
          {account && !isSigner && <p className="text-xs text-warning">Connected as {account}, not the signer. Hedera will reject this signature.</p>}
        </div>
      </CardContent>
      <CardFooter className="flex-wrap gap-3">
        {!stillPasses && p ? (
          <Alert variant="destructive">
            <ShieldAlertIcon />
            <AlertTitle>Don't sign</AlertTitle>
            <AlertDescription>The move no longer passes the risk re-check. Rino will refuse to execute it.</AlertDescription>
          </Alert>
        ) : account ? (
          <Button size="lg" onClick={onCosign} disabled={busy}>
            {busy ? <Spinner data-icon="inline-start" /> : <PenLineIcon data-icon="inline-start" />}
            {busy ? "Waiting for HashPack…" : "Co-sign in HashPack"}
          </Button>
        ) : (
          <Button size="lg" onClick={() => wallet?.open()} disabled={!wallet}>
            <WalletIcon data-icon="inline-start" />
            Connect HashPack to approve
          </Button>
        )}
        <span className="text-xs text-muted-foreground">The schedule expires if nobody signs; nothing moves without the signature.</span>
      </CardFooter>
    </Card>
  );
}

export function Approvals({ config, approvals, wallet, account, onChanged }: { config: Config; approvals: Approval[]; wallet: Wallet | null; account: string | null; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [settled, setSettled] = useState<SettleOutcome[]>([]);
  const waiting = approvals.filter((a) => a.status === "waiting");
  const executed = approvals.filter((a) => a.status === "executed");

  async function cosign(a: Approval) {
    if (!wallet || !account) return;
    setBusy(a.scheduleId);
    try {
      const { transaction } = await api.signTransaction(a.scheduleId, account);
      const { transactionId } = await wallet.signAndExecute(account, transaction);
      toast.add({ title: "Co-signed in HashPack", description: transactionId ? `Transaction ${transactionId}. Settling…` : "Settling…", type: "success" });
      await new Promise((r) => setTimeout(r, 5000));
      setSettled(await api.settle());
      onChanged();
    } catch (err) {
      if (!isCancelled(err)) toast.add({ title: "Co-signing failed", description: (err as Error).message, type: "error" });
    } finally {
      setBusy(null);
    }
  }

  async function settle() {
    setBusy("settle");
    try {
      setSettled(await api.settle());
      onChanged();
    } catch (err) {
      if (!isCancelled(err)) toast.add({ title: "Settling failed", description: (err as Error).message, type: "error" });
    } finally {
      setBusy(null);
    }
  }

  async function requestOne() {
    setBusy("request");
    try {
      const result = await api.cycle({ execute: true, proposal: "swap-large" });
      toast.add({ title: result.action === "awaiting_cosign" ? "Co-signature requested" : `Committee verdict: ${result.decision.verdict}`, description: result.detail, type: result.action === "awaiting_cosign" ? "success" : "warning" });
      onChanged();
    } catch (err) {
      if (!isCancelled(err)) toast.add({ title: "Couldn't create the request", description: (err as Error).message, type: "error" });
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="cosign" className="flex flex-col gap-6">
      <SectionHeader
        id="cosign"
        eyebrow="04 · Human co-sign"
        title="Big moves wait for you"
        description={`Anything over ${config.policy.limits.autoExecuteMaxHbar} HBAR becomes a Hedera scheduled transaction. The agents can't release it; the signer's wallet can.`}
        action={
          executed.length > 0 && (
            <Button variant="outline" onClick={settle} disabled={busy !== null}>
              {busy === "settle" && <Spinner data-icon="inline-start" />}
              Settle {executed.length} signed move{executed.length > 1 ? "s" : ""}
            </Button>
          )
        }
      />
      {waiting.map((a) => (
        <ApprovalCard key={a.scheduleId} approval={a} config={config} wallet={wallet} account={account} busy={busy === a.scheduleId} onCosign={() => cosign(a)} />
      ))}
      {!waiting.length && (
        <Card>
          <CardContent>
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <PenLineIcon />
                </EmptyMedia>
                <EmptyTitle>Nothing waiting for your signature</EmptyTitle>
                <EmptyDescription>
                  When the committee approves a move over the cap, it shows up here with a fresh simulation of what you'd be signing.
                  {config.demoProposals.includes("swap-large") && " Try it with the scripted 40 HBAR rebalance."}
                </EmptyDescription>
              </EmptyHeader>
              {config.demoProposals.includes("swap-large") && (
                <EmptyContent>
                  <Button onClick={requestOne} disabled={busy !== null}>
                    {busy === "request" ? <Spinner data-icon="inline-start" /> : <PlayIcon data-icon="inline-start" />}
                    {busy === "request" ? "Committee deciding (about 20 s)…" : "Request a 40 HBAR co-signature"}
                  </Button>
                </EmptyContent>
              )}
            </Empty>
          </CardContent>
        </Card>
      )}
      {settled.length > 0 && (
        <div className="flex flex-col gap-3">
          {settled.map((s) => (
            <Alert key={s.scheduleId} variant={s.status === "executed" ? "success" : "warning"}>
              <AlertTitle className="flex items-center gap-2">
                <Badge variant={s.status === "executed" ? "success" : "warning"}>{s.status}</Badge>
                Schedule {s.scheduleId}
              </AlertTitle>
              <AlertDescription className="flex flex-col gap-1">
                <span>{s.detail}</span>
                <Links links={s.links} />
              </AlertDescription>
            </Alert>
          ))}
        </div>
      )}
    </section>
  );
}
