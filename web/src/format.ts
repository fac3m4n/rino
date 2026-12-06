import type { Proposal, TokenLabel } from "./api";

export const USDC_ID = "0.0.5449";
export const WHBAR_ID = "0.0.15058";

let tokens: Record<string, TokenLabel> = {};

/** Labels come from /api/config; until then only HBAR and USDC are known. */
export function registerTokens(labels: Record<string, TokenLabel>) {
  tokens = labels;
}

const isHbar = (ref: string) => ref.toUpperCase() === "HBAR" || ref === WHBAR_ID;

export function tokenInfo(ref: string): { id: string; symbol: string; name: string; decimals: number; allowlisted: boolean } {
  if (isHbar(ref)) return { id: WHBAR_ID, symbol: "HBAR", name: "HBAR", decimals: 8, allowlisted: true };
  const t = tokens[ref];
  if (t) return { id: ref, ...t };
  if (ref === USDC_ID) return { id: ref, symbol: "USDC", name: "USD Coin", decimals: 6, allowlisted: true };
  return { id: ref, symbol: ref, name: ref, decimals: 0, allowlisted: false };
}

const fmt = (value: number, max = 4) => value.toLocaleString(undefined, { maximumFractionDigits: max });

/** Amounts arrive as smallest-unit strings; converting to a float here is for display only. */
export const units = (raw: string | number, decimals: number, max = 4) => fmt(Number(raw) / 10 ** decimals, max);
export const hbar = (tinybar: string | number) => units(tinybar, 8);
export const usdc = (raw: string | number) => units(raw, 6);
export const amount = (ref: string, raw: string | number) => `${units(raw, tokenInfo(ref).decimals)} ${tokenInfo(ref).symbol}`;
export const usd = (value: number, digits = 2) => value.toLocaleString(undefined, { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });

export const pct = (share: number, digits = 1) => `${(share * 100).toFixed(digits)}%`;
export const short = (hash: string, n = 10) => `${hash.slice(0, n)}…`;
export const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
export const dateTime = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function ago(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86_400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86_400)}d ago`;
}

type ProposalLike = Partial<Proposal> & { kind: string; tokenIn?: string; tokenOut?: string; amountIn?: string; amountHbar?: string; amountUsdc?: string; rangePct?: number };

export function describeProposal(p: ProposalLike): string {
  if (p.kind === "swap" && p.tokenIn && p.tokenOut && p.amountIn) return `Swap ${amount(p.tokenIn, p.amountIn)} → ${tokenInfo(p.tokenOut).symbol}`;
  if (p.kind === "add_liquidity") return `Add liquidity: ${hbar(p.amountHbar ?? 0)} HBAR + ${usdc(p.amountUsdc ?? 0)} USDC, ±${p.rangePct}%`;
  return "Hold";
}

/** Proposal size in HBAR, for comparing against the autonomous cap. */
export function proposalHbar(p: ProposalLike): number | null {
  if (p.kind === "swap" && p.tokenIn && isHbar(p.tokenIn) && p.amountIn) return Number(p.amountIn) / 1e8;
  if (p.kind === "add_liquidity" && p.amountHbar) return Number(p.amountHbar) / 1e8;
  return null;
}

export const hashscan = {
  account: (id: string) => `https://hashscan.io/testnet/account/${id}`,
  token: (id: string) => `https://hashscan.io/testnet/token/${id}`,
  topic: (id: string) => `https://hashscan.io/testnet/topic/${id}`,
  schedule: (id: string) => `https://hashscan.io/testnet/schedule/${id}`,
  contract: (id: string) => `https://hashscan.io/testnet/contract/${id}`,
  tx: (id: string) => `https://hashscan.io/testnet/transaction/${id}`,
};
