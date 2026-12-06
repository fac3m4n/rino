# Frontend handoff: the Rino dashboard

## Status

The redesign is done: `web/` is a shadcn/ui dashboard (Base UI primitives, `base-nova` style, Lucide icons, Geist fonts) themed with the logo blue, laid out in the order of the ≤5-minute demo video. What's left is human verification of the HashPack co-sign click and recording the video.

## What Rino is (read these, don't re-derive)

- Product and judging context: [`README.md`](../README.md) (start here), [`HACKATHON-PRD.md`](../HACKATHON-PRD.md) sections 0, 2 and 10.
- Repo rules (Conventional Commits, no AI co-author trailers, never commit `.env`): [`AGENTS.md`](../AGENTS.md).

## State of play

- Live: https://rino-nine.vercel.app (the submission URL). Redeploy with `npm run build:vercel && vercel deploy --prebuilt --prod` (the repo is linked to the `rino` Vercel project).
- API: `src/api/router.ts` (Node `http`, no framework) is the contract, served locally by `src/server.ts` and on Vercel by `src/vercel.ts`. The typed client is `web/src/api.ts`. The backend is stateless: decision documents and pending approvals are read back from HCS. `/api/config` also returns `tokens` (symbol, decimals, allowlisted; names are untrusted display data) and `proposals` (the demo proposal contents).
- Spending actions (`POST /api/cycle`, `/api/demo/side-by-side`, `/api/settle`) need the `x-rino-admin` header when `ADMIN_TOKEN` is set. On a 401, `web/src/api.ts` asks `AdminTokenDialog` for the token, retries, and keeps it in `localStorage`; a cancelled dialog resets the action quietly (`isCancelled`). Locally `ADMIN_TOKEN` is unset; the live token is `VERCEL_ADMIN_TOKEN` in the root `.env`.
- Wallet: HashPack over Hedera WalletConnect in `web/src/wallet.ts`, lazy-loaded (~3 MB). Co-sign flow: server builds and freezes a `ScheduleSignTransaction` → wallet signs and submits → dashboard calls `/api/settle`.
- Run locally: `npm run serve` (API + built UI on :8787) and `npm run web:dev` (Vite on :5173, proxies `/api`). Rebuild for `serve` with `npm run web:build`.
- Not yet verified by a human: the real HashPack co-signature click. The signer account is `0.0.11762956` (its key is in the root `.env` as `SIGNER_PRIVATE_KEY` for HashPack import).

### UI map (`web/src/components/`, page order)

| Component | Shows | API |
|---|---|---|
| `Header.tsx` | Logo, network, section nav (with pending co-sign count), refresh, HashPack connect | — |
| `Hero.tsx` | What Rino is, live stats, the six-step decision pipeline | `config`, `snapshot`, `timeline` |
| `Treasury.tsx` | Vault (2-of-3), allocation vs band, spending cap, oracle table, testnet premium explainer (popover) | `GET /api/snapshot` |
| `Committee.tsx` + `DecisionView.tsx` + `StageProgress.tsx` | Agent HCS-14 cards; run panel (dry run, act, scripted proposal) with a timed stage stepper; strategist options vs chosen, risk receipt, critic (shrink callout) | `POST /api/cycle` |
| `TrapDemo.tsx` | Pick a trap; token chip with the quoted on-chain name; naive agent vs Rino side by side | `POST /api/demo/side-by-side` |
| `Approvals.tsx` | The co-sign hero card: re-simulated outcome tiles, risk re-check, approval steps, one primary action; empty state can request the 40 HBAR co-signature | `GET /api/approvals`, `POST /api/approvals/:id/sign-transaction`, `POST /api/settle`, `POST /api/cycle` |
| `Timeline.tsx` | HCS audit trail with filter tabs; "Why?" opens a sheet with the full decision document | `GET /api/timeline`, `GET /api/artifacts/{decisions,receipts}/:hash` |
| `shared.tsx` | `Ext`, `SectionHeader`, `VerdictBadge`, `CheckList`/`CheckSummary` (readable check labels), `TokenChip` | — |
| `AdminTokenDialog.tsx` | Token prompt for spending actions | — |

## Theme

- Dark only (`<html class="dark">`); tokens in `web/src/index.css`. `--primary` is the logo blue `#2C50D4` (white text on it is 6.6:1). The blue itself is 2.9:1 on the background, so links and accents use `--brand` (a lighter tint, 7.8:1). Status colours are `--success`, `--warning`, `--info`, added as `Badge` and `Alert` variants.
- Logo assets: `web/public/logo.png` (512 px, also `og:image`), `icon-192.png`, `favicon-32.png`, `apple-touch-icon.png` (opaque corners); source copy `docs/assets/rino-logo.png`.

## Constraints

- Don't change agent, risk or executor behaviour. API changes must be additive.
- Keep the wallet module lazy-loaded. The main chunk is ~185 KB gzipped, most of it Base UI and React DOM.
- Amounts are smallest units as strings from the API; `web/src/format.ts` converts using each token's decimals for display only.
- Every on-chain artifact keeps a HashScan link; judges verify there.
- Running "act", the trap demo or a scripted proposal spends testnet funds and writes to HCS; don't loop them.
- Follow `.agents/skills/shadcn/SKILL.md` (semantic tokens, `gap-*`, full `Card` composition, `Badge`/`Alert`/`Empty`/`Skeleton`). The `shadcn` MCP server (`.cursor/mcp.json`) searches registries and component docs.

## Next

- A human co-sign with HashPack on the live site (add `rino-nine.vercel.app` to the Reown project's allowed domains first).
- Record the walkthrough at 1440×900 with the `demo-video` / `video-beat-board` skills, following the page order above.

## Artifacts

- Repo: https://github.com/fac3m4n/rino (branch `main`).
- Live testnet entities and evidence links: [`README.md` → "What it does, on testnet, today"](../README.md#what-it-does-on-testnet-today).
- Dashboard: https://rino-nine.vercel.app, or `npm run serve` and http://localhost:8787.
