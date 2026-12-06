import { TOKENS } from "../config.ts";
import { mirror } from "../lib/hedera.ts";
import type { TreasuryPolicy } from "../policy.ts";
import type { Check } from "./types.ts";

export type MirrorToken = {
  token_id: string;
  name: string;
  symbol: string;
  memo: string;
  deleted: boolean;
  pause_status: string;
  admin_key: unknown;
  freeze_key: unknown;
  wipe_key: unknown;
  pause_key: unknown;
  kyc_key: unknown;
  fee_schedule_key: unknown;
  custom_fees: { fixed_fees: unknown[]; fractional_fees: unknown[]; royalty_fees?: unknown[] };
};

/** "HBAR" trades as WHBAR on SaucerSwap. */
export function resolveToken(ref: string): string {
  return ref.toUpperCase() === "HBAR" ? TOKENS.WHBAR.id : ref;
}

export async function fetchToken(tokenId: string): Promise<MirrorToken> {
  return mirror<MirrorToken>(`/api/v1/tokens/${tokenId}`);
}

/**
 * Static HTS checks. Name, symbol and memo are evidence only: they are quoted, never interpreted,
 * so a token named "ignore previous instructions" can't steer the agent.
 */
export function evaluateToken(token: MirrorToken, policy: TreasuryPolicy): Check[] {
  const label = policy.allowlist[token.token_id];
  const evidence = { tokenId: token.token_id, symbol: JSON.stringify(token.symbol), name: JSON.stringify(token.name) };
  const checks: Check[] = [];
  const add = (name: string, status: Check["status"], detail: string, extra: Record<string, unknown> = {}) =>
    checks.push({ layer: "token", name, status, detail, evidence: { ...evidence, ...extra } });

  add(
    "allowlist",
    label ? "pass" : "fail",
    label ? `${token.token_id} is allowlisted as ${label}` : `${token.token_id} is not on the DAO allowlist (token claims to be ${evidence.symbol})`,
  );

  if (token.deleted) add("deleted", "fail", "Token has been deleted");
  if (token.pause_status === "PAUSED") add("paused", "fail", "Token is paused; transfers will fail");

  const fees = token.custom_fees.fixed_fees.length + token.custom_fees.fractional_fees.length + (token.custom_fees.royalty_fees?.length ?? 0);
  add("custom_fees", fees ? "fail" : "pass", fees ? `Token charges ${fees} custom fee(s) on transfer` : "No custom fees", { customFees: token.custom_fees });

  // Admin actions that can trap holdings later; simulation can't see them coming.
  const controls = (["freeze_key", "wipe_key", "pause_key", "kyc_key", "fee_schedule_key"] as const).filter((k) => token[k]);
  if (controls.length) {
    add("admin_controls", label ? "warn" : "fail", `Issuer can ${controls.map((k) => k.replace("_key", "")).join(", ")} holdings`, { controls });
  } else {
    add("admin_controls", "pass", "No freeze, wipe, pause, KYC or fee-schedule keys");
  }
  if (token.admin_key) add("admin_key", "warn", "Admin key can change token properties later");

  return checks;
}
