import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize } from "node:path";
import { AccountId, ScheduleSignTransaction, TransactionId } from "@hiero-ledger/sdk";
import { listPending, runCycle, settlePending } from "./actions.ts";
import { postAudit } from "./audit/hcs.ts";
import { agentIdentities, SKILL_NAMES } from "./identity/agents.ts";
import { agentClient, MIRROR, requireEnv } from "./lib/hedera.ts";
import { runNaive } from "./naive.ts";
import { observe, type TreasurySnapshot } from "./observer/snapshot.ts";
import { loadPolicy } from "./policy.ts";
import { assess } from "./risk/assess.ts";
import type { Proposal } from "./risk/types.ts";

const PORT = Number(process.env.PORT ?? 8787);
const WEB_DIST = "web/dist";
const HEX64 = /^[0-9a-f]{64}$/;
const ENTITY = /^0\.0\.\d+$/;

let snapshotCache: { at: number; value: TreasurySnapshot } | null = null;
async function cachedSnapshot(maxAgeMs = 10_000): Promise<TreasurySnapshot> {
  if (!snapshotCache || Date.now() - snapshotCache.at > maxAgeMs) snapshotCache = { at: Date.now(), value: await observe() };
  return snapshotCache.value;
}

type MirrorMessage = { consensus_timestamp: string; sequence_number: number; message: string; chunk_info: { initial_transaction_id: { account_id: string; transaction_valid_start: string }; number: number; total: number } | null };

/** Reads the audit topic and reassembles chunked messages. */
async function timeline(limit = 100) {
  const topicId = requireEnv("HCS_TOPIC_ID");
  const res = await fetch(`${MIRROR}/api/v1/topics/${topicId}/messages?limit=${limit}&order=desc`);
  const { messages } = (await res.json()) as { messages: MirrorMessage[] };
  const groups = new Map<string, MirrorMessage[]>();
  for (const m of messages) {
    const key = m.chunk_info ? `${m.chunk_info.initial_transaction_id.account_id}@${m.chunk_info.initial_transaction_id.transaction_valid_start}` : String(m.sequence_number);
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  return [...groups.values()]
    .map((parts) => {
      parts.sort((a, b) => (a.chunk_info?.number ?? 0) - (b.chunk_info?.number ?? 0));
      const text = parts.map((p) => Buffer.from(p.message, "base64").toString("utf8")).join("");
      let body: unknown = null;
      try {
        body = JSON.parse(text);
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

/** What the human is about to approve, re-simulated against current state. */
async function approvalPreview(proposal: Proposal) {
  const receipt = await assess(proposal, await cachedSnapshot(), loadPolicy());
  const impact = receipt.checks.find((c) => c.name === "price_impact");
  const roundTrip = receipt.checks.find((c) => c.name === "round_trip");
  const amountIn = proposal.kind === "swap" ? BigInt(proposal.amountIn) : 0n;
  let exitReturn: string | null = null;
  if (roundTrip?.evidence?.probeAmount && roundTrip.evidence.returned) {
    exitReturn = ((amountIn * BigInt(roundTrip.evidence.returned as string)) / BigInt(roundTrip.evidence.probeAmount as string)).toString();
  }
  return {
    verdict: receipt.verdict,
    requiresHuman: receipt.requiresHuman,
    receiptHash: receipt.hash,
    expectedOut: (impact?.evidence?.amountOut as string | undefined) ?? null,
    exitReturn,
    exitScaled: Boolean(roundTrip?.evidence?.scaled),
    checks: receipt.checks.map(({ layer, name, status, detail }) => ({ layer, name, status, detail })),
  };
}

/** A frozen ScheduleSignTransaction paid by the signer; the wallet adds the signature and submits it. */
function scheduleSignBytes(scheduleId: string, accountId: string): string {
  const tx = new ScheduleSignTransaction()
    .setScheduleId(scheduleId)
    .setTransactionId(TransactionId.generate(accountId))
    .setNodeAccountIds([AccountId.fromString("0.0.3"), AccountId.fromString("0.0.4"), AccountId.fromString("0.0.5")])
    .freeze();
  return Buffer.from(tx.toBytes()).toString("base64");
}

function demoProposals(): string[] {
  return existsSync("demo/proposals") ? readdirSync("demo/proposals").filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, "")) : [];
}

let busy = false;
async function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  if (busy) throw Object.assign(new Error("Another committee action is running"), { status: 409 });
  busy = true;
  try {
    return await fn();
  } finally {
    busy = false;
  }
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  let text = "";
  for await (const chunk of req) text += chunk;
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

const send = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
};

const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json" };

function serveStatic(path: string, res: ServerResponse): void {
  const file = normalize(join(WEB_DIST, path === "/" ? "index.html" : path));
  const target = file.startsWith(normalize(WEB_DIST)) && existsSync(file) ? file : join(WEB_DIST, "index.html");
  if (!existsSync(target)) return send(res, 404, { error: "Dashboard not built; run `npm run web:build` or use `npm run web:dev`" });
  res.writeHead(200, { "content-type": MIME[extname(target)] ?? "application/octet-stream" });
  res.end(readFileSync(target));
}

async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");
  const parts = url.pathname.split("/").filter(Boolean);
  const method = req.method ?? "GET";

  if (!url.pathname.startsWith("/api/")) return serveStatic(url.pathname, res);

  if (method === "GET" && url.pathname === "/api/config") {
    return send(res, 200, {
      network: requireEnv("HEDERA_NETWORK"),
      walletConnectProjectId: process.env.WALLETCONNECT_PROJECT_ID ?? null,
      accounts: { vault: requireEnv("VAULT_ACCOUNT_ID"), operating: requireEnv("OPERATING_ACCOUNT_ID"), signer: requireEnv("SIGNER_ACCOUNT_ID"), admin: requireEnv("HEDERA_ACCOUNT_ID") },
      topicId: requireEnv("HCS_TOPIC_ID"),
      harnessId: requireEnv("HARNESS_CONTRACT_ID"),
      policy: loadPolicy(),
      demoProposals: demoProposals(),
      agents: agentIdentities().map((a) => ({ ...a, skillNames: a.canonical.skills.map((s) => SKILL_NAMES[s] ?? String(s)) })),
    });
  }
  if (method === "GET" && url.pathname === "/api/snapshot") return send(res, 200, await cachedSnapshot(url.searchParams.has("fresh") ? 0 : 10_000));
  if (method === "GET" && url.pathname === "/api/timeline") return send(res, 200, await timeline());

  if (method === "GET" && parts[1] === "artifacts" && parts.length === 4) {
    const [, , kind, hash] = parts;
    if (!["decisions", "receipts", "snapshots"].includes(kind) || !HEX64.test(hash)) return send(res, 400, { error: "Bad artifact reference" });
    const path = `data/${kind}/${hash}.json`;
    return existsSync(path) ? send(res, 200, JSON.parse(readFileSync(path, "utf8"))) : send(res, 404, { error: "Not stored on this server" });
  }

  if (method === "GET" && url.pathname === "/api/approvals") {
    const pending = await listPending();
    return send(res, 200, await Promise.all(pending.map(async (p) => ({ ...p, preview: p.status === "waiting" ? await approvalPreview(p.proposal) : null }))));
  }
  if (method === "POST" && parts[1] === "approvals" && parts[3] === "sign-transaction") {
    const scheduleId = parts[2];
    const { accountId } = await readBody(req);
    if (!ENTITY.test(scheduleId) || typeof accountId !== "string" || !ENTITY.test(accountId)) return send(res, 400, { error: "Bad schedule or account ID" });
    return send(res, 200, { transaction: scheduleSignBytes(scheduleId, accountId), expectedSigner: requireEnv("SIGNER_ACCOUNT_ID") });
  }

  if (method === "POST" && url.pathname === "/api/cycle") {
    const body = await readBody(req);
    let proposal: Proposal | undefined;
    if (typeof body.proposal === "string") {
      if (!demoProposals().includes(body.proposal)) return send(res, 400, { error: "Unknown demo proposal" });
      proposal = JSON.parse(readFileSync(`demo/proposals/${body.proposal}.json`, "utf8")) as Proposal;
    }
    const outcome = await exclusive(() => runCycle({ post: Boolean(body.post) || Boolean(body.execute), execute: Boolean(body.execute), proposal }));
    snapshotCache = null;
    const { result, ...rest } = outcome;
    return send(res, 200, { ...rest, decision: { ...result.decision, hash: result.decisionHash }, receipt: result.receipt });
  }
  if (method === "POST" && url.pathname === "/api/demo/side-by-side") {
    const body = await readBody(req);
    if (typeof body.proposal !== "string" || !demoProposals().includes(body.proposal)) return send(res, 400, { error: "Unknown demo proposal" });
    const proposal = JSON.parse(readFileSync(`demo/proposals/${body.proposal}.json`, "utf8")) as Proposal;
    const { rino, naive } = await exclusive(async () => {
      const rinoOutcome = await runCycle({ execute: true, proposal });
      const naiveOutcome = await runNaive(proposal);
      const client = agentClient();
      try {
        await postAudit(client, {
          type: "rino.demo.naive.v1",
          at: new Date().toISOString(),
          decision: rinoOutcome.result.decisionHash,
          naive: { executed: naiveOutcome.decision.execute, steps: naiveOutcome.steps.map((s) => `${s.step}:${s.ok ? "ok" : "failed"}`), stuck: naiveOutcome.stuck },
        });
      } finally {
        client.close();
      }
      return { rino: rinoOutcome, naive: naiveOutcome };
    });
    snapshotCache = null;
    const { result, ...rest } = rino;
    return send(res, 200, { rino: { ...rest, decision: { ...result.decision, hash: result.decisionHash }, receipt: result.receipt }, naive });
  }
  if (method === "POST" && url.pathname === "/api/settle") {
    const outcomes = await exclusive(() => settlePending());
    snapshotCache = null;
    return send(res, 200, outcomes);
  }

  send(res, 404, { error: "Not found" });
}

createServer((req, res) => {
  route(req, res).catch((err: Error & { status?: number }) => {
    console.error(err);
    send(res, err.status ?? 500, { error: err.message });
  });
}).listen(PORT, () => console.log(`Rino API on http://localhost:${PORT}`));
