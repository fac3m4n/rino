import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { Client, ContractExecuteTransaction, Hbar, PrivateKey } from "@hiero-ledger/sdk";
import type { Hex } from "viem";

// Scripts write IDs back to .env, so it must win over variables inherited from the shell
// (`node --env-file` never overrides those).
if (existsSync(".env")) Object.assign(process.env, parseEnv(readFileSync(".env", "utf8")));

export const MIRROR = process.env.MIRROR_NODE_URL ?? "https://testnet.mirrornode.hedera.com";

export const SAUCERSWAP = {
  factoryV2: "0.0.1197038",
  routerV2: "0.0.1414040",
  quoterV2: "0.0.1390002",
  whbarContract: "0.0.15057",
  whbarToken: "0.0.15058",
} as const;

export const BONZO = {
  lendingPool: "0xf67DBe9bD1B331cA379c44b5562EAa1CE831EbC2",
  dataProvider: "0x121A2AFFA5f595175E60E01EAeF0deC43Cc3b024",
} as const;

/** Local working state (artifacts, baseline). Serverless hosts point this at a writable temp dir. */
export function dataDir(): string {
  return process.env.RINO_DATA_DIR || "data";
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set in .env`);
  return value;
}

/** Long-zero EVM address for a 0.0.x entity. */
export function toAddress(entityId: string): Hex {
  const num = BigInt(entityId.split(".")[2]);
  return `0x${num.toString(16).padStart(40, "0")}`;
}

/** 0.0.x for a long-zero address; EVM-native addresses have no derivable entity ID. */
export function toEntityId(address: string): string {
  const hex = address.toLowerCase().replace(/^0x/, "");
  return hex.startsWith("000000000000000000000000") ? `0.0.${BigInt(`0x${hex}`)}` : address;
}

export function operatorKey(): PrivateKey {
  return PrivateKey.fromStringECDSA(requireEnv("HEDERA_PRIVATE_KEY").replace(/^0x/, ""));
}

export function agentKey(): PrivateKey {
  return PrivateKey.fromStringECDSA(requireEnv("AGENT_PRIVATE_KEY").replace(/^0x/, ""));
}

/** The agent acts from its operating account; it holds one of the vault's three keys. */
export function agentClient(): Client {
  if (requireEnv("HEDERA_NETWORK") !== "testnet") throw new Error("Refusing to run outside testnet");
  return Client.forTestnet().setOperator(requireEnv("OPERATING_ACCOUNT_ID"), agentKey()).setDefaultMaxTransactionFee(new Hbar(20));
}

export function operatorClient(): Client {
  if (requireEnv("HEDERA_NETWORK") !== "testnet") throw new Error("Refusing to run outside testnet");
  // Fees are priced in USD; at low testnet HBAR prices the SDK default cap is too small for file uploads.
  return Client.forTestnet()
    .setOperator(requireEnv("HEDERA_ACCOUNT_ID"), operatorKey())
    .setDefaultMaxTransactionFee(new Hbar(100));
}

export async function execute(
  client: Client,
  contractId: string,
  data: Hex,
  opts: { gas?: number; payableHbar?: number } = {},
): Promise<{ txId: string; result: Hex }> {
  const tx = new ContractExecuteTransaction()
    .setContractId(contractId)
    .setGas(opts.gas ?? 1_000_000)
    .setFunctionParameters(Buffer.from(data.slice(2), "hex"));
  if (opts.payableHbar) tx.setPayableAmount(new Hbar(opts.payableHbar));
  const response = await tx.execute(client);
  const record = await response.getRecord(client);
  return {
    txId: response.transactionId.toString(),
    result: `0x${Buffer.from(record.contractFunctionResult?.bytes ?? []).toString("hex")}`,
  };
}

export function setEnvValues(values: Record<string, string>, path = ".env"): void {
  let text = readFileSync(path, "utf8");
  for (const [name, value] of Object.entries(values)) {
    const line = `${name}=${value}`;
    const pattern = new RegExp(`^${name}=.*$`, "m");
    text = pattern.test(text) ? text.replace(pattern, line) : `${text.trimEnd()}\n${line}\n`;
  }
  writeFileSync(path, text);
}

export function hashscanTx(txId: string): string {
  return `https://hashscan.io/testnet/transaction/${txId}`;
}

/** Poll until the mirror node has indexed an entity (it lags consensus by a few seconds). */
export async function waitForMirror<T>(path: string, timeoutMs = 30_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const res = await fetch(`${MIRROR}${path}`);
    if (res.ok) return (await res.json()) as T;
    if (Date.now() > deadline) throw new Error(`Mirror node never returned ${path} (HTTP ${res.status})`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}

export async function mirror<T>(path: string): Promise<T> {
  const res = await fetch(`${MIRROR}${path}`);
  if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

export type SimResult = { ok: true; result: Hex } | { ok: false; status: number; error: string };

/** Transient simulation through the mirror node's /api/v1/contracts/call. */
export async function simulate(params: { from?: Hex; to: Hex; data: Hex; value?: bigint; gas?: number; block?: string; estimate?: boolean }): Promise<SimResult> {
  const res = await fetch(`${MIRROR}/api/v1/contracts/call`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      block: params.block ?? "latest",
      data: params.data,
      estimate: params.estimate ?? false,
      from: params.from,
      to: params.to,
      gas: params.gas ?? 3_000_000,
      value: params.value ? Number(params.value) : undefined,
    }),
  });
  const body = await res.text();
  if (res.ok) return { ok: true, result: (JSON.parse(body) as { result: Hex }).result };
  return { ok: false, status: res.status, error: body };
}
