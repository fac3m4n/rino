import { PenLineIcon, PlugZapIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, type Approval, type Config, type Snapshot, type TimelineEntry } from "./api";
import { AdminTokenDialog } from "./components/AdminTokenDialog";
import { Approvals } from "./components/Approvals";
import { Committee } from "./components/Committee";
import { Header } from "./components/Header";
import { Hero } from "./components/Hero";
import { Ext } from "./components/shared";
import { Timeline } from "./components/Timeline";
import { TrapDemo } from "./components/TrapDemo";
import { Treasury } from "./components/Treasury";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "./components/ui/alert";
import { Button } from "./components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "./components/ui/empty";
import { Spinner } from "./components/ui/spinner";
import { Toaster } from "./components/ui/toast";
import { TooltipProvider } from "./components/ui/tooltip";
import { describeProposal, hashscan, registerTokens } from "./format";
import type { Wallet } from "./wallet";

function Boot({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <Empty>
        <EmptyHeader>
          <EmptyMedia>
            <img src="/icon-192.png" alt="" className="size-14" />
          </EmptyMedia>
          <EmptyTitle>{error ? "Can't reach the Rino API" : "Connecting to Hedera testnet…"}</EmptyTitle>
          <EmptyDescription>{error ?? "Reading the vault, the pool and the audit topic."}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          {error ? (
            <Button onClick={onRetry}>
              <PlugZapIcon data-icon="inline-start" />
              Try again
            </Button>
          ) : (
            <Spinner />
          )}
        </EmptyContent>
      </Empty>
    </main>
  );
}

export function App() {
  const [config, setConfig] = useState<Config | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [timeline, setTimeline] = useState<TimelineEntry[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [account, setAccount] = useState<string | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const loadConfig = useCallback(() => {
    setBootError(null);
    api
      .config()
      .then((c) => {
        registerTokens(c.tokens);
        setConfig(c);
      })
      .catch((err: Error) => setBootError(err.message));
  }, []);

  const refresh = useCallback(async (fresh = false) => {
    setRefreshing(true);
    try {
      const [s, t, a] = await Promise.all([api.snapshot(fresh), api.timeline(), api.approvals()]);
      setSnapshot(s);
      setTimeline(t);
      setApprovals(a);
      setLiveError(null);
    } catch (err) {
      setLiveError((err as Error).message);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadConfig();
    refresh();
    const timer = setInterval(() => refresh(), 30_000);
    return () => clearInterval(timer);
  }, [loadConfig, refresh]);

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
      .catch((err: Error) => setWalletError(err.message));
    return () => unsubscribe?.();
  }, [config?.walletConnectProjectId]);

  if (!config) return <Boot error={bootError} onRetry={loadConfig} />;

  const waiting = approvals.filter((a) => a.status === "waiting");
  const onRan = () => refresh(true);

  return (
    <TooltipProvider>
      <Toaster>
        <Header
          network={config.network}
          wallet={wallet}
          walletEnabled={Boolean(config.walletConnectProjectId) && !walletError}
          account={account}
          pending={waiting.length}
          refreshing={refreshing}
          onRefresh={onRan}
        />
        <main className="mx-auto flex max-w-7xl flex-col gap-20 px-4 pt-10 pb-16 md:px-8">
          {(liveError || waiting.length > 0 || walletError) && (
            <div className="-mb-12 flex flex-col gap-3">
              {waiting.length > 0 && (
                <Alert variant="info">
                  <PenLineIcon />
                  <AlertTitle>Waiting for your co-signature</AlertTitle>
                  <AlertDescription>
                    {describeProposal(waiting[0].proposal)}
                    {waiting.length > 1 ? ` and ${waiting.length - 1} more` : ""} is over the autonomous cap.
                  </AlertDescription>
                  <AlertAction>
                    <Button size="sm" render={<a href="#cosign" />} nativeButton={false}>
                      Review
                    </Button>
                  </AlertAction>
                </Alert>
              )}
              {liveError && (
                <Alert variant="destructive">
                  <AlertTitle>Live data is stale</AlertTitle>
                  <AlertDescription>{liveError}. Retrying every 30 seconds.</AlertDescription>
                </Alert>
              )}
              {walletError && (
                <Alert variant="warning">
                  <AlertTitle>HashPack isn't available</AlertTitle>
                  <AlertDescription>{walletError}. Everything except co-signing still works.</AlertDescription>
                </Alert>
              )}
            </div>
          )}
          <Hero config={config} snapshot={snapshot} timeline={timeline} />
          <Treasury config={config} snapshot={snapshot} />
          <Committee config={config} timeline={timeline} onRan={onRan} />
          <TrapDemo config={config} onRan={onRan} />
          <Approvals config={config} approvals={approvals} wallet={wallet} account={account} onChanged={onRan} />
          <Timeline entries={timeline} topicId={config.topicId} />
        </main>
        <footer className="border-t">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-6 text-sm text-muted-foreground md:px-8">
            <span className="flex items-center gap-2">
              <img src="/icon-192.png" alt="" className="size-5" />
              Rino · built for ETHGlobal Agentic Markets, Hedera track. Testnet only.
            </span>
            <span className="flex flex-wrap gap-4">
              <Ext href="https://github.com/fac3m4n/rino">Source</Ext>
              <Ext href={hashscan.account(config.accounts.vault)}>Vault</Ext>
              <Ext href={hashscan.topic(config.topicId)}>Audit topic</Ext>
              <Ext href={hashscan.contract(config.harnessId)}>Probe contract</Ext>
            </span>
          </div>
        </footer>
        <AdminTokenDialog />
      </Toaster>
    </TooltipProvider>
  );
}
