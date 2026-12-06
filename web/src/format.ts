export const USDC_ID = "0.0.5449";

export const hbar = (tinybar: string | number) => (Number(tinybar) / 1e8).toLocaleString(undefined, { maximumFractionDigits: 4 });
export const usdc = (units: string | number) => (Number(units) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 4 });
export const pct = (share: number, digits = 1) => `${(share * 100).toFixed(digits)}%`;
export const short = (hash: string, n = 10) => `${hash.slice(0, n)}…`;
export const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });

const tokenName = (ref: string) => (ref === USDC_ID ? "USDC" : ref.toUpperCase() === "HBAR" || ref === "0.0.15058" ? "HBAR" : ref);
const amountOf = (ref: string, units: string) => (tokenName(ref) === "USDC" ? usdc(units) : tokenName(ref) === "HBAR" ? hbar(units) : units);

export function describeProposal(p: { kind: string; tokenIn?: string; tokenOut?: string; amountIn?: string; amountHbar?: string; amountUsdc?: string; rangePct?: number }): string {
  if (p.kind === "swap" && p.tokenIn && p.tokenOut && p.amountIn) return `Swap ${amountOf(p.tokenIn, p.amountIn)} ${tokenName(p.tokenIn)} → ${tokenName(p.tokenOut)}`;
  if (p.kind === "add_liquidity") return `Add liquidity: ${hbar(p.amountHbar ?? 0)} HBAR + ${usdc(p.amountUsdc ?? 0)} USDC, ±${p.rangePct}%`;
  return "Hold";
}

export const hashscan = {
  account: (id: string) => `https://hashscan.io/testnet/account/${id}`,
  topic: (id: string) => `https://hashscan.io/testnet/topic/${id}`,
  schedule: (id: string) => `https://hashscan.io/testnet/schedule/${id}`,
  tx: (id: string) => `https://hashscan.io/testnet/transaction/${id}`,
};
