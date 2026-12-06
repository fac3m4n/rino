import { LogOutIcon, RefreshCwIcon, WalletIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Wallet } from "../wallet";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

const NAV = [
  { href: "#treasury", label: "Treasury" },
  { href: "#committee", label: "Committee" },
  { href: "#trap", label: "Trap demo" },
  { href: "#cosign", label: "Co-sign" },
  { href: "#audit", label: "Audit trail" },
];

type Props = {
  network: string;
  wallet: Wallet | null;
  walletEnabled: boolean;
  account: string | null;
  pending: number;
  refreshing: boolean;
  onRefresh: () => void;
};

export function Header({ network, wallet, walletEnabled, account, pending, refreshing, onRefresh }: Props) {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-4 px-4 md:px-8">
        <a href="#top" className="flex items-center gap-2.5" aria-label="Rino home">
          <img src="/icon-192.png" alt="" className="size-8" />
          <span className="text-lg font-semibold tracking-tight">Rino</span>
        </a>
        <Badge variant="outline" className="hidden gap-1.5 sm:inline-flex">
          <span className="size-1.5 rounded-full bg-success" aria-hidden="true" />
          Hedera {network}
        </Badge>
        <nav aria-label="Sections" className="ml-4 hidden items-center gap-1 lg:flex">
          {NAV.map((n) => (
            <Button key={n.href} variant="ghost" size="sm" render={<a href={n.href} />} nativeButton={false} className="text-muted-foreground">
              {n.label}
              {n.href === "#cosign" && pending > 0 && <Badge>{pending}</Badge>}
            </Button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <Tooltip>
            <TooltipTrigger render={<Button variant="ghost" size="icon" onClick={onRefresh} disabled={refreshing} aria-label="Refresh live state" />}>
              <RefreshCwIcon className={cn(refreshing && "animate-spin")} />
            </TooltipTrigger>
            <TooltipContent>Re-read balances, prices and HCS</TooltipContent>
          </Tooltip>
          {account ? (
            <div className="flex items-center gap-1">
              <Badge variant="success" className="h-8 gap-1.5 rounded-lg px-2.5 font-mono">
                <WalletIcon data-icon="inline-start" />
                {account}
              </Badge>
              <Tooltip>
                <TooltipTrigger render={<Button variant="ghost" size="icon" onClick={() => wallet?.disconnect()} aria-label="Disconnect wallet" />}>
                  <LogOutIcon />
                </TooltipTrigger>
                <TooltipContent>Disconnect</TooltipContent>
              </Tooltip>
            </div>
          ) : (
            <Button onClick={() => wallet?.open()} disabled={!wallet}>
              {walletEnabled && !wallet ? <Spinner data-icon="inline-start" /> : <WalletIcon data-icon="inline-start" />}
              {walletEnabled ? "Connect HashPack" : "Wallet unavailable"}
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}
