import { Hbar, ScheduleCreateTransaction, TransferTransaction, type Client } from "@hiero-ledger/sdk";
import { TOKENS } from "../config.ts";
import { requireEnv } from "../lib/hedera.ts";
import { saveArtifact } from "../audit/hcs.ts";
import type { Proposal } from "../risk/types.ts";
import { resolveToken } from "../risk/tokens.ts";

export type PendingApproval = { scheduleId: string; txId: string; decisionHash: string; proposal: Proposal; tokenId: string; amount: string; createdAt: string };

/**
 * Large move: schedule the vault -> operating transfer that funds it. The agent's key (one of the vault's
 * 2-of-3) signs on creation; it executes only once a human signer co-signs, e.g. in HashPack.
 */
export async function requestApproval(client: Client, p: Exclude<Proposal, { kind: "hold" }>, decisionHash: string): Promise<PendingApproval> {
  if (p.kind !== "swap") throw new Error("Only swaps can be scheduled for approval so far");
  const vault = requireEnv("VAULT_ACCOUNT_ID");
  const operating = requireEnv("OPERATING_ACCOUNT_ID");
  const tokenId = resolveToken(p.tokenIn);
  const amount = BigInt(p.amountIn);

  const transfer = new TransferTransaction();
  if (tokenId === TOKENS.WHBAR.id) transfer.addHbarTransfer(vault, Hbar.fromTinybars(`-${amount}`)).addHbarTransfer(operating, Hbar.fromTinybars(amount.toString()));
  else transfer.addTokenTransfer(tokenId, vault, -amount).addTokenTransfer(tokenId, operating, amount);

  const response = await new ScheduleCreateTransaction()
    .setScheduledTransaction(transfer)
    .setScheduleMemo(`rino decision ${decisionHash.slice(0, 16)}`)
    .execute(client);
  const scheduleId = (await response.getReceipt(client)).scheduleId!.toString();
  const pending = { scheduleId, txId: response.transactionId.toString(), decisionHash, proposal: p, tokenId, amount: amount.toString(), createdAt: new Date().toISOString() };
  saveArtifact("pending", scheduleId, pending);
  return pending;
}
