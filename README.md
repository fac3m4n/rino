<img src="docs/assets/rino-logo.png" alt="Rino logo" width="96" />

# Rino

**An AI treasury committee for Hedera DAOs that rehearses every move before it signs.**

A Strategist proposes, a Risk agent replays the exact transaction (and the way back out) against live Hedera state, a Critic can only make the decision stricter, small moves execute on their own inside an on-chain spending cap, big moves wait for a human co-signature in HashPack, and every decision lands on Hedera Consensus Service.

Built for ETHGlobal Agentic Markets, Hedera track **🧠 Smartest DeFi Agent**. Runs on Hedera testnet.

**Live dashboard: [rino-nine.vercel.app](https://rino-nine.vercel.app)**. Treasury state, agent identities, approvals and the HCS audit trail are public. Running the committee or the trap demo spends testnet funds and asks for an admin token.

> **Why it matters.** In July 2026 Bonzo Lend's mainnet was drained after a forged oracle price was accepted. The contracts worked; the input was wrong. Treasury agents that act on a single check inherit that risk. Rino checks prices against several oracles, simulates the exact call, and refuses trades it can't exit.

---

## What it does, on testnet, today

| | Evidence |
|---|---|
| Treasury vault (2-of-3: agent, human signer, admin) | [`0.0.11763304`](https://hashscan.io/testnet/account/0.0.11763304) |
| Agent operating account, capped by a native allowance | [`0.0.11763291`](https://hashscan.io/testnet/account/0.0.11763291) |
| Decision audit trail (HCS topic, only the agent can post) | [`0.0.11763295`](https://hashscan.io/testnet/topic/0.0.11763295) |
| Autonomous swap: 10 HBAR → 13.78 USDC, exactly the simulated amount | [HCS #2](https://hashscan.io/testnet/topic/0.0.11763295/message/2) |
| Large move: Strategist wanted 41.86 HBAR, Critic shrank it to 35.58, a human co-signed the schedule, Rino re-checked prices and swapped | [schedule `0.0.11763706`](https://hashscan.io/testnet/schedule/0.0.11763706), [HCS #6](https://hashscan.io/testnet/topic/0.0.11763295/message/6) |
| Trap demo: a no-risk-layer agent bought STICKY and its sell-back reverted; Rino denied the same proposal | [stuck sell tx](https://hashscan.io/testnet/transaction/0.0.11764071@1796569092.544972005), [HCS #11–12](https://hashscan.io/testnet/topic/0.0.11763295) |
| Probe harness used for simulations | [`0.0.11763227`](https://hashscan.io/testnet/contract/0.0.11763227) |
| HCS-14 agent identities (Strategist, Risk, Critic, Executor) registered on the audit topic; the Executor's UAID is the operating account memo | [HCS #14–17](https://hashscan.io/testnet/topic/0.0.11763295), [memo tx](https://hashscan.io/testnet/transaction/0.0.11763291@1796570800.801256663) |

The treasury went from 100% HBAR to 64.6%, inside its 60% ± 10 target band, through two committee decisions.

---

## How Rino decides

Every cycle (`npm run cycle`, or "Decide and act" in the dashboard):

1. **Observe.** Vault and operating balances, remaining allowance, the SaucerSwap V2 WHBAR/USDC pool, quotes at the sizes the Strategist will consider, and HBAR/USD from Supra and Chainlink (Pyth when your plan is entitled). The snapshot is hashed.
2. **Strategist (LLM).** Reads only numbers (no on-chain free text, so token names can't inject instructions) plus the DAO policy, weighs 2–4 options including "hold", and picks one with numeric reasoning. Prompt: [`prompts/strategist.md`](prompts/strategist.md).
3. **Risk agent (deterministic).** Four layers, failing closed:
   - **Token checks** from the mirror node: allowlist, custom fees, freeze/wipe/pause/KYC keys, deleted or paused. Names and symbols are quoted as data, never interpreted.
   - **Price sanity:** at least two fresh oracles agreeing within 1.5%; the pool/oracle premium must stay within 3% of a recorded baseline (testnet pools aren't anchored to real prices, so drift is what signals a forged or broken price).
   - **Simulation** through the mirror node's `/api/v1/contracts/call`: a full-size quote for price impact, then the exact swap **and the sell-back** through the probe harness. For liquidity, an add-then-remove rehearsal plus exact concentrated-liquidity maths for a ±5% price shock.
   - **Verdict:** any failure is `DENY`, anything unclear is `UNKNOWN` (goes to a human), otherwise `PASS`. Moves over 20 HBAR or the remaining allowance need a co-signature.
4. **Critic (LLM).** Reviews the proposal against the receipt and can `agree`, `shrink` (×0.1–0.9) or `deny`. Code clamps it so it can never loosen a decision; a shrunk move is re-simulated so the receipt matches what executes. Prompt: [`prompts/critic.md`](prompts/critic.md).
5. **Execute.**
   - **Small move:** pull from the vault via the allowance, rebuild the SaucerSwap call with a fresh minimum output, simulate it from the operating account, execute only if the call hash matches the simulated one, return proceeds to the vault.
   - **Liquidity:** pull HBAR and USDC, mint a WHBAR/USDC position through SaucerSwap's position manager, return unused funds; the LP NFT stays with the operating account.
   - **Large move:** create a scheduled vault transfer signed by the agent's key. It runs only after a human co-signs (HashPack in the dashboard). `settle` then re-checks prices and swaps, or returns the funds if the move no longer passes.
6. **Audit.** Decision, approval and execution messages go to the HCS topic with hashes of the full snapshot, receipt and decision documents, signed (`by`) with the [HCS-14](https://hol.org/docs/standards/hcs-14/) identities of the agents that produced them.

### Agent identity (HCS-14)

Each agent has a deterministic Universal Agent ID (`uaid:aid:…`): a SHA-384 hash of its canonical fields (registry `rino`, name, version, protocol, its CAIP-10 account `hedera:testnet:0.0.11763291`, and HCS-14 skill codes). `npm run register-agents` publishes those fields as `rino.identity.v1` messages, so anyone can recompute each ID, and writes the Executor's UAID into the operating account memo. The implementation ([`src/identity/hcs14.ts`](src/identity/hcs14.ts)) is dependency-free and tested against vectors from HOL's `@hashgraphonline/standards-sdk`.

**Design principle:** LLM proposes, simulation verifies, code disposes. Models never hold keys or build transactions.

---

## Architecture

```mermaid
flowchart LR
  subgraph Data["Live data"]
    O1[Supra] --- O2[Chainlink] --- O3[Pyth]
    P[SaucerSwap V2 pool + quoter]
  end
  Data --> OB[Observer]
  OB --> ST[Strategist LLM]
  ST -->|proposal| RK
  subgraph RK["Risk agent"]
    T[Token checks] --> PR[Price sanity] --> SIM[Exact-call + exit simulation] --> V[Verdict]
  end
  SIM <-->|/api/v1/contracts/call| MN[Mirror node + probe harness]
  V --> CR[Critic LLM: tighten only]
  CR -->|small PASS| EX[Executor] --> SS[SaucerSwap]
  CR -->|large PASS| SC[Scheduled tx on 2-of-3 vault] -->|HashPack co-sign| SET[Settle: re-check, then swap]
  CR & EX & SC & SET --> HCS[(HCS audit topic)]
  HCS --> UI[Dashboard]
```

| Hedera service | How Rino uses it |
|---|---|
| Mirror node contract-call simulation | Exact-call and exit simulation, including HTS operations and custom fees |
| Threshold keys | 2-of-3 vault; the agent alone can't move it |
| Scheduled transactions | Human approval inbox for large moves |
| Native allowances | Hard on-chain spending cap for the agent |
| HCS | Public decision and execution audit trail |
| HTS | Treasury tokens, plus the demo trap tokens |
| Smart contracts | Probe harness; SaucerSwap V2 router, quoter, pools |

---

## Setup

Requirements: Node 24+, a Hedera testnet ECDSA account ([portal](https://portal.hedera.com)), an OpenAI API key, a WalletConnect project ID ([Reown](https://cloud.reown.com)) for HashPack.

```sh
git clone https://github.com/fac3m4n/rino && cd rino
git config core.hooksPath .githooks
npm install && npm --prefix web install
cp .env.example .env              # fill HEDERA_ACCOUNT_ID, HEDERA_PRIVATE_KEY, OPENAI_API_KEY, WALLETCONNECT_PROJECT_ID

npm run create-signer             # human co-signer account (import its key into HashPack)
node scripts/spike/01-deploy-harness.ts   # probe harness: deploy, associate WHBAR/USDC, stock it
node scripts/top-up-harness.ts 50 10      # more WHBAR + USDC so mid-size trades rehearse at full size
npm run bootstrap                 # vault, operating account, allowance, HCS topic
npm run register-agents           # HCS-14 identities for the four agents

npm run web:build && npm run serve   # dashboard + API on http://localhost:8787
```

Optional demo fixtures (the STICKY pool costs SaucerSwap's $10 pool-creation fee, ~200 testnet HBAR):

```sh
node scripts/spike/04-custom-fee-sim.ts      # STICKY: 15% fee + freeze key
node scripts/fixtures/sticky-pool.ts         # WHBAR/STICKY pool
node scripts/fixtures/demo-actors.ts         # naive agent account + fake USDC
```

### Deploy to Vercel

The API is stateless (decision documents and pending approvals are read back from HCS), so it runs as one Vercel function next to the static dashboard:

```sh
vercel login && vercel link --yes --project rino
npm run vercel:env                                  # copies runtime config; never uploads the operator or signer keys
npm run build:vercel && vercel deploy --prebuilt --prod
```

`vercel:env` generates an `ADMIN_TOKEN` (saved locally as `VERCEL_ADMIN_TOKEN`) that the dashboard asks for before spending actions.

### Commands

| Command | What it does |
|---|---|
| `npm run observe` | Treasury snapshot |
| `npm run assess -- demo/proposals/*.json` | Risk receipts for fixed proposals |
| `npm run cycle [-- --post \| --execute \| --proposal file.json]` | One committee round; log to HCS; act |
| `npm run settle` | Finish co-signed moves |
| `npm run cosign -- <scheduleId>` | Script co-signature (HashPack does this in the dashboard) |
| `npm run register-agents` | Register HCS-14 agent identities (idempotent) |
| `npm test` / `npm run typecheck` | 21 unit tests / TypeScript |

---

## Honest notes

- **Testnet prices.** The SaucerSwap testnet pool trades ~27× away from real HBAR/USD. Rino sizes and values trades at the pool price (what it can actually trade at) and uses oracles to detect abnormal moves against a recorded baseline.
- **Pyth** needs a Hermes API key with crypto entitlement since 26 Aug 2026; without it Rino runs on Supra + Chainlink and says so.
- **Bonzo Lend** testnet deposits revert for everyone (`CALLER_NOT_AUTHORIZED`), so Rino's yield leg is SaucerSwap V2 liquidity instead.
- **Simulation limits.** The probe harness must hold and be associated with every token it probes; large trades are rehearsed at a smaller size and the receipt says so. SaucerSwap's LP NFT mint can't be simulated, so liquidity is rehearsed at the pool directly.
- **Demo fixtures are ours.** STICKY (15% fee, freeze key, renamed "Sticky Yield" for the demo), its pool, the fake USDC and the naive agent were created by this project to demonstrate traps safely.
- **Liquidity execution** works for small moves ([position #574](https://hashscan.io/testnet/transaction/0.0.11763291@1796569468.876607182)); the position manager's NFT mint can't be simulated, so it relies on the pool-level rehearsal. The Critic has rejected tiny positions where SaucerSwap's ~1 HBAR mint fee would eat 22% of the deposit.
- **HCS-14 note:** the SDK serialises canonical fields skills-first, unlike the lexicographic order in the spec text; Rino follows the SDK so its UAIDs match HOL tooling.
- **Not built yet:** co-signed liquidity moves, x402 data purchases.
- **Lineage:** the simulate-before-signing idea comes from the author's earlier project [forked-reality](https://github.com/fac3m4n/forked-reality) (Ethereum Sepolia). Rino is new code built for this event.

Full spec and spike results: [`HACKATHON-PRD.md`](HACKATHON-PRD.md).
