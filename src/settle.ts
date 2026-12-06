import { listPending, settlePending } from "./actions.ts";

const outcomes = await settlePending();
for (const o of outcomes) {
  console.log(`${o.scheduleId}: ${o.detail}`);
  for (const l of o.links) console.log(`  ${l.label}: ${l.url}`);
}
const waiting = (await listPending()).filter((p) => p.status === "waiting");
for (const p of waiting) console.log(`${p.scheduleId}: waiting for a co-signature (${p.signatures} signature so far)`);
if (!outcomes.length && !waiting.length) console.log("No pending approvals.");
