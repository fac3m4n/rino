import { writeFileSync } from "node:fs";
import { compile } from "../src/lib/compile.ts";

const { abi } = compile("contracts/ProbeHarness.sol", "ProbeHarness");
writeFileSync("src/risk/probe-harness.abi.json", `${JSON.stringify(abi, null, 2)}\n`);
console.log(`Wrote src/risk/probe-harness.abi.json (${abi.length} entries)`);
