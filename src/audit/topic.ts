import { gunzipSync, gzipSync } from "node:zlib";
import type { Client } from "@hiero-ledger/sdk";
import { MIRROR, requireEnv } from "../lib/hedera.ts";
import { postAudit } from "./hcs.ts";

type MirrorMessage = {
  consensus_timestamp: string;
  sequence_number: number;
  message: string;
  chunk_info: { initial_transaction_id: { account_id: string; transaction_valid_start: string }; number: number; total: number } | null;
};

export type TopicEntry = { sequence: number; consensusAt: string; chunks: number; url: string; body: Record<string, unknown> | null; raw?: string };

/** Reads the audit topic newest-first, reassembling chunked messages. */
export async function readTopic(maxMessages = 300): Promise<TopicEntry[]> {
  const topicId = requireEnv("HCS_TOPIC_ID");
  const messages: MirrorMessage[] = [];
  let next: string | null = `/api/v1/topics/${topicId}/messages?limit=100&order=desc`;
  while (next && messages.length < maxMessages) {
    const page = (await (await fetch(`${MIRROR}${next}`)).json()) as { messages: MirrorMessage[]; links?: { next: string | null } };
    messages.push(...page.messages);
    next = page.links?.next ?? null;
  }
  const groups = new Map<string, MirrorMessage[]>();
  for (const m of messages) {
    const key = m.chunk_info ? `${m.chunk_info.initial_transaction_id.account_id}@${m.chunk_info.initial_transaction_id.transaction_valid_start}` : String(m.sequence_number);
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  return [...groups.values()]
    .filter((parts) => !parts[0].chunk_info || parts.length === parts[0].chunk_info.total)
    .map((parts) => {
      parts.sort((a, b) => (a.chunk_info?.number ?? 0) - (b.chunk_info?.number ?? 0));
      const text = parts.map((p) => Buffer.from(p.message, "base64").toString("utf8")).join("");
      let body: Record<string, unknown> | null = null;
      try {
        body = JSON.parse(text) as Record<string, unknown>;
      } catch {}
      const first = parts[0];
      return {
        sequence: first.sequence_number,
        consensusAt: new Date(Number(first.consensus_timestamp.split(".")[0]) * 1000).toISOString(),
        chunks: parts.length,
        url: `https://hashscan.io/testnet/topic/${topicId}/message/${first.sequence_number}`,
        body,
        raw: body ? undefined : text.slice(0, 500),
      };
    })
    .sort((a, b) => b.sequence - a.sequence);
}

/**
 * Full decision documents (strategist output, critic, receipt) go on-chain too, gzip-compressed and chunked
 * by HCS. The compact decision message carries the hashes; this makes the reasoning itself public and
 * removes the need for server-side storage.
 */
export async function postDecisionDocument(client: Client, decisionHash: string, receiptHash: string, document: { decision: unknown; receipt: unknown }) {
  return postAudit(client, {
    type: "rino.document.v1",
    at: new Date().toISOString(),
    decision: decisionHash,
    receipt: receiptHash,
    encoding: "gzip+base64",
    data: gzipSync(JSON.stringify(document)).toString("base64"),
  });
}

export function decodeDocument(entry: TopicEntry): { decision: unknown; receipt: unknown } | null {
  if (entry.body?.type !== "rino.document.v1" || typeof entry.body.data !== "string") return null;
  return JSON.parse(gunzipSync(Buffer.from(entry.body.data, "base64")).toString("utf8")) as { decision: unknown; receipt: unknown };
}
