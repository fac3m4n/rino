import { mkdirSync, writeFileSync } from "node:fs";
import { TopicMessageSubmitTransaction, type Client } from "@hiero-ledger/sdk";
import { agentAids } from "../identity/agents.ts";
import { dataDir, requireEnv } from "../lib/hedera.ts";

export type AuditMessage = { type: `rino.${string}.v1`; at: string } & Record<string, unknown>;

/**
 * Posts a compact message to the treasury's HCS topic (only the agent key can submit). Full documents
 * (snapshot, receipt, decision) stay off-chain under data/; the topic carries their hashes.
 */
export async function postAudit(client: Client, message: AuditMessage): Promise<{ topicId: string; sequence: number; txId: string }> {
  const topicId = requireEnv("HCS_TOPIC_ID");
  // Every message names the HCS-14 agent that produced it; actions on-chain are the Executor's.
  const signed = "by" in message ? message : { ...message, by: { executor: agentAids().executor } };
  const response = await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(JSON.stringify(signed)).execute(client);
  const receipt = await response.getReceipt(client);
  return { topicId, sequence: Number(receipt.topicSequenceNumber), txId: response.transactionId.toString() };
}

export function saveArtifact(kind: string, hash: string, value: unknown): string {
  const dir = `${dataDir()}/${kind}`;
  mkdirSync(dir, { recursive: true });
  const path = `${dir}/${hash}.json`;
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
  return path;
}

export function hashscanTopicMessage(topicId: string, sequence: number): string {
  return `https://hashscan.io/testnet/topic/${topicId}/message/${sequence}`;
}
