#!/usr/bin/env node
// Automated zero-dependency proof that Instant Dev-Stage-Prod hooks physically block accidental live pushes.
// Runs inside an isolated temporary folder in os.tmpdir() and leaves your real repository completely untouched.

import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function runGit(cwd, args, envExtra = {}) {
  try {
    const out = execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      env: { ...process.env, ...envExtra },
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: true, out: String(out || "").trim(), err: "" };
  } catch (e) {
    return {
      ok: false,
      out: String(e.stdout || "").trim(),
      err: String(e.stderr || e.message || "").trim(),
    };
  }
}

function runNode(cwd, args) {
  return execFileSync(process.execPath, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function copyRel(srcRoot, dstRoot, rel) {
  const src = path.join(srcRoot, rel);
  const dst = path.join(dstRoot, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

function main() {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "rk-hook-test-"));
  const remoteDir = path.join(tmpBase, "origin.git");
  const workDir = path.join(tmpBase, "work");
  let passed = 0;
  const total = 6;

  function check(label, ok, detail) {
    if (ok) {
      passed++;
      console.log(`[PASS] ${label}`);
    } else {
      console.error(`[FAIL] ${label}: ${detail}`);
    }
  }

  try {
    console.log("=== Instant Dev-Stage-Prod: Pre-Push Hook Self-Test ===");

    execFileSync("git", ["init", "--bare", remoteDir], { stdio: "ignore" });
    execFileSync("git", ["clone", remoteDir, workDir], { stdio: "ignore" });

    runGit(workDir, ["config", "user.name", "Hook Test Runner"]);
    runGit(workDir, ["config", "user.email", "hook-test@example.com"]);
    runGit(workDir, ["checkout", "-B", "main"]);

    copyRel(ROOT, workDir, ".github/hooks/pre-push");
    copyRel(ROOT, workDir, ".github/private-branches.txt");
    copyRel(ROOT, workDir, "scripts/ai-notes.mjs");
    copyRel(ROOT, workDir, "_ops/notes/README.md");
    fs.chmodSync(path.join(workDir, ".github/hooks/pre-push"), 0o755);

    fs.writeFileSync(path.join(workDir, "app.txt"), "v1\n");
    runGit(workDir, ["add", "."]);
    runGit(workDir, ["commit", "-m", "chore: initial starter fixture"]);
    runGit(workDir, ["config", "core.hooksPath", ".github/hooks"]);

    const initPush = runGit(workDir, ["push", "-u", "origin", "main"], { ALLOW_MAIN_PUSH: "1" });
    if (!initPush.ok) {
      throw new Error(`Setup push to main failed: ${initPush.err}`);
    }
    runGit(workDir, ["checkout", "-b", "staging"]);
    runGit(workDir, ["push", "-u", "origin", "staging"], { ALLOW_STAGING_PUSH: "1" });
    runGit(workDir, ["checkout", "main"]);

    // 1. Block direct push to main without ALLOW_MAIN_PUSH=1
    fs.writeFileSync(path.join(workDir, "app.txt"), "v2 direct main attempt\n");
    runGit(workDir, ["add", "app.txt"]);
    runGit(workDir, ["commit", "-m", "test: direct main push"]);
    const t1 = runGit(workDir, ["push", "origin", "main"], { ALLOW_MAIN_PUSH: "0" });
    check(
      "1/6 Blocks direct push to main without ALLOW_MAIN_PUSH=1",
      !t1.ok && t1.err.includes("Direct push to 'main' is disabled"),
      t1.err || "push unexpectedly succeeded"
    );

    // Reset main back to origin/main
    runGit(workDir, ["reset", "--hard", "origin/main"]);

    // 2. Block direct push to staging without ALLOW_STAGING_PUSH=1
    runGit(workDir, ["checkout", "staging"]);
    fs.writeFileSync(path.join(workDir, "app.txt"), "v2 direct staging attempt\n");
    runGit(workDir, ["add", "app.txt"]);
    runGit(workDir, ["commit", "-m", "test: direct staging push"]);
    const t2 = runGit(workDir, ["push", "origin", "staging"], { ALLOW_STAGING_PUSH: "0" });
    check(
      "2/6 Blocks direct push to staging without ALLOW_STAGING_PUSH=1",
      !t2.ok && t2.err.includes("Direct push to 'staging' is disabled"),
      t2.err || "push unexpectedly succeeded"
    );
    runGit(workDir, ["reset", "--hard", "origin/staging"]);

    // 3. Block private branch pattern matching .github/private-branches.txt
    runGit(workDir, ["checkout", "-b", "mock/final-test", "main"]);
    fs.writeFileSync(path.join(workDir, "answers.txt"), "secret\n");
    runGit(workDir, ["add", "answers.txt"]);
    runGit(workDir, ["commit", "-m", "test: private branch commit"]);
    const t3 = runGit(workDir, ["push", "origin", "mock/final-test"]);
    check(
      "3/6 Blocks private branch pattern (mock/final-test)",
      !t3.ok && t3.err.includes("matches .github/private-branches.txt"),
      t3.err || "push unexpectedly succeeded"
    );

    // 4. Block Dev feature branch missing _ops/notes/ handoff note
    runGit(workDir, ["checkout", "-b", "feat/demo-no-note", "main"]);
    fs.writeFileSync(path.join(workDir, "feature.txt"), "work in progress\n");
    runGit(workDir, ["add", "feature.txt"]);
    runGit(workDir, ["commit", "-m", "feat: commit without AI note"]);
    const t4 = runGit(workDir, ["push", "-u", "origin", "feat/demo-no-note"], { SKIP_AI_NOTE: "0" });
    check(
      "4/6 Blocks Dev branch push missing _ops/notes/ handoff note",
      !t4.ok && t4.err.includes("ai-notes"),
      t4.err || "push unexpectedly succeeded"
    );

    // 5. Allow Dev feature branch after adding conflict-free note via scripts/ai-notes.mjs
    runGit(workDir, ["checkout", "-b", "feat/demo-with-note"]);
    runNode(workDir, [
      "scripts/ai-notes.mjs",
      "add",
      "--ai",
      "claude",
      "--area",
      "demo",
      "--summary",
      "Verified Dev branch handoff note check",
      "--next",
      "Open PR for review",
    ]);
    runGit(workDir, ["add", "_ops/notes"]);
    runGit(workDir, ["commit", "-m", "docs: add AI handoff note"]);
    const t5 = runGit(workDir, ["push", "-u", "origin", "feat/demo-with-note"], { SKIP_AI_NOTE: "0" });
    check(
      "5/6 Allows Dev branch push once _ops/notes/ handoff note is added",
      t5.ok,
      t5.err || "push failed"
    );

    // 6. Allow main push when explicit ALLOW_MAIN_PUSH=1 is set
    runGit(workDir, ["checkout", "main"]);
    runGit(workDir, ["merge", "--no-ff", "feat/demo-with-note", "-m", "release: approved merge"]);
    const t6 = runGit(workDir, ["push", "origin", "main"], { ALLOW_MAIN_PUSH: "1" });
    check(
      "6/6 Allows Production push only with explicit ALLOW_MAIN_PUSH=1",
      t6.ok,
      t6.err || "push failed"
    );

    console.log(`\nResult: ${passed}/${total} safety hook checks passed (0 external dependencies).`);
    if (passed !== total) process.exit(1);
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
}

main();
