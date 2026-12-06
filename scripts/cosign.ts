import { PrivateKey, ScheduleSignTransaction } from "@hiero-ledger/sdk";
import { hashscanTx, operatorClient, requireEnv } from "../src/lib/hedera.ts";

// Stand-in for the HashPack co-signature until the dashboard exists: node scripts/cosign.ts <scheduleId>
const scheduleId = process.argv[2];
if (!scheduleId) throw new Error("Usage: node scripts/cosign.ts <scheduleId>");

const client = operatorClient();
try {
  const signerKey = PrivateKey.fromStringECDSA(requireEnv("SIGNER_PRIVATE_KEY").replace(/^0x/, ""));
  const response = await (await new ScheduleSignTransaction().setScheduleId(scheduleId).freezeWith(client).sign(signerKey)).execute(client);
  await response.getReceipt(client);
  console.log(`Signer ${requireEnv("SIGNER_ACCOUNT_ID")} co-signed ${scheduleId} (${hashscanTx(response.transactionId.toString())})`);
} finally {
  client.close();
}
