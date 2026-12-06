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

## Secrets

- Never commit `.env` or private keys. Add new variables to `.env.example` with an empty value.
- Hedera accounts are testnet only.
