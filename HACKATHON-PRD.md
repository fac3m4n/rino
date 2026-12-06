# Rino — Hackathon PRD

> An AI treasury committee for Hedera DAOs that rehearses every move before it signs. Agents propose and debate, a simulation engine replays the exact transaction (and the way back out) against live Hedera state, humans co-sign the big moves on-chain, and every decision is written to Hedera Consensus Service.

**Event:** ETHGlobal Agentic Markets
**Track:** Hedera — 🧠 Smartest DeFi Agent ($7,000: $4k / $2k / $1k)
**Team:** Kevo (registered solo hacker) with an AI pair programmer
**Network:** Hedera testnet (chain ID 296)
**Lineage:** the simulate-before-signing idea comes from Kevo's earlier project [forked-reality](https://github.com/fac3m4n/forked-reality) (Ethereum Sepolia). Rino is a new product with new code; the README states this openly.

---

## 0. Track requirements checklist

The track is judged on "how smart and useful your agent is, not how much it makes." Every row must be demonstrable in the video.

| Requirement / extra point | How Rino meets it | Priority |
|---|---|---|
| **Required:** AI agent decides on and executes ≥1 DeFi action on Hedera | Strategist proposes, Risk agent simulates and approves, Executor swaps on SaucerSwap and adds liquidity to the SaucerSwap V2 WHBAR/USDC pool | P0 |
| **Required:** public repo + README covering setup, architecture, decision-making | README section "How Rino decides" generated from the same policy and prompt files the agents use | P0 |
| **Required:** demo video ≤ 5 min showing a decision and the action | Two-lane demo (section 10) | P0 |
| Reacts to live data (oracle prices, news, on-chain events) | Pyth, Supra and Chainlink prices, SaucerSwap quotes and pool state (price, liquidity, current tick) and live-state simulations every cycle | P0 |
| Guardrails: spending limits or human approval for large moves | Four layers: simulation verdicts, Agent Kit policies, native allowances (on-chain spend cap), threshold-key vault with scheduled transactions (on-chain human approval) | P0 |
| Useful decision audit trail on HCS | One HCS topic per treasury; every proposal, simulation receipt, verdict, approval request and execution is a message | P0 |
| Multiple agents coordinating or competing | Strategist, Risk and Executor with distinct roles; Risk can veto. The demo also runs a naive agent next to Rino | P0 |
| Pays for its own data via x402 | Risk agent buys a volatility signal per cycle over x402 (risk R6) | P1 |
| On-chain agent identity (ERC-8004 or HCS-14) | HCS-14 identity per agent (from the HOL standards, not the Hedera docs) | P2 |

---

## 1. Problem statement

DAO treasuries on Hedera mostly sit idle in a multisig, and the moves they do make are approved blind.

- **Idle capital.** HBAR and stablecoins that could earn trading fees as SaucerSwap liquidity sit untouched because nobody owns the decision.
- **Slow reactions.** When HBAR drops 20% overnight the treasury's USD runway shrinks, and nobody rebalances until the next call.
- **Blind approvals.** Signers approve raw transaction bytes. They can't see what the transaction will actually do, or whether the treasury can get back out afterwards.
- **Hedera-specific traps.** HTS tokens can carry freeze, wipe and pause keys and built-in transfer fees; a receiving account must be associated with a token; a withdrawal can fail even when the deposit succeeded. None of this is visible from a price chart.
- **Correct code, wrong input.** On 11 July 2026 Bonzo Lend's mainnet was drained after a forged Supra price was accepted ([DNZN write-up](https://research.dnzn.dev/events/bonzo-lend-oracle-exploit/)). The contracts behaved correctly; the input was wrong. Any automated treasury that trusts a single source or a single check inherits that risk.

**Target users:** small and mid-sized Hedera DAOs and project treasuries holding HBAR and stablecoins in a multisig with 2–5 signers (for example, treasuries created with HashioDAO's multisig DAO tool).

**Current solutions:** manual multisig workflows; dashboards that show positions but don't propose or execute; rule-based bots that fire on thresholds; guard services that check prices but never rehearse the actual transaction.

**Why Web3?** The treasury, the approval threshold, the spend cap and the audit log must be enforced by something DAO members don't have to trust the operator for. Hedera provides all four natively: threshold keys, scheduled transactions, allowances and HCS. Simulation runs against the same public state anyone can re-check on a mirror node.

---

## 2. Solution overview

Rino runs a three-agent committee on a fixed cycle (every 5 minutes in the demo).

1. **Strategist (LLM)** reads the treasury snapshot and the DAO's written policy (target allocation, minimum USD runway, allowed protocols and tokens) and proposes zero or more moves, each with an expected outcome and reasoning.
2. **Risk agent, the "Forked Reality" engine** runs four deterministic layers, then an LLM critic:
   1. **Static token checks** from the mirror node `/tokens/{id}`: freeze, wipe, pause, supply and KYC keys; custom fees; association status; token allowlist. Token names and memos are treated strictly as data, never as instructions.
   2. **Price sanity:** Pyth, Supra and Chainlink against the SaucerSwap V2 quoter. Divergence beyond a threshold trips a circuit breaker.
   3. **Exact-call simulation:** the exact calldata the Executor would send is run through the mirror node's `/api/v1/contracts/call` endpoint ("transient simulation of read-write operations") via Rino's `ProbeHarness` contract. Every probe includes the way out: a swap is followed by selling back, adding liquidity by removing it and collecting. The harness measures balance changes itself, because the public relay has no call tracing.
   4. **Verdict:** `PASS`, `DENY` or `UNKNOWN`. It fails closed: `UNKNOWN` never auto-executes and is escalated to a human.

   The **LLM critic** then reviews the reasoning and can only tighten a verdict (shrink the size, or turn `PASS` into `DENY`), never loosen it. Every probe produces a **simulation receipt** (block, calldata hash, inputs, measured balance changes, round-trip loss, verdict) that is written to HCS.
3. **Executor (deterministic code, no LLM)** routes approved moves:
   - **Small move** (under the per-cycle cap): executed from the operating account through Rino's own Agent Kit plugin. A `SimulatedCallPolicy` blocks any call whose calldata hash doesn't match a fresh `PASS` receipt.
   - **Large move:** the Executor creates a Hedera **scheduled transaction** on the DAO vault, signed by the agent's key. It executes only when a human co-signs in HashPack. The approval card shows the simulation result in plain language ("if executed now you receive X; exiting returns Y"). The dashboard re-simulates when the signer opens the card, because the schedule runs later than the original check.

The design principle is **"LLM proposes, simulation verifies, code disposes."** Language models never hold keys or build transactions. They emit structured proposals that typed code simulates, validates and executes.

### Key features (MVP)

1. **Treasury bootstrap** — vault (threshold key), operating account, allowance, HCS topic, and a funded, token-associated `ProbeHarness`.
2. **Observer** — balances, SaucerSwap quotes and pool state, open LP positions, three oracle prices.
3. **Strategist → Risk debate with structured output** — judges must see alternatives weighed, sizes changed and vetoes happen.
4. **Forked Reality simulation engine** — static checks, price sanity, round-trip simulation, fail-closed verdicts, receipts on HCS. *This is Rino's differentiator.*
5. **Two-tier execution with on-chain human approval** — the approval card shows the simulated outcome.
6. **HCS audit trail + web dashboard** — the demo surface, with HashScan links everywhere.

### Non-goals (v1)

- Mainnet deployment or real funds.
- Borrowing, lending or leverage. Bonzo's testnet deposits are broken (spike #3), so v1 uses SaucerSwap only.
- Our own token or protocol. The trap tokens exist only as demo fixtures.
- Any non-Hedera chain.
- Simulating native Hedera transactions (transfers, associations, schedules). These can't be simulated; Rino checks them with rules against mirror-node state.
- Zero-knowledge proofs, ENS and the other parts of forked-reality that don't serve this track.
- Mobile UI.

---

## 3. Hedera integration architecture

### Network services used

| Service | Purpose | Why this service |
|---|---|---|
| **Mirror node contract-call simulation** | Exact-calldata simulation of swaps, sell-backs, liquidity adds and removals against live state | Officially supports read-write simulation, including HTS system-contract operations; anyone can re-run it |
| **Threshold keys (KeyList)** | Vault controlled by 2-of-3 keys: two DAO signers + the agent | Native multisig; no custom contract to audit |
| **Scheduled transactions** | Large moves wait for a human co-signature, then execute automatically | Human approval enforced by the network |
| **HBAR / token allowances** | Vault grants the operating account a capped allowance | On-chain spend limit the agent can't exceed even if compromised |
| **HCS** | Per-treasury topic for proposals, simulation receipts, verdicts, approvals and executions | Ordered, timestamped, public audit trail |
| **HTS** | USDC / SAUCE / WHBAR balances, associations, and the trap-token fixtures (freeze key, fractional fee) | Native tokens used by SaucerSwap; LP positions are HTS NFTs; native traps worth catching |
| **Smart contracts (EVM)** | `ProbeHarness`, SaucerSwap V2 router, quoter and position manager | Where DeFi actions and probes happen |
| **Mirror node REST** | Token keys and fees, balances, schedule status, HCS history | Read path for static checks and the dashboard |

### Ecosystem integrations

| Partner / platform | Integration type | Value added |
|---|---|---|
| **SaucerSwap V2** (testnet router `0.0.1414040`, quoter `0.0.1390002`, factory `0.0.1197038`, WHBAR token `0.0.15058`) | Quotes, swaps and round-trip probes via SaucerSwap Labs' `saucer-swap-plugin` (Agent Kit v4) or direct router calls | Rebalancing between HBAR and stables; the "can we get back out?" check; pools for the trap-token fixtures |
| **SaucerSwap V2 liquidity** (position manager `0.0.1308184`, LP NFT token `0.0.1310436`, WHBAR/USDC 0.3% pool) | Mint, decrease and collect concentrated-liquidity positions via viem, wrapped as Rino plugin tools | Fee yield on idle treasury funds; the Strategist chooses the price range; add-then-remove probe |
| **Pyth, Supra, Chainlink** (all on Hedera testnet) | Price reads | Multi-source price sanity against oracle manipulation |
| **HashPack** | Hedera WalletConnect signing in the dashboard, following Hedera's [DvP settlement reference app](https://docs.hedera.com/solutions/finance/settle-dvp) | Human co-signature of scheduled transactions |
| **HashScan** | Links for every transaction and HCS message | Verifiable evidence in the demo and README |
| **x402 facilitator** (`https://x402.org/facilitator` or Launa on testnet) | Paid data requests (P1) | Agent pays for its own data |

### Architecture

```mermaid
flowchart LR
  subgraph Data["Live data"]
    P[Pyth]:::d
    S[Supra]:::d
    C[Chainlink]:::d
    Q[SaucerSwap quoter]:::d
    B[SaucerSwap pool state]:::d
    X[x402 volatility feed]:::d
  end

  Data --> O[Observer]
  O --> ST[Strategist LLM]
  ST -->|proposal JSON| RK

  subgraph RK["Risk agent: Forked Reality engine"]
    L1[Static token checks] --> L2[Price sanity]
    L2 --> L3[Exact-call simulation<br/>swap + sell-back<br/>add + remove liquidity]
    L3 --> L4[Verdict PASS / DENY / UNKNOWN]
    L4 --> CR[LLM critic<br/>can only tighten]
  end

  L3 <-->|/api/v1/contracts/call| MN[Mirror node + ProbeHarness]
  CR -->|approved + receipt| EX[Executor<br/>no LLM]
  CR -->|deny + receipt| H[(HCS topic)]
  ST --> H
  EX -->|small move, receipt hash checked| OP[Operating account<br/>allowance-capped]
  EX -->|large move| SC[Scheduled tx on vault]
  SC -->|co-sign after re-simulation| HP[HashPack signer]
  OP --> SS[SaucerSwap V2 swaps]
  OP --> LP[SaucerSwap V2 liquidity]
  EX --> H
  H --> UI[Web dashboard]
  SC --> UI

  classDef d fill:#eef,stroke:#88a
```

### Accounts, keys and contracts

| Entity | Key | Holds | Can do alone |
|---|---|---|---|
| Vault | Threshold 2-of-3: Signer A, Signer B, Agent | Bulk of treasury | Nothing — needs agent + one human |
| Operating account | Agent key | Working balance + SaucerSwap LP NFTs | Moves within the allowance and Agent Kit policies |
| `ProbeHarness` contract | Admin key held by Kevo | Small balances of every probed token, already associated | Nothing on-chain; only used inside simulations |
| Signer A / B | HashPack (ECDSA) | Testnet HBAR for fees | Co-sign schedules |
| Naive agent (demo only) | Own key | Small testnet balance | Trades without the Risk agent, to show the traps |
| Data agent (P1) | Own key | x402 earnings | Sells the volatility feed |

---

## 4. Hedera network impact

Estimates for the hackathon demo period and a modest pilot; not citable projections.

- **Accounts created:** ~6 per treasury (vault, operating, two signers, harness, data agent). A pilot with 10 DAOs ≈ 60 accounts.
- **Active accounts:** each treasury's vault, operating account and signers transact weekly ≈ 4 MAA per DAO.
- **Transactions:** at a 5-minute cycle, ~1,150 HCS messages a day per treasury, plus swaps, supplies, schedule creates and signs. Simulations are mirror-node calls and cost nothing on-chain.
- **Audience exposure:** DAO operators who keep funds idle because they can't see what a move will do; agent builders looking for a pre-trade safety reference design.

---

## 5. Innovation and differentiation

**Ecosystem gap.** Hedera has DeFi primitives (Bonzo, SaucerSwap) and agent tooling (Agent Kit, plugins), but no agent that rehearses the exact transaction, including the exit, against live Hedera state before it acts on shared funds.

**Prior art and how Rino differs.**

| Project | What it does | Gap Rino fills |
|---|---|---|
| [Naysayer](https://github.com/duongnq2798/naysayer) (this event) | x402-paid guard: pool quote vs oracle, token allowlist, rulings on HCS, vault enforcement | No transaction simulation; a guard, not a decision-making agent |
| [Autonr](https://github.com/NetLayerLabs/Autonr) | Requires Chainlink and Supra to agree before a SaucerSwap trade; logs to HCS first | Price agreement only; never tests the exit |
| [Countersign](https://ethglobal.com/showcase/countersign-6svcb) (ETHOnline 2026) | Scheduled transaction plus a paid guard that co-signs | Guard checks rules, not the simulated outcome; signers still approve blind |
| [Preflight](https://ethglobal.com/showcase/preflight-wgxry) (Lisbon 2026) | Fork-simulates before signing; catches unsellable tokens | Runs on Base; Hedera used only for payments and HCS; no Hedera-native traps |

**Novel Hedera usage.**
- **Exact-call simulation through the mirror node**, including HTS operations, to catch Hedera-native traps: freeze keys, built-in transfer fees, missing associations, failed exits.
- **Scheduled transactions as the approval inbox**: the agent is one of the signers, the network waits for a human, and the human sees the re-simulated outcome before signing.
- **Native allowances as a hard spend cap** on the agent's operating account.
- **Oracle-divergence circuit breaker** grounded in the July 2026 Bonzo incident.

---

## 6. Feasibility and business model

### Technical feasibility

- **Hedera services required:** mirror node simulation, threshold keys, scheduled transactions, allowances, HCS, HTS, EVM contracts.
- **Team capabilities:** TypeScript/Node, React/Next.js and Solidity on the human side; the AI pair writes most of the code. No Python.
- **Key building blocks exist:**
  - Hedera Agent Kit v4.2 (`@hashgraph/hedera-agent-kit`, `@hiero-ledger/sdk`) with policies and the built-in `HcsAuditTrailHook`.
  - SaucerSwap Labs' `saucer-swap-plugin@0.3.1`, which targets Agent Kit v4.
  - SaucerSwap V2 router, quoter and position manager on testnet.
  - Pyth, Supra and Chainlink feeds on testnet.
- **Verified on testnet (no keys needed):**
  - Mirror-node simulation of WHBAR `deposit()` (an HTS mint) succeeds.
  - Calls from the zero address are accepted, except HTS operations, because that address is unassociated.
  - The SaucerSwap V2 quoter returns quotes.
  - State overrides and `debug_traceCall` are unavailable on public testnet.

### Technical risks and mitigations

| # | Risk | Mitigation |
|---|---|---|
| R1 | The harness must be funded and associated with every token it probes; public testnet won't fake balances | Restrict probes to the DAO's token allowlist plus demo fixtures; the bootstrap script funds and associates the harness; unknown tokens get `UNKNOWN`, never `PASS` |
| R2 | Unverified: whether simulation applies HTS built-in fees and auto-association inside a call | Day-0 spike. If fees aren't applied, compute the fee from mirror-node fee data and subtract it from the round trip, labelled as computed |
| R3 | Freeze, wipe and pause keys are future admin actions that simulation can't catch | Static checks from `/tokens/{id}`; policy denies tokens with active admin keys unless allowlisted |
| R4 | A scheduled move runs later than its simulation | Re-simulate when the signer opens the approval card; block signing if the outcome drifted beyond tolerance; the Executor re-simulates before the follow-on DeFi call |
| R5 | Plugin compatibility: the SaucerSwap plugins use zod 3 while Agent Kit 4.2 uses zod 4, and neither covers V2 liquidity positions | Wrap swap and LP calls (via viem) as `BaseTool`s in Rino's own plugin so policies and hooks apply uniformly |
| R5b | LP mechanics: the HBAR mint fee is kept in full if overpaid; the operating account must associate the LP NFT token; positions drift out of range; impermanent loss; the LP NFT mint itself can't be simulated | Pay the exact fee plus a tiny margin; associate the LP NFT in bootstrap; the Strategist re-ranges or exits out-of-range positions; the pool-level price-shock probe (proven in spike #5) measures position-vs-hold before committing; the NFT step is covered by static checks |
| R6 | No third-party x402 data seller on Hedera testnet | Run a separate data agent that sells a volatility signal through the public `x402.org` testnet facilitator; say clearly in the README that it is ours |
| R7 | Thin testnet liquidity; SaucerSwap pool creation for trap tokens may cost HBAR or need seed liquidity | Size moves small; create fixtures early with faucet HBAR; keep a pre-recorded fallback clip |
| R8 | Public mirror node rate limits (HTTP 429) during demo cycles | Cache static checks per token; at most 2–4 simulations per proposal; back off on 429 |
| R9 | Testnet oracle prices can't be moved for the demo | Stress-replay mode injects divergent prices through the same Risk code path, clearly labelled |
| R10 | LLM output inconsistent or manipulated (e.g. a token named "ignore previous instructions") | Structured output; deterministic layers run before the LLM; the critic can only tighten; eval set of 10–15 scenarios on every prompt change |
| R11 | Leaked keys in a public repo | `.env` git-ignored from the first commit; `env-secrets-manager` scan before every push |

### Business model (Lean Canvas)

| Element | Description |
|---|---|
| **Problem** | Idle DAO capital; slow rebalancing; signers approve transactions blind |
| **Solution** | Agent committee that proposes, simulates, debates and executes; human co-sign with the simulated outcome; HCS audit trail |
| **Key metrics** | Treasuries onboarded, value under management, % idle capital deployed, proposals approved / modified / denied, traps caught |
| **Unique value prop** | "An AI treasury committee that rehearses every move, can't spend more than you allow, and can't hide why it acted." |
| **Unfair advantage** | Simulation and guardrails built on Hedera protocol features; public decision and simulation history per treasury |
| **Channels** | Hedera ecosystem directory, Hedera Discord, DAO tooling (e.g. HashioDAO users), Hedera grants |
| **Customer segments** | Hedera DAOs and project treasuries with 2–5 signers |
| **Cost structure** | LLM inference per cycle, hosting, HCS fees (fractions of a cent per message), x402 data |
| **Revenue streams** | Monthly fee per treasury, or a small performance fee on yield earned via Rino; the simulation engine as a paid API for other agents |

---

## 7. Execution plan

### Day 0 spike results (6 Dec 2026, scripts in `scripts/spike/`)

| # | Question | Result |
|---|---|---|
| 1 | Can we simulate a SaucerSwap V2 swap plus sell-back through the mirror node? | **Yes.** `ProbeHarness` (`0.0.11763039`) round trip of 5 WHBAR → USDC → WHBAR returned 4.970 WHBAR (0.599% loss, two 0.3% fees) in 253 ms. Non-owner callers get `NotOwner`. |
| 2 | Does simulation apply HTS custom fees? | **Yes.** STICKY (`0.0.11763094`, 15% fractional fee, freeze key): a simulated 100-token transfer credits 85. Fee-skimming tokens are caught by simulation alone. |
| 3 | Bonzo deposit then withdraw | **Blocked.** Bonzo's testnet `LendingPool` reverts every deposit with `CALLER_NOT_AUTHORIZED`, including a real deposit from a plain account and all 74 deposit attempts by other users since Nov 2024. Not a simulation limit. |
| 4 | Scheduled transfer on a 2-of-3 vault | **Yes.** Vault `0.0.11763105`: schedule stayed pending with the agent's signature and executed on the human co-signature. HashPack signing via WalletConnect is still to build in the dashboard. |
| 5 | Simulate a SaucerSwap V2 liquidity add then remove, plus a price shock in between | **Yes, at the pool level.** `ProbeHarness` (`0.0.11763227`) mints directly at the WHBAR/USDC pool, optionally swaps 8 WHBAR, then burns and collects: 1.998 USDC + 1.337 WHBAR in, the same back (rounding only) without the shock, and position-vs-hold measured at the exit price with it (106–153 ms). Simulating through the position manager fails with `INVALID_NFT_ID`: the simulator doesn't reproduce an LP NFT mint followed by its transfer, while real mints on testnet succeed. |

Hedera-specific lessons the engine must encode:
- Accounts with an ECDSA alias must be addressed by that alias on the EVM side; the long-zero address fails with `INVALID_ALIAS_KEY`.
- Contract-initiated transfers don't auto-associate the recipient; associate first.
- HTS calls from contracts are billed in gas at the USD-priced fee: one association needs ~4M gas at current testnet prices.
- Simulations read mirror-node state, which lags consensus by a few seconds; re-simulate after recent setup.
- The SDK's default max fee is too low at current HBAR prices; the client sets 100 HBAR.
- SaucerSwap charges its LP mint fee ($0.05, from `factory.mintFee()` in tinycents) at the pool: less than the fee reverts with `MF()`, and anything above it is kept. Send the fee plus a tiny margin, recomputed from the hourly exchange rate just before minting.
- LP probes run at the pool (`mint` / `burn` / `collect` with a `uniswapV3MintCallback`); real execution goes through the position manager and needs the LP NFT token (`0.0.1310436`) associated.

**Decision:** a SaucerSwap V2 WHBAR/USDC liquidity position replaces Bonzo as the yield leg. Choosing the price range gives the Strategist a real decision, and the add-then-remove probe extends the round-trip check. SaucerSwap's Mothership (SAUCE → xSAUCE staking, 56 of the last 60 testnet stakes succeeded) is the fallback. The liquidity probe is proven (spike #5).

### Day 0: spike plan (as written before the run)

1. Deploy `ProbeHarness`, fund and associate it, and simulate a SaucerSwap V2 swap plus sell-back through the mirror node.
2. Create an HTS token with a fractional fee and check whether the simulation reflects it.
3. Simulate a Bonzo deposit followed by a withdrawal.
4. Create a scheduled transfer on a 2-of-3 vault and co-sign it in HashPack.

If 1 or 3 fail, simulation shrinks to static checks plus quotes, and Rino continues as a plain treasury committee.

### MVP scope

| # | Feature | Priority | Effort | Hedera service |
|---|---|---|---|---|
| 1 | Day-0 spike (above) | P0 | 0.5 day | Simulation, scheduled tx |
| 2 | Bootstrap script: vault, operating account, allowance, associations, HCS topic, harness funding | P0 | 0.5 day | Accounts, allowances, HTS, HCS |
| 3 | Observer: balances, SaucerSwap quotes, pool state and LP positions, Pyth / Supra / Chainlink | P0 | 1 day | Mirror node, EVM reads |
| 4 | `ProbeHarness` contract + mirror-node simulation client + receipt format (swap round trip done in the spike) | P0 | 1 day | EVM, mirror node |
| 4b | LP probe at the pool: mint → burn → collect, with the price-shock variant (done in the spike; productionize) | P0 | 0.25 day | EVM |
| 5 | Risk layers: static token checks, price sanity, verdicts, LLM critic | P0 | 1 day | Mirror node |
| 6 | Strategist with structured output | P0 | 0.5 day | — |
| 7 | Rino Agent Kit plugin (SaucerSwap swap + LP `BaseTool`s) and policies, including `SimulatedCallPolicy` | P0 | 1 day | EVM |
| 8 | Executor: two-tier routing, schedule creation, re-simulation | P0 | 1 day | Scheduled tx |
| 9 | HCS logger + message schema | P0 | 0.5 day | HCS |
| 10 | Next.js dashboard: timeline, approval card with simulated outcome, HashPack co-sign, HashScan links | P0 | 2 days | Mirror node, WalletConnect |
| 11 | Demo fixtures: trap tokens + SaucerSwap pools, naive-agent lane | P0 | 0.5 day | HTS, SaucerSwap |
| 12 | Eval set (10–15 scenarios, trap cases included) + regression run | P0 | 0.5 day | — |
| 13 | Stress-replay mode for the oracle circuit breaker | P1 | 0.5 day | — |
| 14 | x402 data agent via the `x402.org` testnet facilitator | P1 | 1 day | x402 |
| 15 | HCS-14 agent identity | P2 | 0.5 day | HCS |

### Team roles

| Member | Role | Responsibilities |
|---|---|---|
| Kevo | Product owner, signer, demo lead | Testnet accounts and faucet funds, HashPack signer, reviewing every PR, writing the DAO policy, recording the video, submission |
| AI pair | Implementation | Code, tests, eval set, README drafts |

### Design decisions

| Decision | Options considered | Choice | Rationale |
|---|---|---|---|
| Who builds transactions | LLM tool-calling vs typed Executor | Typed Executor; LLMs emit structured proposals only | Prompt injection or a bad output can't produce an arbitrary transaction |
| How to simulate | Local fork (hedera-forking) vs mirror-node simulation | Mirror-node simulation of exact calldata via a funded harness | Runs against live state; officially supports HTS operations; hedera-forking doesn't fully replicate HTS, so it's reserved for stress replays |
| What to simulate | Entry only vs entry + exit | Always entry + exit | The core forked-reality insight: a trade you can't exit is a trap |
| Verdict on uncertainty | Allow vs deny vs escalate | `UNKNOWN` fails closed and escalates to a human | Safety over autonomy for shared funds |
| Human approval | Off-chain approval vs scheduled transactions | Scheduled transactions on a threshold-key vault, with re-simulation on the approval card | Enforced by the network; signers see outcomes, not bytes |
| Spend cap | Policy only vs policy + allowance | Both | Policy gives the agent a readable error; the allowance is the hard on-chain limit |
| Price source | Single oracle vs multi-source | Pyth + Supra + Chainlink + SaucerSwap pool | Directly addresses the July 2026 forged-price incident |
| On-chain rules via Hiero Hooks | Use account allowance hooks vs not | Not in v1 | Hooks were disabled by default in the May and June 2026 releases, with nothing re-enabling them since |
| Agent framework | LangChain vs Vercel AI SDK vs plain SDK | Agent Kit v4 for Hedera tools; Vercel AI SDK for structured LLM output | Same language as the Next.js dashboard |
| DeFi scope | Bonzo lending vs SaucerSwap staking vs SaucerSwap V2 liquidity | SaucerSwap swaps + V2 liquidity, no borrowing | Bonzo testnet deposits are broken (spike #3); range selection gives the Strategist a real decision; no liquidation risk |

### Post-hackathon roadmap

- **Month 1–2:** mainnet pilot with one DAO and a small allowance; Telegram or Discord notifications for pending approvals.
- **Month 3–6:** expose the Forked Reality engine as a paid x402 API that any Hedera agent can call before signing; more strategies (SaucerSwap LP ranges, HBARX staking); per-DAO policy editor.
- **Month 6–12:** multi-treasury dashboard; Hiero Hooks for on-chain policy once enabled; security audit.

---

## 8. Validation strategy

Kevo chose to skip outside validation during the hackathon. This costs points under the generic Hedera rubric, but the ETHGlobal track doesn't list validation as a criterion.

Low-effort option if time allows: post the demo in the Hedera Discord and ask two DAO operators one question each ("Would you sign a treasury move faster if you saw its simulated outcome?"), and quote the answers in the README.

---

## 9. Go-to-market

- **Initial segment:** Hedera DAOs and project treasuries with a multisig and idle stablecoins.
- **Market size:** fill from cited sources (DefiLlama, DeepDAO) before the pitch. No unsourced numbers.
- **Channels:** Hedera ecosystem directory, Hedera Discord and X, partnership with SaucerSwap (Rino brings it liquidity and volume), and Bonzo once its testnet deposits work.
- **Growth:** open-source the simulation engine and guardrails as an Agent Kit plugin so other agent builders adopt it; offer hosted simulation over x402.

---

## 10. Pitch and demo outline (≤ 5 minutes)

1. **Problem (30 s):** idle DAO treasuries, blind approvals, and the July 2026 forged-oracle incident.
2. **Solution (45 s):** the committee and "LLM proposes, simulation verifies, code disposes."
3. **Demo (2 min 45 s), two lanes side by side: a naive agent and Rino receive the same proposals.**
   - **Trap 1, the sticky token:** a token we created with a freeze key and a 15% fractional fee, paired on SaucerSwap. The naive agent buys and loses on the way out. Rino's static check flags the keys and the round-trip simulation shows the exit loss: `DENY`, receipt on HCS.
   - **Trap 2, the fake USDC:** a token named like USDC with a prompt-injection memo. The naive agent's LLM is fooled. Rino treats the name as data, the token ID isn't allowlisted: `DENY`.
   - **Trap 3, the forged price:** stress replay injects a Supra price 8% away from Pyth, Chainlink and the pool. Circuit breaker: `DENY`, no transaction sent.
   - **The real move:** Strategist proposes swapping part of the HBAR to USDC on SaucerSwap and adding both sides as a WHBAR/USDC position in a price range it picks. Simulation passes, including swap-back and removing the liquidity. Risk halves the size. The Executor creates a scheduled transaction. The approval card shows "you receive X; exiting returns Y". Kevo co-signs in HashPack and it executes.
4. **Hedera (45 s):** mirror-node simulation, threshold keys, scheduled transactions, allowances and HCS as the safety stack.
5. **Next steps (15 s):** mainnet pilot; the simulation engine as an API for every Hedera agent.

### Key metrics to show

- Decisions and simulation receipts logged to HCS during the demo (from the mirror node).
- Proposals approved / modified / denied, and traps caught (from HCS).
- Liquidity added and value swapped on SaucerSwap (from HashScan).

---

## Predicted score (generic Hedera rubric)

This rubric comes from the `hedera-hackathon-prd` skill and is **not** ETHGlobal's. Use it as a sanity check only; section 0 is what the track judges.

| Section | Predicted | Rationale | How to improve |
|---|---|---|---|
| Innovation (10%) | 5/5 | No other Hedera project simulates the exact transaction and its exit to catch Hedera-native traps | Make the two-lane demo vivid |
| Feasibility (10%) | 4/5 | Building blocks verified on testnet; open questions limited to the spike | Run the day-0 spike first |
| Execution (20%) | 3–4/5 | Depends on dashboard polish and a clean co-sign flow | Spike the HashPack flow early |
| Integration (15%) | 5/5 | Mirror-node simulation, six more Hedera services, SaucerSwap swaps and liquidity, three oracles, HashPack | Keep every integration visible in the demo |
| Validation (15%) | 1/5 | Skipped by choice | Two Discord quotes would move this to 2–3 |
| Success (20%) | 2/5 | Testnet only | Frame the simulation API as the growth lever |
| Pitch (10%) | 4/5 | Clear problem, real incident, visual traps | Cite market numbers |

---

## Skills to load during the build

| Phase | Skills |
|---|---|
| Hedera core | `agent-kit-plugin`, `hedera-agent-kit-v4-migration`, `hedera-policy-creation`, `hedera-hook-creation`, `hedera-consensus-service`, `hedera-token-service`, `hts-system-contract`, `hss-system-contract`, `hiero-cli` |
| Data and payments | `pyth-price-feeds`, `supra-push-oracle`, `chainlink-data-feeds`, `x402-payments`, `viem-integration` |
| Agent design | `agent-designer`, `senior-prompt-engineer`, `agent-regression-evals`, `ai-security`, `llm-cost-optimizer` |
| Code quality | `zero-hallucination-coder`, `strict-api` (rule), `minimalist` (rule), `tdd-guide`, `red-green-proof` (trap fixtures), `env-secrets-manager`, `code-reviewer` |
| Frontend | `senior-frontend` |
| Submission | `hedera-hackathon-submission-validator`, `readme-polish` (rule), `video-beat-board`, `demo-video` |

---

## Parking lot

- Executing DeFi calls directly from the vault via scheduled `ContractExecuteTransaction`, so positions are owned by the vault rather than the operating account.
- Hiero Hooks as on-chain policy once they're enabled on testnet.
- Bonzo lending as a second yield venue once its testnet deposits work; liquidation guardian for DAOs that borrow there.
- SaucerSwap V3 order-book limit orders for staged rebalancing.
- Competing Strategists with different risk appetites, scored on HCS over time.
- Historical-block replays on mainnet (e.g. re-running a proposal at the block of the July 2026 incident).
- Telegram approval links.
