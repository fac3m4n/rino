import {
  AccountAllowanceApproveTransaction,
  AccountCreateTransaction,
  Hbar,
  KeyList,
  PrivateKey,
  PublicKey,
  TokenAssociateTransaction,
  TopicCreateTransaction,
} from "@hiero-ledger/sdk";
import { SAUCERSWAP, hashscanTx, operatorClient, operatorKey, requireEnv, setEnvValues, waitForMirror } from "../src/lib/hedera.ts";

const USDC = "0.0.5449";
const LP_NFT = "0.0.1310436";
const VAULT_HBAR = 100;
const OPERATING_HBAR = 30;
const ALLOWANCE = { hbar: 25, whbar: 25n * 10n ** 8n, usdc: 50n * 10n ** 6n };

type MirrorAccount = { key: { _type: string; key: string } | null; evm_address: string };
type MirrorTokens = { tokens: { token_id: string }[] };

const client = operatorClient();
const operatorId = requireEnv("HEDERA_ACCOUNT_ID");
const signerId = requireEnv("SIGNER_ACCOUNT_ID");

function step(message: string, txId?: string): void {
  console.log(txId ? `${message} (${hashscanTx(txId)})` : message);
}

async function associateMissing(accountId: string, tokens: string[], signers: PrivateKey[]): Promise<void> {
  const { tokens: held } = await waitForMirror<MirrorTokens>(`/api/v1/accounts/${accountId}/tokens?limit=100`);
  const missing = tokens.filter((t) => !held.some((h) => h.token_id === t));
  if (!missing.length) return;
  let tx = new TokenAssociateTransaction().setAccountId(accountId).setTokenIds(missing).freezeWith(client);
  for (const key of signers) tx = await tx.sign(key);
  const response = await tx.execute(client);
  await response.getReceipt(client);
  step(`Associated ${accountId} with ${missing.join(", ")}`, response.transactionId.toString());
}

try {
  // 1. Agent key: controls the operating account and is one of the vault's three keys.
  let agentKeyHex = process.env.AGENT_PRIVATE_KEY;
  if (!agentKeyHex) {
    agentKeyHex = `0x${PrivateKey.generateECDSA().toStringRaw()}`;
    setEnvValues({ AGENT_PRIVATE_KEY: agentKeyHex });
    step("Generated agent key (saved to .env as AGENT_PRIVATE_KEY)");
  }
  const agentKey = PrivateKey.fromStringECDSA(agentKeyHex.replace(/^0x/, ""));

  // 2. Operating account: the agent's hot wallet, bounded by the vault allowance.
  let operatingId = process.env.OPERATING_ACCOUNT_ID;
  if (!operatingId) {
    const response = await new AccountCreateTransaction()
      .setECDSAKeyWithAlias(agentKey)
      .setInitialBalance(new Hbar(OPERATING_HBAR))
      .setMaxAutomaticTokenAssociations(0)
      .setAccountMemo("rino operating account")
      .execute(client);
    operatingId = (await response.getReceipt(client)).accountId!.toString();
    setEnvValues({ OPERATING_ACCOUNT_ID: operatingId });
    step(`Created operating account ${operatingId} with ${OPERATING_HBAR} HBAR`, response.transactionId.toString());
  }

  // 3. Vault: 2-of-3 threshold of agent, human signer (HashPack) and admin/recovery (operator).
  let vaultId = process.env.VAULT_ACCOUNT_ID;
  if (vaultId) {
    const { key } = await waitForMirror<MirrorAccount>(`/api/v1/accounts/${vaultId}`);
    if (!key?.key.includes(agentKey.publicKey.toStringRaw())) {
      setEnvValues({ SPIKE_VAULT_ACCOUNT_ID: vaultId });
      step(`Existing vault ${vaultId} doesn't include the agent key; kept as SPIKE_VAULT_ACCOUNT_ID`);
      vaultId = undefined;
    }
  }
  if (!vaultId) {
    const signer = await waitForMirror<MirrorAccount>(`/api/v1/accounts/${signerId}`);
    if (signer.key?._type !== "ECDSA_SECP256K1") throw new Error(`Signer ${signerId} must have an ECDSA key`);
    const vaultKey = new KeyList([agentKey.publicKey, PublicKey.fromStringECDSA(signer.key.key), operatorKey().publicKey], 2);
    const response = await new AccountCreateTransaction()
      .setKeyWithoutAlias(vaultKey)
      .setInitialBalance(new Hbar(VAULT_HBAR))
      .setMaxAutomaticTokenAssociations(0)
      .setAccountMemo("rino vault (2-of-3)")
      .execute(client);
    vaultId = (await response.getReceipt(client)).accountId!.toString();
    setEnvValues({ VAULT_ACCOUNT_ID: vaultId });
    step(`Created 2-of-3 vault ${vaultId} with ${VAULT_HBAR} HBAR`, response.transactionId.toString());
  }

  // 4. Token associations. The operator pays and its signature counts toward the vault threshold.
  await associateMissing(operatingId, [SAUCERSWAP.whbarToken, USDC, LP_NFT], [agentKey]);
  await associateMissing(vaultId, [SAUCERSWAP.whbarToken, USDC], [agentKey]);

  // 5. Hard on-chain spend cap: the vault approves the operating account (re-running resets the caps).
  const allowance = await (
    await new AccountAllowanceApproveTransaction()
      .approveHbarAllowance(vaultId, operatingId, new Hbar(ALLOWANCE.hbar))
      .approveTokenAllowance(SAUCERSWAP.whbarToken, vaultId, operatingId, ALLOWANCE.whbar)
      .approveTokenAllowance(USDC, vaultId, operatingId, ALLOWANCE.usdc)
      .freezeWith(client)
      .sign(agentKey)
  ).execute(client);
  await allowance.getReceipt(client);
  step(`Vault allowance to ${operatingId}: ${ALLOWANCE.hbar} HBAR, 25 WHBAR, 50 USDC`, allowance.transactionId.toString());

  // 6. HCS audit topic: only the agent can post; the operator administers it.
  let topicId = process.env.HCS_TOPIC_ID;
  if (!topicId) {
    const response = await new TopicCreateTransaction()
      .setAdminKey(operatorKey().publicKey)
      .setSubmitKey(agentKey.publicKey)
      .setTopicMemo(`rino audit trail v1 vault=${vaultId}`)
      .execute(client);
    topicId = (await response.getReceipt(client)).topicId!.toString();
    setEnvValues({ HCS_TOPIC_ID: topicId });
    step(`Created HCS audit topic ${topicId}`, response.transactionId.toString());
  }

  const operating = await waitForMirror<MirrorAccount>(`/api/v1/accounts/${operatingId}`);
  console.log("\nRino treasury on testnet:");
  console.log(`  vault      ${vaultId}  https://hashscan.io/testnet/account/${vaultId}`);
  console.log(`  operating  ${operatingId} (${operating.evm_address})  https://hashscan.io/testnet/account/${operatingId}`);
  console.log(`  topic      ${topicId}  https://hashscan.io/testnet/topic/${topicId}`);
  console.log(`  harness    ${requireEnv("HARNESS_CONTRACT_ID")}  signer ${signerId}  admin ${operatorId}`);
} finally {
  client.close();
}
