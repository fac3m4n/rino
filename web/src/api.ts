/** Minimal client for the Rino API (src/api/router.ts). Types mirror only what the dashboard reads. */

export type Check = { layer: string; name: string; status: "pass" | "warn" | "fail" | "unknown"; detail: string };
export type Link = { label: string; url: string };
export type Proposal =
  | { kind: "swap"; tokenIn: string; tokenOut: string; amountIn: string; rationale: string }
  | { kind: "add_liquidity"; amountHbar: string; amountUsdc: string; rangePct: number; rationale: string }
  | { kind: "hold"; rationale: string };

export type Config = {
  network: string;
  walletConnectProjectId: string | null;
  accounts: { vault: string; operating: string; signer: string; admin: string };
  topicId: string;
  harnessId: string;
  policy: { name: string; allocation: { targetHbarShare: number; bandPct: number }; limits: Record<string, number> };
  demoProposals: string[];
  proposals: Record<string, Proposal>;
  tokens: Record<string, TokenLabel>;
  agents: AgentIdentity[];
};

export type TokenLabel = { symbol: string; name: string; decimals: number; allowlisted: boolean };

export type AgentIdentity = {
  role: "strategist" | "risk" | "critic" | "executor";
  uaid: string;
  aid: string;
  description: string;
  skillNames: string[];
  canonical: { registry: string; name: string; version: string; protocol: string; nativeId: string; skills: number[] };
};

export type OracleReading = { source: string; pair: string; price: number | null; ageSec: number | null; fresh: boolean; error?: string };
export type Snapshot = {
  takenAt: string;
  vault: { id: string; hbar: string; whbar: string; usdc: string };
  operating: { id: string; hbar: string; whbar: string; usdc: string };
  allowance: { hbar: string; whbar: string; usdc: string };
  pool: { usdcPerHbar: number; tick: number };
  oracles: OracleReading[];
  derived: {
    hbarUsd: number | null;
    hbarUsdSources: string[];
    oracleSpreadBps: number | null;
    poolPremium: number | null;
    valueUsdcAtPool: number;
    hbarShareAtPool: number;
  };
  hash: string;
};

export type StrategistOption = { action: string; amountHbar: number; amountUsdc: number; rangePct: number | null; expectedEffect: string; risks: string };
export type Decision = {
  decidedAt: string;
  model: string | null;
  strategist: { situation: string; options: StrategistOption[]; chosenIndex: number; confidence: number; rationale: string };
  proposal: Proposal;
  critique: { stance: "agree" | "shrink" | "deny"; sizeMultiplier: number; concerns: string[]; summary: string } | null;
  shrunkBy: number | null;
  verdict: "PASS" | "DENY" | "UNKNOWN";
  requiresHuman: boolean;
  receiptHash: string;
  hash: string;
};
export type Receipt = { verdict: string; requiresHuman: boolean; checks: Check[]; hash: string };

export type CycleResponse = { logged: Link | null; action: string; detail: string; links: Link[]; decision: Decision; receipt: Receipt };

export type Approval = {
  scheduleId: string;
  decisionHash: string;
  proposal: Proposal;
  tokenId: string;
  amount: string;
  createdAt: string;
  status: "waiting" | "executed" | "deleted";
  signatures: number;
  preview: { verdict: string; requiresHuman: boolean; expectedOut: string | null; exitReturn: string | null; exitScaled: boolean; checks: Check[] } | null;
};

export type NaiveStep = { step: string; ok: boolean; detail: string; url?: string };
export type SideBySide = {
  rino: CycleResponse;
  naive: { decision: { execute: boolean; reasoning: string }; steps: NaiveStep[]; stuck: { tokenId: string; amount: string } | null };
};

export type TimelineEntry = { sequence: number; consensusAt: string; chunks: number; url: string; body: Record<string, unknown> | null; raw?: string };
export type SettleOutcome = { scheduleId: string; status: string; detail: string; links: Link[] };

const TOKEN_KEY = "rino-admin-token";

let askForToken: (retry: boolean) => Promise<string | null> = async () => null;

/** The dashboard registers a dialog that resolves with the entered token, or null if cancelled. */
export function onAdminTokenNeeded(handler: (retry: boolean) => Promise<string | null>) {
  askForToken = handler;
}

/** Actions that spend testnet funds need the deployment's admin token; read-only views never do. */
async function request<T>(path: string, init?: RequestInit, attempt = 0): Promise<T> {
  const token = localStorage.getItem(TOKEN_KEY);
  const res = await fetch(path, { ...init, headers: { "content-type": "application/json", ...(token ? { "x-rino-admin": token } : {}), ...init?.headers } });
  const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (res.status === 401) {
    localStorage.removeItem(TOKEN_KEY);
    const entered = attempt < 3 ? await askForToken(attempt > 0) : null;
    if (entered) {
      localStorage.setItem(TOKEN_KEY, entered.trim());
      return request<T>(path, init, attempt + 1);
    }
    throw Object.assign(new Error("Cancelled: this action needs the admin token"), { cancelled: true });
  }
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${res.status}`);
  return body as T;
}

/** True when the user dismissed the admin token dialog; callers reset quietly instead of showing an error. */
export const isCancelled = (err: unknown) => Boolean((err as { cancelled?: boolean })?.cancelled);

export const api = {
  config: () => request<Config>("/api/config"),
  snapshot: (fresh = false) => request<Snapshot>(`/api/snapshot${fresh ? "?fresh" : ""}`),
  timeline: () => request<TimelineEntry[]>("/api/timeline"),
  approvals: () => request<Approval[]>("/api/approvals"),
  decision: (hash: string) => request<Decision>(`/api/artifacts/decisions/${hash}`),
  receipt: (hash: string) => request<Receipt>(`/api/artifacts/receipts/${hash}`),
  cycle: (body: { execute?: boolean; post?: boolean; proposal?: string }) => request<CycleResponse>("/api/cycle", { method: "POST", body: JSON.stringify(body) }),
  settle: () => request<SettleOutcome[]>("/api/settle", { method: "POST" }),
  sideBySide: (proposal: string) => request<SideBySide>("/api/demo/side-by-side", { method: "POST", body: JSON.stringify({ proposal }) }),
  signTransaction: (scheduleId: string, accountId: string) =>
    request<{ transaction: string; expectedSigner: string }>(`/api/approvals/${scheduleId}/sign-transaction`, { method: "POST", body: JSON.stringify({ accountId }) }),
};
