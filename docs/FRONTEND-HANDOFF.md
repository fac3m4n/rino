# Frontend handoff: redesign the Rino dashboard

## Goal of the next session

Redesign `web/` so Rino looks and feels like a polished product for the ETHGlobal judges and the ≤5-minute demo video. The functionality exists and works against Hedera testnet; this pass is about UX, visual design, clarity and storytelling. It is the final pass before submission.

## What Rino is (read these, don't re-derive)

- Product and judging context: [`README.md`](../README.md) (start here), [`HACKATHON-PRD.md`](../HACKATHON-PRD.md) sections 0, 2 and 10.
- Repo rules (Conventional Commits, no AI co-author trailers, never commit `.env`): [`AGENTS.md`](../AGENTS.md).

## State of play

- Live: https://rino-nine.vercel.app (the submission URL). Redeploy after the redesign with `npm run build:vercel && vercel deploy --prebuilt --prod` (the repo is already linked to the `rino` Vercel project).
- Working dashboard: Vite + React 19 + Tailwind v4 in `web/`, ~870 lines. Screens and data all live.
- API: `src/api/router.ts` (Node `http`, no framework) is the contract, served locally by `src/server.ts` and on Vercel by `src/vercel.ts`. The typed client is `web/src/api.ts`. The backend is stateless: decision documents and pending approvals are read back from HCS.
- Spending actions (`POST /api/cycle`, `/api/demo/side-by-side`, `/api/settle`) need the `x-rino-admin` header when `ADMIN_TOKEN` is set (`/api/config` → `actionsNeedToken`). `web/src/api.ts` prompts for it once on a 401 and keeps it in `localStorage`; the redesign should replace the `prompt()` with a proper dialog. Locally `ADMIN_TOKEN` is unset, so no token is needed; the live token is `VERCEL_ADMIN_TOKEN` in the root `.env`.
- Wallet: HashPack over Hedera WalletConnect in `web/src/wallet.ts`, lazy-loaded (it's ~3 MB). The co-sign flow: server builds and freezes a `ScheduleSignTransaction` → wallet signs and submits → dashboard calls `/api/settle`. Keep this flow intact.
- Run locally: `npm run serve` (API + built UI on :8787) and `npm run web:dev` (Vite on :5173, proxies `/api`). Rebuild for `serve` with `npm run web:build`.
- Not yet verified by a human: the real HashPack co-signature click. The signer account is `0.0.11762956` (its key is in the root `.env` as `SIGNER_PRIVATE_KEY` for HashPack import).

### Current UI map (`web/src/components/`)

| Component | Shows | API |
|---|---|---|
| `Agents.tsx` | The four agents' HCS-14 identities (name, role, skills, UAID) linked to their on-chain registration messages | `GET /api/config` (`agents`), `GET /api/timeline` |
| `Treasury.tsx` | Vault, operating account + allowance, allocation bar vs target band, oracle prices, pool premium | `GET /api/snapshot`, `GET /api/config` |
| `Approvals.tsx` | Pending co-signatures with the re-simulated outcome ("you receive ≈ X; exiting returns ≈ Y") and the HashPack button | `GET /api/approvals`, `POST /api/approvals/:id/sign-transaction`, `POST /api/settle` |
| `SideBySide.tsx` | Same trap proposal run by a no-risk-layer agent and by Rino; naive gets stuck, Rino denies | `POST /api/demo/side-by-side` |
| `Controls.tsx` + `DecisionView.tsx` | Run a cycle (dry / act / push a demo proposal); strategist options, risk checks, critic, verdict, links | `POST /api/cycle` |
| `Timeline.tsx` | HCS audit trail with expandable "why?" per decision | `GET /api/timeline`, `GET /api/artifacts/{decisions,receipts}/:hash` |

## UX problems to fix

1. **Long waits feel broken.** `POST /api/cycle` and side-by-side take 10–25 s with only a button label change. Show the stages (Observe → Strategist → Risk simulation → Critic → Execute → HCS) as a progress narrative; the API is synchronous, so a timed/optimistic stepper is fine.
2. **Raw identifiers.** Token IDs like `0.0.11763094` appear in timeline and proposals. Map known tokens to names (WHBAR `0.0.15058`, USDC `0.0.5449`, STICKY `0.0.11763094`, fake USDC `0.0.11764072`); adding a `tokens` map to `/api/config` is an acceptable additive backend change.
3. **The approval card is the hero moment but looks like any other card.** Make the co-sign moment obvious: what's being approved, the simulated outcome, risk flags, one clear primary action, wallet state.
4. **The "smart" part is buried.** Strategist options vs chosen, the critic shrinking a move, and the exit-trap detection are what judges score. Surface them visually (e.g. option comparison, a "critic shrank ×0.85" moment, simulation receipts with pass/fail).
5. **Testnet pool premium (27×) confuses.** Explain it inline once (testnet pool isn't anchored to real prices; Rino watches drift vs a baseline) without alarming.
6. **Information hierarchy.** Today everything is equal-weight cards. Suggested order for the demo: what Rino is → treasury health → committee in action → trap side-by-side → human co-sign → audit trail.
7. **Empty, loading and error states** (no approvals, API down, wallet unavailable, Pyth unavailable) need intentional design.
8. **Responsive + accessible:** works at 1440 (video) and mobile; keyboard focus, contrast, aria labels on status icons.

## Constraints

- Don't change agent, risk or executor behaviour (`src/` outside `server.ts`). API changes must be additive.
- Keep the wallet module lazy-loaded; first load is ~242 KB today.
- Amounts are smallest units as strings from the API (HBAR 8 decimals, USDC 6). Never assume 18 decimals or cast to `Number` before display formatting (`web/src/format.ts`).
- Every on-chain artifact should keep a HashScan link; judges verify there.
- Running a cycle with "act" or side-by-side spends testnet funds and writes to HCS; fine to use while designing, but don't loop it.

## Decided

- **Component library: shadcn/ui.** Initialise it in `web/` (`npx shadcn@latest init` from that directory; it's an existing Vite + Tailwind v4 project, so let the CLI detect it) and compose the dashboard from its components: `Card`, `Badge`, `Table`, `Tabs`, `Alert`, `Dialog`, `Tooltip`, `Progress`, `Skeleton`, `Empty`, `Chart`, toasts. Add only the components you use. Replace the hand-rolled primitives in `web/src/components/ui.tsx`.
- **Brand: the logo** at `web/public/logo.png` (512 px; source copy `docs/assets/rino-logo.png`): a white geometric rhino on a rounded blue square. Brand blue is `#2C50D4`; map it to shadcn's `--primary` (with a readable `--primary-foreground`, white works) and use it for the primary action and focus rings, not as a page wash. Icons are already wired in `web/index.html` (`favicon-32.png`, `icon-192.png`, `apple-touch-icon.png`, `theme-color`, `og:image`). The current header shows `icon-192.png` next to the wordmark.

## Open decisions for the next agent

- Typography and whether to keep dark mode only (the demo video records in dark mode today).
- Whether to add a "Demo mode" layout that walks the video's script step by step.

## Skills to use

- `shadcn` (`.agents/skills/shadcn/SKILL.md`): read it first and follow its rules (semantic tokens, `gap-*` not `space-*`, full `Card` composition, `Badge`/`Alert`/`Empty`/`Skeleton` instead of custom markup). The `shadcn` MCP server (`.cursor/mcp.json`) searches registries and component docs.
- `senior-frontend` (component structure, bundle size, accessibility).
- `content-humanizer` for UI copy.
- `demo-video` / `video-beat-board` afterwards, for recording the walkthrough at 1440×900.

## Artifacts

- Repo: https://github.com/fac3m4n/rino (branch `main`).
- Live testnet entities and evidence links: [`README.md` → "What it does, on testnet, today"](../README.md#what-it-does-on-testnet-today).
- Current dashboard: https://rino-nine.vercel.app, or run `npm run serve` and open http://localhost:8787.
