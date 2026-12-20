#!/usr/bin/env node
// One-step local bootstrap for Instant Dev-Stage-Prod.
// Configures local Git safety hooks, checks Node/Git/gh toolchain, and creates local dev & staging branches if missing.

import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function tryRun(cmd, args) {
  try {
    return { ok: true, out: execFileSync(cmd, args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim() };
  } catch (err) {
    return { ok: false, out: String(err.stderr || err.message || "").trim() };
  }
}

function ensureBranch(name) {
  const exists = tryRun("git", ["rev-parse", "--verify", name]);
  if (!exists.ok) {
    const mk = tryRun("git", ["branch", name]);
    if (mk.ok) console.log(`Created local '${name}' branch from HEAD.`);
  }
}

function main() {
  console.log("=== Instant Dev-Stage-Prod: Bootstrap ===");
  console.log(`Node: ${process.version}`);

  const hookPath = path.join(ROOT, ".github", "hooks", "pre-push");
  if (fs.existsSync(hookPath)) {
    fs.chmodSync(hookPath, 0o755);
  }

  const inGit = tryRun("git", ["rev-parse", "--is-inside-work-tree"]);
  if (inGit.ok) {
    tryRun("git", ["config", "core.hooksPath", ".github/hooks"]);
    console.log("Git safety hook activated: core.hooksPath -> .github/hooks");

    const stagingBranch = process.env.STAGING_BRANCH || "staging";
    const devBranch = process.env.DEV_BRANCH || "dev";
    const hasHead = tryRun("git", ["rev-parse", "--verify", "HEAD"]);
    if (hasHead.ok) {
      ensureBranch(devBranch);
      ensureBranch(stagingBranch);
    }
  } else {
    console.log("Notice: Not inside an initialized Git repo yet. Run 'git init' first, then re-run bootstrap.");
  }

  const ghVer = tryRun("gh", ["--version"]);
  if (ghVer.ok) {
    const ghAuth = tryRun("gh", ["auth", "status"]);
    console.log(`GitHub CLI: installed (${ghAuth.ok ? "authenticated" : "not signed in yet"})`);
  } else {
    console.log("GitHub CLI: not installed (optional for scripts/setup-labels.mjs and PR listing).");
  }

  console.log("\nNext steps:");
  console.log("  1. Review _ops/STRATEGY.md and fill your 90-day goal + hard NOT-doing fences.");
  console.log("  2. Run 'node scripts/alignment-check.mjs' before starting an AI coding session.");
  console.log("  3. Run 'node scripts/test-hooks.mjs' to verify all 6 local pre-push safety checks pass.");
  console.log("  4. Optional Pro add-on (pmohacks.com/dev-stage-prod/): adds review.* Worker, stage.* hub, and host adapters.");
}

main();
