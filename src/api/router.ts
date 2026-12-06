import { timingSafeEqual } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, normalize } from "node:path";
import { AccountId, ScheduleSignTransaction, TransactionId } from "@hiero-ledger/sdk";
import { listPending, runCycle, settlePending } from "../actions.ts";
import { postAudit } from "../audit/hcs.ts";
import { decodeDocument, readTopic } from "../audit/topic.ts";
import { agentIdentities, SKILL_NAMES } from "../identity/agents.ts";
import { agentClient, dataDir, requireEnv } from "../lib/hedera.ts";
import { runNaive } from "../naive.ts";
import { observe, type TreasurySnapshot } from "../observer/snapshot.ts";
import { loadPolicy } from "../policy.ts";
import { assess } from "../risk/assess.ts";
import { fetchToken, type MirrorToken, resolveToken } from "../risk/tokens.ts";
import type { Proposal } from "../risk/types.ts";

const WEB_DIST = "web/dist";
const HEX64 = /^[0-9a-f]{64}$/;
const ENTITY = /^0\.0\.\d+$/;

let snapshotCache: { at: number; value: TreasurySnapshot } | null = null;
async function cachedSnapshot(maxAgeMs = 10_000): Promise<TreasurySnapshot> {
  if (!snapshotCache || Date.now() - snapshotCache.at > maxAgeMs) snapshotCache = { at: Date.now(), value: await observe() };
  return snapshotCache.value;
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

/** Decision documents: local copy if this host made the decision, otherwise the on-chain rino.document.v1. */
async function artifact(kind: "decisions" | "receipts", hash: string): Promise<unknown | null> {
  const local = `${dataDir()}/${kind}/${hash}.json`;
  if (existsSync(local)) return JSON.parse(readFileSync(local, "utf8"));
  const field = kind === "decisions" ? "decision" : "receipt";
  const entry = (await readTopic(1000)).find((e) => e.body?.type === "rino.document.v1" && e.body[field] === hash);
  const doc = entry ? decodeDocument(entry) : null;
  return doc ? doc[field] : null;
}

function demoProposals(): string[] {
  return existsSync("demo/proposals") ? readdirSync("demo/proposals").filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, "")) : [];
}

const readProposal = (name: string) => JSON.parse(readFileSync(`demo/proposals/${name}.json`, "utf8")) as Proposal;

type TokenLabel = { symbol: string; name: string; decimals: number; allowlisted: boolean };
const tokenLabels = new Map<string, TokenLabel>();

/** Display labels for the allowlist and every token a demo proposal touches. Names are display data only. */
async function knownTokens(): Promise<Record<string, TokenLabel>> {
  const { allowlist } = loadPolicy();
  const ids = new Set(Object.keys(allowlist));
  for (const name of demoProposals()) {
    const p = readProposal(name);
    if (p.kind === "swap") for (const ref of [p.tokenIn, p.tokenOut]) ids.add(resolveToken(ref));
  }
  await Promise.all(
    [...ids].filter((id) => !tokenLabels.has(id)).map(async (id) => {
      const t = (await fetchToken(id).catch(() => null)) as (MirrorToken & { decimals?: string }) | null;
      if (t) tokenLabels.set(id, { symbol: t.symbol, name: t.name, decimals: Number(t.decimals ?? 0), allowlisted: id in allowlist });
    }),
  );
  return Object.fromEntries([...ids].flatMap((id) => (tokenLabels.has(id) ? [[id, tokenLabels.get(id)!]] : [])));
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

/** Actions that spend testnet funds or LLM credits need ADMIN_TOKEN when it is set (public deployments). */
function requireAdmin(req: IncomingMessage): void {
  const expected = process.env.ADMIN_TOKEN;
  if (!expected) return;
  const given = Buffer.from(String(req.headers["x-rino-admin"] ?? ""));
  const want = Buffer.from(expected);
  if (given.length !== want.length || !timingSafeEqual(given, want)) {
    throw Object.assign(new Error("This action needs the admin token"), { status: 401 });
  }
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  let text = "";
  for await (const chunk of req) text += chunk;
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

export const send = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
};

const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json", ".txt": "text/plain" };

function serveStatic(path: string, res: ServerResponse): void {
  const file = normalize(join(WEB_DIST, path === "/" ? "index.html" : path));
  const target = file.startsWith(normalize(WEB_DIST)) && existsSync(file) ? file : join(WEB_DIST, "index.html");
  if (!existsSync(target)) return send(res, 404, { error: "Dashboard not built; run `npm run web:build` or use `npm run web:dev`" });
  res.writeHead(200, { "content-type": MIME[extname(target)] ?? "application/octet-stream" });
  res.end(readFileSync(target));
}

async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");
  // Vercel rewrites /api/* to the single function with the original path in __path.
  const rewritten = url.searchParams.get("__path");
  const pathname = rewritten !== null ? `/api/${rewritten}` : url.pathname;
  const parts = pathname.split("/").filter(Boolean);
  const method = req.method ?? "GET";

  if (!pathname.startsWith("/api/")) return serveStatic(pathname, res);

  if (method === "GET" && pathname === "/api/config") {
    return send(res, 200, {
      network: requireEnv("HEDERA_NETWORK"),
      walletConnectProjectId: process.env.WALLETCONNECT_PROJECT_ID ?? null,
      actionsNeedToken: Boolean(process.env.ADMIN_TOKEN),
      accounts: { vault: requireEnv("VAULT_ACCOUNT_ID"), operating: requireEnv("OPERATING_ACCOUNT_ID"), signer: requireEnv("SIGNER_ACCOUNT_ID"), admin: requireEnv("HEDERA_ACCOUNT_ID") },
      topicId: requireEnv("HCS_TOPIC_ID"),
      harnessId: requireEnv("HARNESS_CONTRACT_ID"),
      policy: loadPolicy(),
      demoProposals: demoProposals(),
      proposals: Object.fromEntries(demoProposals().map((name) => [name, readProposal(name)])),
      tokens: await knownTokens(),
      agents: agentIdentities().map((a) => ({ ...a, skillNames: a.canonical.skills.map((s) => SKILL_NAMES[s] ?? String(s)) })),
    });
  }
  if (method === "GET" && pathname === "/api/snapshot") return send(res, 200, await cachedSnapshot(url.searchParams.has("fresh") ? 0 : 10_000));
  if (method === "GET" && pathname === "/api/timeline") {
    // Full decision documents are data, not events; the timeline links to them through "why?".
    return send(res, 200, (await readTopic()).filter((e) => e.body?.type !== "rino.document.v1").slice(0, 100));
  }

  if (method === "GET" && parts[1] === "artifacts" && parts.length === 4) {
    const [, , kind, hash] = parts;
    if ((kind !== "decisions" && kind !== "receipts") || !HEX64.test(hash)) return send(res, 400, { error: "Bad artifact reference" });
    const doc = await artifact(kind, hash);
    return doc ? send(res, 200, doc) : send(res, 404, { error: "No stored or on-chain document for this hash" });
  }

  if (method === "GET" && pathname === "/api/approvals") {
    const pending = await listPending();
    return send(res, 200, await Promise.all(pending.map(async (p) => ({ ...p, preview: p.status === "waiting" ? await approvalPreview(p.proposal) : null }))));
  }
  if (method === "POST" && parts[1] === "approvals" && parts[3] === "sign-transaction") {
    const scheduleId = parts[2];
    const { accountId } = await readBody(req);
    if (!ENTITY.test(scheduleId) || typeof accountId !== "string" || !ENTITY.test(accountId)) return send(res, 400, { error: "Bad schedule or account ID" });
    return send(res, 200, { transaction: scheduleSignBytes(scheduleId, accountId), expectedSigner: requireEnv("SIGNER_ACCOUNT_ID") });
  }

  if (method === "POST" && pathname === "/api/cycle") {
    requireAdmin(req);
    const body = await readBody(req);
    let proposal: Proposal | undefined;
    if (typeof body.proposal === "string") {
      if (!demoProposals().includes(body.proposal)) return send(res, 400, { error: "Unknown demo proposal" });
      proposal = readProposal(body.proposal);
    }
    const outcome = await exclusive(() => runCycle({ post: Boolean(body.post) || Boolean(body.execute), execute: Boolean(body.execute), proposal }));
    snapshotCache = null;
    const { result, ...rest } = outcome;
    return send(res, 200, { ...rest, decision: { ...result.decision, hash: result.decisionHash }, receipt: result.receipt });
  }
  if (method === "POST" && pathname === "/api/demo/side-by-side") {
    requireAdmin(req);
    const body = await readBody(req);
    if (typeof body.proposal !== "string" || !demoProposals().includes(body.proposal)) return send(res, 400, { error: "Unknown demo proposal" });
    const proposal = readProposal(body.proposal);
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
  if (method === "POST" && pathname === "/api/settle") {
    requireAdmin(req);
    const outcomes = await exclusive(() => settlePending());
    snapshotCache = null;
    return send(res, 200, outcomes);
  }

  send(res, 404, { error: "Not found" });
}

/** Shared by the local server and the Vercel function. */
export async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    await route(req, res);
  } catch (err) {
    const e = err as Error & { status?: number };
    if (!e.status) console.error(e);
    send(res, e.status ?? 500, { error: e.message });
  }
}
