import { AccountCreateTransaction, Hbar, KeyList, PrivateKey, ScheduleCreateTransaction, ScheduleSignTransaction, TransferTransaction } from "@hiero-ledger/sdk";
import { hashscanTx, mirror, operatorClient, operatorKey, requireEnv, setEnvValues } from "../../src/lib/hedera.ts";

const client = operatorClient();
const operatorId = requireEnv("HEDERA_ACCOUNT_ID");
const signerKey = PrivateKey.fromStringECDSA(requireEnv("SIGNER_PRIVATE_KEY").replace(/^0x/, ""));

type Schedule = { executed_timestamp: string | null; signatures: unknown[]; deleted: boolean };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

try {
  let vaultId = process.env.SPIKE_VAULT_ACCOUNT_ID;
  if (!vaultId) {
    // 2-of-3: agent (operator) + human signer + a spare recovery key.
    const vaultKey = new KeyList([operatorKey().publicKey, signerKey.publicKey, PrivateKey.generateECDSA().publicKey], 2);
    const create = await new AccountCreateTransaction().setKeyWithoutAlias(vaultKey).setInitialBalance(new Hbar(5)).setAccountMemo("rino vault (2-of-3)").execute(client);
    vaultId = (await create.getReceipt(client)).accountId!.toString();
    setEnvValues({ SPIKE_VAULT_ACCOUNT_ID: vaultId });
    console.log(`Created 2-of-3 vault ${vaultId} with 5 HBAR (${hashscanTx(create.transactionId.toString())})`);
  }

  const inner = new TransferTransaction().addHbarTransfer(vaultId, new Hbar(-1)).addHbarTransfer(operatorId, new Hbar(1));
  const scheduled = await new ScheduleCreateTransaction()
    .setScheduledTransaction(inner)
    .setScheduleMemo(`rino spike ${new Date().toISOString()}`)
    .execute(client);
  const scheduleId = (await scheduled.getReceipt(client)).scheduleId!.toString();
  console.log(`Agent created schedule ${scheduleId}, signed with the agent key (${hashscanTx(scheduled.transactionId.toString())})`);

  await sleep(4000);
  const before = await mirror<Schedule>(`/api/v1/schedules/${scheduleId}`);
  console.log(`After agent signature: executed=${Boolean(before.executed_timestamp)}, signatures=${before.signatures.length}`);

  const sign = await (await new ScheduleSignTransaction().setScheduleId(scheduleId).freezeWith(client).sign(signerKey)).execute(client);
  await sign.getReceipt(client);
  console.log(`Human signer co-signed (${hashscanTx(sign.transactionId.toString())})`);

  await sleep(4000);
  const after = await mirror<Schedule>(`/api/v1/schedules/${scheduleId}`);
  console.log(`After co-signature: executed=${Boolean(after.executed_timestamp)}, signatures=${after.signatures.length}`);
  console.log(`Schedule: https://hashscan.io/testnet/schedule/${scheduleId}`);
} finally {
  client.close();
}
