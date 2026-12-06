import { AccountUpdateTransaction } from "@hiero-ledger/sdk";
import { hashscanTopicMessage, postAudit } from "../src/audit/hcs.ts";
import { agentIdentities, SKILL_NAMES } from "../src/identity/agents.ts";
import { agentClient, hashscanTx, MIRROR, requireEnv } from "../src/lib/hedera.ts";

/**
 * Registers Rino's agents on-chain with HCS-14 identities: one rino.identity.v1 message per agent on the
 * audit topic (with the canonical fields, so anyone can recompute the UAID), and the Executor's UAID in the
 * operating account memo. Idempotent: agents already registered with the same UAID are skipped.
 */
const topicId = requireEnv("HCS_TOPIC_ID");
const operatingId = requireEnv("OPERATING_ACCOUNT_ID");

const res = await fetch(`${MIRROR}/api/v1/topics/${topicId}/messages?limit=100&order=desc`);
const { messages } = (await res.json()) as { messages: { message: string }[] };
const registered = new Set(
  messages.flatMap((m) => {
    try {
      const body = JSON.parse(Buffer.from(m.message, "base64").toString("utf8")) as { type?: string; uaid?: string };
      return body.type === "rino.identity.v1" && body.uaid ? [body.uaid] : [];
    } catch {
      return [];
    }
  }),
);

const client = agentClient();
try {
  for (const agent of agentIdentities()) {
    if (registered.has(agent.uaid)) {
      console.log(`${agent.role}: already registered (${agent.uaid.slice(0, 40)}…)`);
      continue;
    }
    const logged = await postAudit(client, {
      type: "rino.identity.v1",
      at: new Date().toISOString(),
      standard: "HCS-14",
      role: agent.role,
      uaid: agent.uaid,
      canonical: agent.canonical,
      skills: agent.canonical.skills.map((s) => SKILL_NAMES[s] ?? String(s)),
      description: agent.description,
      by: { self: agent.aid },
    });
    console.log(`${agent.role}: registered ${agent.uaid} (${hashscanTopicMessage(logged.topicId, logged.sequence)})`);
  }

  const executor = agentIdentities().find((a) => a.role === "executor")!;
  const memo = `uaid:aid:${executor.aid}`;
  const account = (await (await fetch(`${MIRROR}/api/v1/accounts/${operatingId}`)).json()) as { memo: string };
  if (account.memo !== memo) {
    const update = await new AccountUpdateTransaction().setAccountId(operatingId).setAccountMemo(memo).execute(client);
    await update.getReceipt(client);
    console.log(`Operating account memo set to the Executor's UAID (${hashscanTx(update.transactionId.toString())})`);
  } else {
    console.log("Operating account memo already carries the Executor's UAID");
  }
} finally {
  client.close();
}
