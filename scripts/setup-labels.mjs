#!/usr/bin/env node
// Idempotent GitHub label installer for the 6-Stage Source-of-Truth Board.
// Usage:
//   node scripts/setup-labels.mjs [--repo owner/repo] [--dry-run]

import { execFileSync } from "child_process";

const LABELS = [
  // 6 Board Stages
  { name: "stage:intake", color: "64748B", desc: "Stage 1: Captured idea waiting to be scoped or picked up" },
  { name: "stage:building", color: "2563EB", desc: "Stage 2: Active Dev branch in progress" },
  { name: "stage:ai-review", color: "D97706", desc: "Stage 3: PR ready and waiting for second-AI review" },
  { name: "stage:your-eyes", color: "EAB308", desc: "Stage 4: Passed AI review; waiting for owner Dev approval" },
  { name: "stage:staging", color: "7C3AED", desc: "Stage 5: Owner approved and stacked on Private Staging" },
  { name: "stage:done", color: "15803D", desc: "Stage 6: Shipped live to Production" },

  // Strategic Alignment & Scope
  { name: "deliverable", color: "0F172A", desc: "Tracked deliverable on the board" },
  { name: "drift-experiment", color: "F97316", desc: "Exploratory idea outside current _ops/STRATEGY.md priorities" },
  { name: "shared-files", color: "DC2626", desc: "Touches shared navigation, middleware, schemas, or workflows" },

  // Priority
  { name: "P1", color: "B91C1C", desc: "High priority / critical path" },
  { name: "P2", color: "CA8A04", desc: "Normal planned priority" },
  { name: "P3", color: "475569", desc: "Nice to have / later" },

  // Cross-AI Handoff & Ownership
  { name: "needs-ai-review", color: "F59E0B", desc: "Waiting on independent review from a different AI" },
  { name: "ai-reviewed", color: "16A34A", desc: "Second-AI review comment posted on this ticket" },
  { name: "builder:claude", color: "D97757", desc: "Built by Claude" },
  { name: "builder:gemini", color: "2563EB", desc: "Built by Gemini" },
  { name: "builder:other", color: "6B7280", desc: "Built by Codex, Cursor, Windsurf, or human" },
];

function parseArgs(argv) {
  const out = { dryRun: false, repo: process.env.GITHUB_REPO || "" };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--dry-run") out.dryRun = true;
    else if (argv[i] === "--repo" && argv[i + 1]) out.repo = argv[++i];
  }
  return out;
}

function detectRepo() {
  try {
    const url = execFileSync("git", ["remote", "get-url", "origin"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const m = url.match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/i);
    return m ? m[1] : "";
  } catch {
    return "";
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const repo = opts.repo || detectRepo();

  if (opts.dryRun) {
    console.log(`Dry run: ${LABELS.length} labels prepared${repo ? ` for ${repo}` : ""}:`);
    for (const l of LABELS) {
      console.log(`  - ${l.name} (#${l.color}): ${l.desc}`);
    }
    return;
  }

  if (!repo) {
    console.error("Error: Could not detect GitHub repository. Pass --repo owner/repo or set GITHUB_REPO.");
    process.exit(1);
  }

  try {
    execFileSync("gh", ["auth", "status"], { stdio: "ignore" });
  } catch {
    console.error("Error: GitHub CLI (gh) is not signed in. Run 'gh auth login' first or use --dry-run.");
    process.exit(1);
  }

  for (const l of LABELS) {
    execFileSync(
      "gh",
      ["label", "create", l.name, "--repo", repo, "--color", l.color, "--description", l.desc, "--force"],
      { stdio: "inherit" },
    );
  }
  console.log(`Done: synced ${LABELS.length} labels on ${repo}.`);
}

main();
