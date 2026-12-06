import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { setEnvValues } from "../src/lib/hedera.ts";

/**
 * Copies the API's runtime configuration from .env into the linked Vercel project (production).
 * Values go through stdin, never argv or logs. Deliberately NOT uploaded: HEDERA_PRIVATE_KEY (the
 * operator/admin key; the API never needs it) and SIGNER_PRIVATE_KEY (the human co-signer lives in HashPack).
 */
const FROM_ENV = [
  "HEDERA_NETWORK",
  "HEDERA_ACCOUNT_ID",
  "MIRROR_NODE_URL",
  "SIGNER_ACCOUNT_ID",
  "OPERATING_ACCOUNT_ID",
  "AGENT_PRIVATE_KEY",
  "VAULT_ACCOUNT_ID",
  "HCS_TOPIC_ID",
  "HARNESS_CONTRACT_ID",
  "NAIVE_ACCOUNT_ID",
  "NAIVE_PRIVATE_KEY",
  "OPENAI_API_KEY",
  "OPENAI_MODEL",
  "PYTH_API_KEY",
  "WALLETCONNECT_PROJECT_ID",
];

let adminToken = process.env.VERCEL_ADMIN_TOKEN;
if (!adminToken) {
  adminToken = randomBytes(18).toString("base64url");
  setEnvValues({ VERCEL_ADMIN_TOKEN: adminToken });
  console.log("Generated an admin token for the deployment (saved in .env as VERCEL_ADMIN_TOKEN)");
}

const baselinePath = "data/premium-baseline.json";
const baseline = existsSync(baselinePath) ? String((JSON.parse(readFileSync(baselinePath, "utf8")) as { premium: number }).premium) : "";

const values: Record<string, string | undefined> = Object.fromEntries(FROM_ENV.map((k) => [k, process.env[k]]));
Object.assign(values, { ADMIN_TOKEN: adminToken, PREMIUM_BASELINE: baseline, RINO_DATA_DIR: "/tmp/rino-data" });

for (const [name, value] of Object.entries(values)) {
  if (!value) {
    console.log(`skip   ${name} (empty)`);
    continue;
  }
  try {
    execFileSync("vercel", ["env", "rm", name, "production", "--yes"], { stdio: "ignore" });
  } catch {}
  execFileSync("vercel", ["env", "add", name, "production"], { input: value, stdio: ["pipe", "ignore", "inherit"] });
  console.log(`set    ${name}`);
}
console.log("Done. Rebuild and deploy: npm run build:vercel && vercel deploy --prebuilt --prod");
