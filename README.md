# AI Release Kit (100% $0 MIT)

**Stop AI coding tools from pushing straight to live.** Drop-in **Review -> Dev -> Stage -> Production** release guardrails, fail-closed password-locked previews, `/release/` Control Hub, 4 host adapters, `$0` live payment blocker, 6-Stage GitHub Board, and 22 automated security checks. Everything is **100% free and open source under the standard MIT licence** with zero paywalls, zero upsells, and zero vendor lock-in.

Interactive explainer & live walkthrough: [pmohacks.com/ai-release-kit/](https://pmohacks.com/ai-release-kit/)

![AI Release Kit 4-Stage Release Ladder](docs/assets/hero-four-gates.png)

Four small AI tweaks in a row should never leave you wondering which prompt silently broke your live site. Give every AI coding tool (Claude Code, Gemini / Antigravity, Cursor, Codex, Windsurf, or any `SKILL.md`-compatible agent) a real agency release workflow in under 10 minutes.

---

## Install & Review Safely (Read-First Workflow)

### 1. Add the AI Skill First (Recommended)
Install the portable `SKILL.md` workflow and inspect it before applying any changes to your repository:

```bash
npx skills add pmohacks/ai-release-kit
```

### 2. Add the Release Kit Files to an Existing Repo (Audit Before Running)
Click **Use this template** on GitHub for a new repo, or check out a pinned commit/release tag locally and **review `scripts/install-into-repo.sh` and `scripts/bootstrap.mjs` before running them** against your repository (your existing `README.md`, `LICENSE`, and application source code are untouched):

```bash
# 1. Inspect the installer and bootstrap scripts in your reviewed local copy first
less scripts/install-into-repo.sh
less scripts/bootstrap.mjs

# 2. Only after auditing, run the non-destructive installer against your target repo
bash scripts/install-into-repo.sh /path/to/your-repo --host cloudflare --with-review --with-board
```

Swap `--host cloudflare` for `--host vercel`, `--host netlify`, or `--host github`. Omit `--with-review` or `--with-board` if you only want Dev -> Stage -> Production. The installer automatically copies `release-core.mjs` and wires the adapter import path for you.

---

## Day-1 Quick-Start Prompt (Copy & Paste Into Your AI)

Open your project folder in Claude Code, Gemini / Antigravity, Cursor, Codex, or Windsurf and paste:

```text
Read SKILL.md and AGENTS.md in this repository. Run the Mode A 10-Minute Guided Setup Wizard with me in plain English: ask your 5 intake questions first, then configure my Strategy Anchor, Optional Step 0 Review, local safety hooks, 6-stage GitHub labels, and chosen Dev/Stage adapter automatically. Only ask me to click browser steps that require my login or token approval.
```

---

## The 4-Stage Ladder Included ($0 MIT)

![AI Release Kit Four Stages Overview](docs/assets/four-stages-grid.png)

| Stage | Clean Address | What It Prevents | What Is Included |
|---|---|---|---|
| **Strategic Alignment Gate** | `_ops/STRATEGY.md` | Shiny-object detours and AI agents silently undoing yesterday's decisions | 90-day goal + hard "NOT Doing" fences, `_ops/DECISIONS.md` (locked owner calls), and `scripts/alignment-check.mjs` |
| **Step 0 (Optional): Review** | `review.yourdomain.com` | 20 rough visual AI experiments polluting your working Dev repo | `review/worker/` throwaway KV scratchpad + `review/publish-review.mjs` CLI with **Build this** / **Trash it** (zero Git commits; auto-expires) |
| **Gate 1: Dev** | `dev.yourdomain.com` | Unfinished AI edits reaching Stage or Production | Isolated `feat/*`, `fix/*`, `ops/*` branches, `.github/hooks/pre-push`, password lock, isolated DB, **zero Push Live button**, and `scripts/ai-notes.mjs` |
| **Gate 2: Stage + `/release/`** | `stage.yourdomain.com` | Untested code, Google indexing drafts, live charge leaks, or overwritten rollbacks | Fail-closed password gate (`401`, or `503` if unset), brute-force rate lockout (`429`), `noindex`, `$0` live payment blocker, **exact-commit test gate**, **rollback-sync guard**, **double-rollback lock**, and `staging.` -> `stage.` redirect |
| **Gate 3: Production** | `yourdomain.com` | Accidental history rewrites and panicked broken releases | Intentional Stage -> Live batch publish (with two-step confirmation) and 15-second forward-only rollback |
| **Single Source of Truth Board** | GitHub + `board/` | Losing track of what 2 or 3 AIs are building | 6-stage GitHub Issues flow (`Intake` -> `Building` -> `AI Review` -> `Your Eyes` -> `Stage` -> `Done`), plus optional webhook-synced live Web Board |

![Pre-Push Hook Blocking Direct Pushes to Main and Staging](docs/assets/pre-push-terminal-demo.png)

---

## Why Keep Review Separate From Dev?

Most builders let AI dump 20 half-baked visual experiments straight into their working codebase. Soon nobody knows which files belong to real features or what is safe to deploy.

Using **Optional Step 0 (`review.yourdomain.com`)** as a throwaway KV mockup layer keeps **Dev (`dev.yourdomain.com`)** clean, tested, and ready to promote, so you never confuse a rough sketch with real working code.

- **Use Step 0 (`review.yourdomain.com`):** Rough layouts, landing ideas, pricing experiments, early UI concepts where you just want to look and click **Build this** or **Trash it**.
- **Skip Step 0 completely:** Bug fixes, API/database logic tweaks, routine copy edits, and security updates go straight to **Gate 1 (`dev.yourdomain.com`)**.

---

## Two Ways to Set It Up

### Track A: 10-Minute Guided Wizard (Recommended for Vibe Coders & PMs)
Use the Day-1 prompt above. Your AI asks 5 plain-English questions, fills your strategy and safety files, verifies everything with `node tests/verify-kit.mjs`, and walks you click-by-click through the only browser steps that need your login (least-privilege GitHub token, Stage/Dev environment variables, and optional Step 0 Review Worker).

### Track B: 2-Minute Developer Fast-Track
1. Click **Use this template** on GitHub (or run `scripts/install-into-repo.sh` into an existing repo).
2. Run local bootstrap, alignment check, and GitHub labels:
   ```bash
   node scripts/bootstrap.mjs
   node scripts/alignment-check.mjs
   node scripts/setup-labels.mjs
   ```
3. Wire your hosting adapter (`--host cloudflare`, `vercel`, `netlify`, or `github`) and follow `SETUP-GUIDE.md`.
4. Set strong 12+ character passphrases (`STAGING_PASSWORD` / `DEV_PASSWORD`), random 32-byte server peppers (`STAGING_GATE_KEY` / `DEV_GATE_KEY`), and `GITHUB_RELEASE_TOKEN` strictly outside Production.
5. Run both self-check suites (zero external dependencies, Node 22+):
   ```bash
   node tests/verify-kit.mjs
   node scripts/test-hooks.mjs
   ```

---

## Repository Map

```text
ai-release-kit/
|-- SKILL.md                     # Portable AI Skill (Guided Wizard + Fast-Track + Ongoing Rules)
|-- AGENTS.md                    # Shared single-source-of-truth playbook for all AI agents
|-- CLAUDE.md / GEMINI.md        # Thin agent pointers to AGENTS.md
|-- .cursorrules                 # Cursor pointer to AGENTS.md
|-- SETUP-GUIDE.md               # Literal click-by-click setup guide (Review, Dev, Stage, Live)
|-- .env.example                 # Safe template of Review / Dev / Stage vs Live environment variables
|-- LICENSE                      # Standard OSI MIT Licence ($0 forever)
|
|-- review/                      # Optional Step 0: Disposable visual mockup scratchpad (review.*)
|   |-- README.md                # Why keep Review separate from Dev + Use vs Skip guide
|   |-- publish-review.mjs       # CLI to upload throwaway HTML sketches (zero Git clutter)
|   `-- worker/                  # Zero-dependency Cloudflare Worker + KV + sandboxed viewer
|
|-- _ops/
|   |-- STRATEGY.md              # 90-day goal, target user, priorities & hard NOT-doing fences
|   |-- DECISIONS.md             # Newest-first owner decision log
|   |-- LIVE-STATUS.md           # 1-page live snapshot & locked shared files table
|   |-- staging-batch.json       # Curated Stage Release Hub manifest
|   `-- notes/                   # One-file-per-task conflict-free AI handoff notes
|
|-- .github/
|   |-- hooks/pre-push           # Blocks direct main/staging pushes, private branches & missing notes
|   |-- private-branches.txt     # Branch prefixes blocked from ever being pushed
|   |-- ISSUE_TEMPLATE/          # Deliverable ticket form with Strategic Alignment check
|   `-- PULL_REQUEST_TEMPLATE.md # PR checklist enforcing Cross-AI review & visual checks
|
|-- scripts/
|   |-- install-into-repo.sh     # Non-destructive 1-command installer (--host, --with-review, --with-board)
|   |-- bootstrap.mjs            # Activates local Git hooks & creates dev/staging branches
|   |-- alignment-check.mjs      # Prints active Strategy Anchor, fences & locked files
|   |-- ai-notes.mjs             # Adds, checks, and lists conflict-free _ops/notes/
|   |-- setup-labels.mjs         # Creates 6-stage, priority, alignment & AI labels on GitHub
|   |-- staging-release-status.mjs # Refreshes static fallback data for /release/ Hub
|   |-- payment-guard.mjs        # Runtime blocker refusing live payment keys on Dev & Stage
|   `-- test-hooks.mjs           # 6 isolated Git hook verification tests
|
|-- adapters/
|   |-- shared/release-core.mjs  # Portable Dev/Stage lock gate + /release/ Hub + hardened checks
|   |-- cloudflare-pages/        # Cloudflare Pages Functions middleware + D1 history & rate-limit adapter
|   |-- vercel/                  # Vercel Edge Middleware adapter
|   |-- netlify/                 # Netlify Edge Function adapter
|   `-- github-actions/          # Generic host / VPS / static release workflow templates (installed to .github/workflows/)
|
|-- board/
|   |-- README.md                # Zero-infra GitHub Projects guide + optional Live Web Board setup
|   |-- worker/                  # Optional Cloudflare Worker (webhook + 15-min cron -> D1, fail-closed auth)
|   `-- web/index.html           # Standalone 6-stage Kanban web UI with ticket comment drawer
|
`-- tests/
    `-- verify-kit.mjs           # Zero-dependency Node 22 verification & security suite (22 tests)
```

---

## Security Built Into Every Layer

- **Fail-closed Dev, Stage, and Review gates:** Whenever `STAGING_PASSWORD`, `DEV_PASSWORD`, `REVIEW_PASSWORD`, or `ENVIRONMENT` is missing or empty on a non-production host, all edge adapters (Cloudflare Pages, Vercel, Netlify, Review Worker) return HTTP `503` instead of failing open.
- **Production lockouts:** `/release/`, `/__staging-*`, and `/__dev-*` routes return `404` on Production hosts and whenever `ENVIRONMENT=production`.
- **Zero unauthenticated token leaks:** Lock screens never embed `_gate` form tokens, and session/CSRF cookies are HMAC-SHA256 signed with separate server peppers (`STAGING_GATE_KEY`, `DEV_GATE_KEY`, `REVIEW_GATE_KEY`).
- **Brute-force lockout:** 5 consecutive wrong passwords on Stage, Dev, Review, or Basic Auth trigger a 15-minute `429` lockout (persisted in D1/KV when bound, with in-memory edge fallback).
- **Fail-closed Board API & verified owner metadata:** `board/worker/worker.js` returns `503` until `BOARD_READ_TOKEN` (Bearer auth) or explicit `BOARD_PUBLIC=true` is configured, never sends wildcard `*` CORS headers, and verifies Owner attribution strictly from GitHub metadata (`author_association === "OWNER"` or configured owner login) rather than comment text prefixes.
- **Prompt-injection & human-gate guardrails:** `SKILL.md` and `AGENTS.md` treat external GitHub issues and PRs as untrusted data (acting only on owner-verified, owner-selected items), and require explicit human approval in chat for every production merge, push, rollback (`git revert` / forward-only commits), or Worker deployment.
- **Strict URL scheme & iframe isolation:** Stage Release Hub and Web Board strip non-`https://` / unsafe links (`javascript:` blocked), and Step 0 mockups load inside `<iframe sandbox="allow-scripts allow-forms">` without `allow-same-origin`.
- **Stage hardened controls:** `/release/` enforces **exact-commit test pass verification**, **rollback-sync protection**, **double-rollback lock**, constant-time auth, and `HttpOnly; Secure; SameSite=Lax` cookies.
- **Least-privilege release token:** `/release/` needs ONLY 4 scoped permissions on this single repo (`Contents: Read & write`, `Pull requests: Read-only`, `Checks: Read-only`, `Commit statuses: Read-only`) stored strictly outside Production.
- **Dev & Stage live-charge guard:** `scripts/payment-guard.mjs` throws immediately if a live payment secret key (`sk_live_`, `rk_live_`, etc.) is ever mounted outside Production.

---

## Licence

Standard OSI **MIT Licence** (`LICENSE`). Use it freely for personal, client, or commercial projects forever.
