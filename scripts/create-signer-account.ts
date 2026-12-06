import { readFileSync, writeFileSync } from "node:fs";
import { AccountCreateTransaction, Client, Hbar, PrivateKey } from "@hiero-ledger/sdk";

const ENV_PATH = ".env";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set in ${ENV_PATH}`);
  return value;
}

async function loadOperatorKey(accountId: string, rawKey: string, mirrorUrl: string): Promise<PrivateKey> {
  const res = await fetch(`${mirrorUrl}/api/v1/accounts/${accountId}`);
  if (!res.ok) throw new Error(`Mirror node lookup for ${accountId} failed: HTTP ${res.status}`);
  const { key } = (await res.json()) as { key: { _type: string } };
  const hex = rawKey.replace(/^0x/, "");
  if (key._type === "ECDSA_SECP256K1") return PrivateKey.fromStringECDSA(hex);
  if (key._type === "ED25519") return PrivateKey.fromStringED25519(hex);
  return PrivateKey.fromStringDer(hex);
}

function setEnvValues(values: Record<string, string>): void {
  let text = readFileSync(ENV_PATH, "utf8");
  for (const [name, value] of Object.entries(values)) {
    const line = `${name}=${value}`;
    const pattern = new RegExp(`^${name}=.*$`, "m");
    text = pattern.test(text) ? text.replace(pattern, line) : `${text.trimEnd()}\n${line}\n`;
  }
  writeFileSync(ENV_PATH, text);
}

async function main(): Promise<void> {
  if (requireEnv("HEDERA_NETWORK") !== "testnet") throw new Error("Refusing to run outside testnet");
  if (process.env.SIGNER_ACCOUNT_ID) {
    console.log(`SIGNER_ACCOUNT_ID is already set (${process.env.SIGNER_ACCOUNT_ID}); nothing to do.`);
    return;
  }

  const operatorId = requireEnv("HEDERA_ACCOUNT_ID");
  const mirrorUrl = requireEnv("MIRROR_NODE_URL");
  const operatorKey = await loadOperatorKey(operatorId, requireEnv("HEDERA_PRIVATE_KEY"), mirrorUrl);
  const client = Client.forTestnet().setOperator(operatorId, operatorKey);

  try {
    const signerKey = PrivateKey.generateECDSA();
    const receipt = await (
      await new AccountCreateTransaction()
        .setECDSAKeyWithAlias(signerKey)
        .setInitialBalance(new Hbar(Number(process.argv[2] ?? 10)))
        .setAccountMemo("rino signer")
        .execute(client)
    ).getReceipt(client);

    const signerId = receipt.accountId!.toString();
    setEnvValues({ SIGNER_ACCOUNT_ID: signerId, SIGNER_PRIVATE_KEY: `0x${signerKey.toStringRaw()}` });

    console.log(`Created signer account ${signerId}`);
    console.log(`EVM address: 0x${signerKey.publicKey.toEvmAddress()}`);
    console.log(`HashScan: https://hashscan.io/testnet/account/${signerId}`);
    console.log(`Private key written to ${ENV_PATH} as SIGNER_PRIVATE_KEY (ECDSA, hex).`);
  } finally {
    client.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
