# AGENTS.md

Rino is an AI treasury committee for Hedera DAOs, built for the ETHGlobal Agentic Markets Hedera "Smartest DeFi Agent" track. The spec is `HACKATHON-PRD.md`; read it before making design decisions.

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/) (Commitizen style):

```
<type>(<optional scope>): <subject>

<optional body>

<optional footer>
```

- **Types:** `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.
- **Subject:** imperative mood, lowercase, no trailing period, 72 characters or fewer. Example: `feat(risk): add round-trip swap simulation`.
- **Breaking changes:** add `!` after the type or scope, and a `BREAKING CHANGE:` footer.
- **No AI attribution.** Never add `Co-authored-by` trailers for Cursor, Claude, Copilot or any other AI tool, and never mention them in commit messages.
- One logical change per commit.

`.githooks/commit-msg` enforces the format and strips AI co-author trailers. Enable it once per clone:

```sh
git config core.hooksPath .githooks
```

## SaucerSwap integration rules

### Canonical endpoints
- REST data API (mainnet): https://api.saucerswap.finance — no API key needed
- REST data API (testnet): https://test-api.saucerswap.finance
- Orderbook API (mainnet): https://orderbook-api.saucerswap.finance
- Orderbook API (testnet): https://testnet-orderbook-api.saucerswap.finance
- Hedera mirror node (public, no key): https://mainnet.mirrornode.hedera.com
- Docs: https://docs.saucerswap.finance (llms.txt available)
- Local docs snapshot: `docs/vendor/saucerswap-llms-full.txt` (~650 KB, fetched 2026-12-06). Search it with `rg` rather than reading it whole; use the `saucerswap-docs` MCP for live lookups. Refresh with `curl -sfL https://docs.saucerswap.finance/llms-full.txt -o docs/vendor/saucerswap-llms-full.txt`.

### Canonical mainnet IDs
- SAUCE token: 0.0.731861 (6 decimals) · xSAUCE token: 0.0.1460200
- WHBAR token: 0.0.1456986 (8 decimals) · WhbarHelper: 0.0.5808826
- V1 router (SaucerSwapV1RouterV3): 0.0.3045981
- V2 SwapRouter: 0.0.3949434 · V2 QuoterV2: 0.0.3949424
- Mothership (SAUCE staking): 0.0.1460199 · Masterchef (farms): 0.0.1077627
- Full list: https://docs.saucerswap.finance/developers/contracts

### Hard rules
- ALWAYS quote before swapping: QuoterV2 (V2), getAmountsOut/In (V1), or
  the Orderbook API quote endpoints (V3). Quotes via mirror-node
  `/api/v1/contracts/call` are free and need no key.
- HBAR uses 8 decimals (1 HBAR = 100,000,000 tinybar). Every token amount
  is denominated in its smallest unit; token decimals vary per token
  (SAUCE = 6). Never assume 18 decimals.
- Keep uint256 values (amounts, nonces, deadlines) as strings in JS.
  Never cast to Number before signing or submitting.
- Hedera accounts must ASSOCIATE a token before receiving it, or the
  transaction fails with TOKEN_NOT_ASSOCIATED_TO_ACCOUNT.
- HTS token inputs require a spender allowance to the router contract.
- Use the WHBAR token address wherever a swap path includes HBAR.
- V3 order book fees are expressed in pips (1 pip = 1e-6), NOT basis points.
- Never log Orderbook WebSocket URLs: they carry the JWT in the query string.
- Develop on testnet first with a dedicated integration account. Never put
  a primary wallet private key in a bot process.

## Secrets

- Never commit `.env` or private keys. Add new variables to `.env.example` with an empty value.
- Hedera accounts are testnet only.
