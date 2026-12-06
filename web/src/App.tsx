import { useCallback, useEffect, useState } from "react";
import { api, type Approval, type Config, type Snapshot, type TimelineEntry } from "./api";
import { Agents } from "./components/Agents";
import { Approvals } from "./components/Approvals";
import { Controls } from "./components/Controls";
import { SideBySide } from "./components/SideBySide";
import { Timeline } from "./components/Timeline";
import { Treasury } from "./components/Treasury";
import { Button } from "./components/ui";
import type { Wallet } from "./wallet";

export function App() {
  const [config, setConfig] = useState<Config | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [timeline, setTimeline] = useState<TimelineEntry[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [account, setAccount] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (fresh = false) => {
    try {
      const [s, t, a] = await Promise.all([api.snapshot(fresh), api.timeline(), api.approvals()]);
      setSnapshot(s);
      setTimeline(t);
      setApprovals(a);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    api.config().then(setConfig).catch((err: Error) => setError(err.message));
    refresh();
    const timer = setInterval(() => refresh(), 30_000);
    return () => clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    if (!config?.walletConnectProjectId) return;
    let unsubscribe: (() => void) | undefined;
    // WalletConnect is most of the bundle; load it after the dashboard renders.
    import("./wallet")
      .then(({ createWallet }) => createWallet(config.walletConnectProjectId!))
      .then((w) => {
        setWallet(w);
        unsubscribe = w.onAccount(setAccount);
      })
      .catch((err: Error) => setError(`Wallet: ${err.message}`));
    return () => unsubscribe?.();
  }, [config?.walletConnectProjectId]);

  if (!config) return <main className="p-8 text-zinc-400">{error ?? "Connecting to the Rino API…"}</main>;

  return (
    <main className="mx-auto max-w-7xl space-y-4 p-4 md:p-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <img src="/icon-192.png" alt="" className="size-11 shrink-0" />
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              Rino <span className="text-zinc-500">· AI treasury committee</span>
            </h1>
            <p className="text-sm text-zinc-400">
              {config.policy.name} on Hedera {config.network}. Agents propose, simulate and debate; humans co-sign big moves; every decision is on HCS.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={() => refresh(true)}>
            Refresh
          </Button>
          {account ? (
            <Button variant="secondary" onClick={() => wallet?.disconnect()}>
              {account} · disconnect
            </Button>
          ) : (
            <Button onClick={() => wallet?.open()} disabled={!wallet}>
              {wallet ? "Connect HashPack" : "Wallet unavailable"}
            </Button>
          )}
        </div>
      </header>

      {error && <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-200">{error}</p>}

      <Treasury snapshot={snapshot} config={config} />
      <Agents agents={config.agents} timeline={timeline} />
      <Approvals approvals={approvals} wallet={wallet} account={account} onChanged={() => refresh(true)} />
      <SideBySide proposals={config.demoProposals} onRan={() => refresh(true)} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Controls demoProposals={config.demoProposals} onRan={() => refresh(true)} />
        <Timeline entries={timeline} topicId={config.topicId} />
      </div>
    </main>
  );
}
