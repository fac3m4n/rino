import { readFileSync } from "node:fs";
import { observe } from "./observer/snapshot.ts";
import { loadPolicy } from "./policy.ts";
import { assess } from "./risk/assess.ts";
import type { Proposal } from "./risk/types.ts";

const files = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!files.length) {
  console.error("Usage: npm run assess -- <proposal.json> [...] [--json]");
  process.exit(1);
}

const policy = loadPolicy();
const snapshot = await observe();
const icon = { pass: "✓", warn: "!", fail: "✗", unknown: "?" } as const;

for (const file of files) {
  const proposal = JSON.parse(readFileSync(file, "utf8")) as Proposal;
  const receipt = await assess(proposal, snapshot, policy);
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(receipt, null, 2));
    continue;
  }
  console.log(`\n${file}: ${receipt.verdict}${receipt.requiresHuman ? " (needs human co-sign)" : ""}  receipt ${receipt.hash.slice(0, 16)}…`);
  console.log(`  "${proposal.rationale}"`);
  for (const c of receipt.checks) console.log(`  ${icon[c.status]} [${c.layer}] ${c.name}: ${c.detail}`);
}
