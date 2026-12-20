# Live Project Status (`_ops/LIVE-STATUS.md`)

Keep this file strictly under one page. Updated only when syncing milestones or locking shared files.

- **Current Milestone:** Initial setup (`Instant Dev-Stage-Prod v1.1` installed)
- **Step 0 Optional Review (`review.`):** Disposable scratchpad (zero Git clutter)
- **Gate 1 Dev (`dev.`):** Isolated test DB + password lock + zero Push Live button
- **Gate 2 Stage (`stage.` / `staging`):** Ready for first Dev-approved feature
- **Gate 3 Live (`main`):** Ready for baseline deployment

---

## Shared Files Currently Locked

Never edit a file listed below while another active PR already modifies it. Coordinate on its GitHub Issue first.

| File / Pattern | Locked By (PR / Ticket) | Owner / AI | Why Locked |
|---|---|---|---|
| *(None right now)* | - | - | - |

---

## Standard Shared Files (Check Open PRs Before Editing)

- `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`
- `_ops/STRATEGY.md`, `_ops/DECISIONS.md`, `_ops/LIVE-STATUS.md`
- `.github/hooks/pre-push`, `.github/workflows/`
- Edge middleware / routing files (`functions/_middleware.js`, `middleware.js`, `netlify.toml`)
- Global layout, header, navigation, package manifests, database migrations

---

## Waiting on Owner Review (`stage:your-eyes`)

- *(Check open GitHub issues tagged `stage:your-eyes` or open your live `/release/` hub)*
