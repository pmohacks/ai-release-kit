# Instant Dev-Stage-Prod (MIT Starter)

[![MIT Licence](https://img.shields.io/badge/Licence-MIT%20%240-111214?style=flat-square&labelColor=F7E018)](LICENSE)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-0F766E?style=flat-square)](scripts/test-hooks.mjs)
[![Node 18+](https://img.shields.io/badge/Node-18%2B-1E40AF?style=flat-square)](scripts/bootstrap.mjs)
[![Works With Any AI Agent](https://img.shields.io/badge/AI%20Agents-Claude%20%C2%B7%20Cursor%20%C2%B7%20Gemini%20%C2%B7%20Codex-312E81?style=flat-square)](SKILL.md)
[![Explainer Video 1:28](https://img.shields.io/badge/Explainer%20Video-1%3A28%20Walkthrough-2563EB?style=flat-square)](https://pmohacks.com/dev-stage-prod/)

**Build fast with AI, without breaking your live site. Build like an agency, without the overhead.** Paste one prompt into Claude, Cursor, Gemini, Codex, or Windsurf to get Review, Dev, Stage, and Prod controls, plain-English change logs, and a 15-second rollback.

[![Instant Dev-Stage-Prod: Build Fast With AI, Without Breaking Your Live Site](docs/assets/hero-four-gates.png)](https://pmohacks.com/dev-stage-prod/)

*Watch the 1:28 problem-first explainer video, read the full transcript, or inspect the packaged host adapters at [pmohacks.com/dev-stage-prod/](https://pmohacks.com/dev-stage-prod/).*

---

## Why this exists

Building with AI feels effortless at first. You ask for one small tweak, then another, then another. Four prompts later, you notice a button stopped working, spacing shifted, or an older feature changed, and you have no idea which prompt broke it or how to get back to the version that worked.

Instead of relying on polite prompt reminders alone, this repository drops hard git guardrails, plain-English change logs, and real agency separation directly inside your project. Think of **Step 0 Review** like inspecting rough mockups locally before pushing code to **Dev** for proper code review, then stacking approved updates in **Stage** with safe test billing before touching **Production**.

---

## How the 4 stages work

![How the 4-Stage Release Workflow Keeps AI Builds Safe](docs/assets/four-stages-grid.png)

---

## See the pre-push hook catch a live push

Every push passes through `.github/hooks/pre-push` and an isolated self-test verifies all 6 safety boundaries in about 1 second without touching your real repository:

```bash
node scripts/test-hooks.mjs
```

![Real Terminal Output Showing Blocked Main/Staging Pushes and 6/6 Self-Test Pass](docs/assets/pre-push-terminal-demo.png)

---

## 60-Second Quick Install

### Option A: Add safely to an existing repository

Run this from the root of your existing project. It copies the governance files, hooks, and scripts cleanly without ever overwriting your existing `README.md`, `LICENSE`, `.gitignore`, or custom project files:

```bash
git clone --depth 1 https://github.com/pmohacks/instant-dev-stage-prod.git /tmp/idsp-starter \
  && bash /tmp/idsp-starter/scripts/install-into-repo.sh . \
  && rm -rf /tmp/idsp-starter
```

### Option B: Clone standalone and run the 6-check hook test

```bash
git clone https://github.com/pmohacks/instant-dev-stage-prod.git
cd instant-dev-stage-prod
node scripts/bootstrap.mjs
node scripts/test-hooks.mjs
```

### Step 2: Paste this prompt into Claude, Cursor, Gemini, Codex, or Windsurf

```text
Read SKILL.md and AGENTS.md in this repository. Help me fill _ops/STRATEGY.md with my 90-day goal and hard NOT-doing fences, verify scripts/alignment-check.mjs and scripts/test-hooks.mjs both pass, and enforce the Review -> Dev -> Stage -> Production workflow cleanly.
```

---

## What is inside this $0 MIT starter

| File / Folder | Purpose |
|---|---|
| `SKILL.md` | Portable workflow skill with Day-1 guided setup and release gates for Claude, Cursor, Gemini, Codex, and Windsurf |
| `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.cursorrules` | Single shared rule source keeping multiple AI editors aligned on the same gates |
| `.github/hooks/pre-push` | Local git hook blocking unapproved pushes to `main`, `staging`, and private draft patterns |
| `.github/private-branches.txt` | Branch name patterns blocked from ever leaving your local machine |
| `_ops/STRATEGY.md` & `_ops/DECISIONS.md` | 90-day Strategic Alignment Anchor and locked decision log stopping scope drift |
| `_ops/notes/` & `scripts/ai-notes.mjs` | Conflict-free per-task AI handoff notes so parallel agents never collide on a shared changelog |
| `scripts/bootstrap.mjs` & `scripts/install-into-repo.sh` | One-command local hook activation and non-destructive installer for existing repositories |
| `scripts/alignment-check.mjs` | Prints your active 90-day goal, top 3 priorities, hard fences, and locked shared files before coding |
| `scripts/test-hooks.mjs` | Zero-dependency 6-check self-test verifying `main`, `staging`, private branch, and handoff note enforcement |
| `.github/ISSUE_TEMPLATE/deliverable.yml` & `.github/PULL_REQUEST_TEMPLATE.md` | Deliverable tracking and cross-AI second-opinion review templates |

---

## Free $0 MIT Starter vs. Optional Pro Infrastructure

Everything above is $0 under an MIT licence. If you want the pre-built multi-host infrastructure ready to deploy with zero wiring, the optional packaged tiers live at [pmohacks.com/dev-stage-prod/](https://pmohacks.com/dev-stage-prod/):

| Feature | MIT Starter ($0) | Pro Kit ($49 one-time) | 48-Hour Setup ($295 solo / $750 team) |
|---|---|---|---|
| `SKILL.md`, `AGENTS.md`, AI handoff notes & alignment anchor | Included | Included | Included & configured |
| Local `.github/hooks/pre-push` + `test-hooks.mjs` (6 checks) | Included | Included | Included & verified |
| Step 0 Review Cloudflare Worker (`review.`) | DIY guide | Ready-to-deploy Worker | Wired on your domain |
| Private Stage Release Control Hub (`/release/`) | Branch workflow | Turnkey `/release/` UI + batch flow | Wired on your host |
| `$0` test billing guard blocking live payment keys | Checklist | Drop-in runtime blocker | Configured & tested live |
| Host adapters (Cloudflare Pages, Vercel, Netlify, GitHub Actions) | Manual wiring | 4 ready-to-drop adapters | Installed on your repo |
| Security & guardrail audit suite (`verify-kit.mjs`) | 6 hook checks | 15 full release checks | Verified live + 14-day check |

---

## Licence

MIT Licence. See `LICENSE`.
