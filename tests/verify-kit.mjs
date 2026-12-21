#!/usr/bin/env node
// Zero-dependency Node 22 verification & clean-room security suite for AI Release Kit.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "url";

import {
  assertSafePaymentKey,
  evaluateCommitTests,
  handleStagingRequest,
  isStagingTestEndpointAllowed,
} from "../adapters/shared/release-core.mjs";
import { onRequest as cfOnRequest } from "../adapters/cloudflare-pages/functions/_middleware.js";
import vercelMiddleware from "../adapters/vercel/middleware.js";
import netlifyGate from "../adapters/netlify/netlify/edge-functions/staging-gate.js";
import { handleReviewRequest } from "../review/worker/worker.js";
import boardWorker, { resolveAlignment, resolveStage, resolveWhoseTurn } from "../board/worker/worker.js";
import {
  assertSafePaymentKey as guardAssertPayment,
  isNonProdTestEndpointAllowed as guardNonProdAllowed,
  isStagingTestEndpointAllowed as guardEndpointAllowed,
} from "../scripts/payment-guard.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL: ${name}\n  ${err && err.stack ? err.stack : err}`);
    process.exitCode = 1;
  }
}

function walkFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}

const TEST_ENV = {
  ENVIRONMENT: "stage",
  PRODUCTION_HOSTS: "example.com,www.example.com",
  DEV_HOSTS: "dev.example.com",
  STAGING_CANONICAL_HOST: "stage.example.com",
  STAGING_REDIRECT_FROM: "staging.example.com",
  PROJECT_NAME: "Demo App",
  GITHUB_REPO: "your-org/demo-app",
  PROD_BRANCH: "main",
  STAGING_BRANCH: "staging",
  STAGING_PASSWORD: "demo-passphrase-value",
  DEV_PASSWORD: "demo-dev-passphrase-value",
  STAGING_GATE_KEY: "demo-stage-gate-pepper-32bytes",
  DEV_GATE_KEY: "demo-dev-gate-pepper-32bytes",
  GITHUB_RELEASE_TOKEN: "demo-release-token-placeholder",
  STAGING_WEBHOOK_BYPASS_PATHS: "/api/billing/webhook",
  REQUIRE_PASSING_TESTS: "true",
};

function makeFetchMock(routes) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const key = `${init.method || "GET"} ${u.pathname}`;
    calls.push({ key, url, method: init.method || "GET", path: u.pathname, body: init.body ? JSON.parse(init.body) : null });
    const handler = routes[key];
    if (!handler) {
      return new Response(JSON.stringify({ message: "unmocked", key }), { status: 500 });
    }
    const res = typeof handler === "function" ? handler(init) : handler;
    return new Response(res.body !== undefined ? JSON.stringify(res.body) : "", { status: res.status || 200 });
  };
  return { fetchImpl, calls };
}

await test("1. Clean-room leak scan & copy hygiene across every file", async () => {
  const forbiddenEverywhere = [
    ["ab", "dul"].join(""),
    ["ha", "mid"].join(""),
    ["sea", "breeze"].join(""),
    ["sact", "qa", "tar"].join(""),
    ["image", "x"].join(""),
    ["work", "iva"].join(""),
    ["campfire", "critters"].join(""),
    ["do", "ha"].join(""),
    ["qa", "tar"].join(""),
    ["pmh", "-"].join(""),
    ["ghp", "_"].join(""),
    ["github_", "pat_"].join(""),
    ["pro ", "infrastructure"].join(""),
    ["money-", "back"].join(""),
    ["$", "49"].join(""),
    ["$", "295"].join(""),
    ["$", "750"].join(""),
    ["three-", "gate"].join(""),
    ["dev-stage-", "prod"].join(""),
    ["mit", "nc"].join(""),
  ];
  const brandToken = ["pmo", "hacks"].join("");
  const binaryExts = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".zip", ".mp4"]);
  const files = walkFiles(ROOT);
  assert.ok(files.length >= 25, "Expected at least 25 kit files");
  for (const file of files) {
    if (binaryExts.has(path.extname(file).toLowerCase())) continue;
    const rel = path.relative(ROOT, file);
    const text = fs.readFileSync(file, "utf8");
    const low = text.toLowerCase();
    for (const term of forbiddenEverywhere) {
      assert.equal(low.includes(term), false, `Forbidden token '${term}' found in ${rel}`);
    }
    if (rel !== "README.md") {
      assert.equal(low.includes(brandToken), false, `Brand token '${brandToken}' should only appear in README.md, found in ${rel}`);
    }
    assert.equal(text.includes("\u2014"), false, `Em dash found in ${rel}`);
    assert.equal(text.includes("\u2013"), false, `En dash found in ${rel}`);
    if (file.endsWith(".md")) {
      assert.equal(/\bUSD\b/.test(text), false, `Found currency code in markdown ${rel}; use $ format`);
    }
  }
});

await test("2. Syntax validation (node --check) across all .js and .mjs files", async () => {
  const jsFiles = walkFiles(ROOT).filter((f) => f.endsWith(".js") || f.endsWith(".mjs"));
  for (const f of jsFiles) {
    execFileSync(process.execPath, ["--check", f], { stdio: "pipe" });
  }
});

await test("3. Payment key guard blocks live keys on Dev & Stage and allows them only on Production", async () => {
  for (const envName of ["staging", "stage", "dev"]) {
    for (const bad of ["sk_live_123", "rk_live_123", "pk_live_123", "whsec_live_123", "paddle_live_123", "polar_live_123"]) {
      assert.throws(() => assertSafePaymentKey(bad, { ENVIRONMENT: envName }), /BLOCKED/);
      assert.throws(() => guardAssertPayment(bad, { ENVIRONMENT: envName }), /BLOCKED/);
    }
  }
  assert.equal(assertSafePaymentKey("sk_test_123", { ENVIRONMENT: "stage" }), true);
  assert.equal(assertSafePaymentKey("sk_test_123", { ENVIRONMENT: "dev" }), true);
  assert.equal(assertSafePaymentKey("sk_live_123", { ENVIRONMENT: "production" }), true);
  assert.equal(isStagingTestEndpointAllowed(new Request("https://stage.example.com/api/test"), TEST_ENV), true);
  assert.equal(guardNonProdAllowed(new Request("https://dev.example.com/api/test"), { ...TEST_ENV, ENVIRONMENT: "dev" }), true);
  assert.equal(isStagingTestEndpointAllowed(new Request("https://example.com/api/test"), TEST_ENV), false);
  assert.equal(guardEndpointAllowed(new Request("https://stage.example.com/api/test"), { ENVIRONMENT: "production" }), false);
});

await test("4. Production host bypasses lock and returns 404 on Dev/Stage endpoints", async () => {
  const next = async () => new Response("<html><body>Live Home</body></html>", { status: 200, headers: { "Content-Type": "text/html" } });
  const home = await handleStagingRequest(new Request("https://example.com/"), { env: TEST_ENV, next });
  assert.equal(home.status, 200);
  const body = await home.text();
  assert.ok(body.includes("Live Home"));
  assert.equal(body.includes("ai-release-kit-staging-bar"), false);

  for (const hidden of ["/release", "/release/", "/__staging-auth", "/__staging-lock", "/__staging-release", "/__dev-auth", "/__dev-lock"]) {
    const res = await handleStagingRequest(new Request(`https://example.com${hidden}`), { env: TEST_ENV, next });
    assert.equal(res.status, 404, `Expected 404 for ${hidden} on Production host`);
  }
});

await test("5. Stage unauthenticated lock (401 HTML + 401 JSON + webhook bypass + CSRF check)", async () => {
  const next = async () => new Response("OK", { status: 200 });
  const htmlLock = await handleStagingRequest(new Request("https://stage.example.com/pricing"), { env: TEST_ENV, next });
  assert.equal(htmlLock.status, 401);
  assert.equal(htmlLock.headers.get("X-Robots-Tag"), "noindex, nofollow, noarchive");
  assert.ok((await htmlLock.text()).includes("Stage is password protected"));

  const apiLock = await handleStagingRequest(new Request("https://stage.example.com/api/users"), { env: TEST_ENV, next });
  assert.equal(apiLock.status, 401);
  const apiJson = await apiLock.json();
  assert.equal(apiJson.error, "stage_private");
  assert.equal(apiJson.staging_private, true);

  const webhookOk = await handleStagingRequest(
    new Request("https://stage.example.com/api/billing/webhook", {
      method: "POST",
      headers: { "Stripe-Signature": "t=123,v1=abc" },
      body: "{}",
    }),
    { env: TEST_ENV, next },
  );
  assert.equal(webhookOk.status, 200);
  assert.equal(webhookOk.headers.get("X-Robots-Tag"), "noindex, nofollow, noarchive");

  const crossSite = await handleStagingRequest(
    new Request("https://stage.example.com/__staging-auth", {
      method: "POST",
      headers: { "Sec-Fetch-Site": "cross-site", "Content-Type": "application/x-www-form-urlencoded" },
      body: "password=demo-passphrase-value",
    }),
    { env: TEST_ENV, next },
  );
  assert.equal(crossSite.status, 403);
});

await test("6. Stage auth cookie flow, top ribbon attachment, and Release Hub rendering", async () => {
  const next = async () => new Response("<html><body><h1>App</h1></body></html>", { status: 200, headers: { "Content-Type": "text/html" } });

  const badLogin = await handleStagingRequest(
    new Request("https://stage.example.com/__staging-auth", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": "198.51.100.6" },
      body: "password=wrong&next=/pricing",
    }),
    { env: TEST_ENV, next },
  );
  assert.equal(badLogin.status, 401);
  assert.ok((await badLogin.text()).includes("Wrong password"));

  const goodLogin = await handleStagingRequest(
    new Request("https://stage.example.com/__staging-auth", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": "198.51.100.6" },
      body: `password=${encodeURIComponent(TEST_ENV.STAGING_PASSWORD)}&next=/pricing`,
    }),
    { env: TEST_ENV, next },
  );
  assert.equal(goodLogin.status, 302);
  assert.equal(goodLogin.headers.get("Location"), "/pricing");
  const cookieHeader = goodLogin.headers.get("Set-Cookie") || "";
  assert.ok(cookieHeader.includes("__Host-stg_gate="));
  assert.ok(cookieHeader.includes("HttpOnly"));
  assert.ok(cookieHeader.includes("Secure"));
  const cookiePair = cookieHeader.split(";")[0];

  const unlockedPage = await handleStagingRequest(
    new Request("https://stage.example.com/", { headers: { Cookie: cookiePair } }),
    { env: TEST_ENV, next },
  );
  assert.equal(unlockedPage.status, 200);
  assert.equal(unlockedPage.headers.get("X-Robots-Tag"), "noindex, nofollow, noarchive");
  const pageHtml = await unlockedPage.text();
  assert.ok(pageHtml.includes("ai-release-kit-staging-bar"));
  assert.ok(pageHtml.includes('href="/release/"'));

  const mockGh = makeFetchMock({
    "GET /repos/your-org/demo-app/compare/main...staging": { status: 200, body: { ahead_by: 1, behind_by: 0, commits: [{ sha: "abc1234", commit: { message: "feat: new pricing cards", author: { name: "Claude", date: "2026-12-07T00:00:00Z" } } }] } },
    "GET /repos/your-org/demo-app/commits": { status: 200, body: [{ sha: "main001", commit: { message: "Initial live site", author: { date: "2026-12-06T00:00:00Z" } } }] },
    "GET /repos/your-org/demo-app/pulls": { status: 200, body: [] },
    "GET /repos/your-org/demo-app/commits/abc1234/check-runs": { status: 200, body: { total_count: 1, check_runs: [{ name: "tests", status: "completed", conclusion: "success" }] } },
    "GET /repos/your-org/demo-app/commits/abc1234/status": { status: 200, body: { state: "success", statuses: [] } },
  });

  const hubRes = await handleStagingRequest(
    new Request("https://stage.example.com/release/", { headers: { Cookie: cookiePair } }),
    { env: TEST_ENV, next, fetchImpl: mockGh.fetchImpl },
  );
  assert.equal(hubRes.status, 200);
  const hubHtml = await hubRes.text();
  assert.ok(hubHtml.includes("AI Release Kit Controls"));
  assert.ok(hubHtml.includes("Synced with live"));
  assert.ok(hubHtml.includes("Passed (abc1234)"));
  assert.ok(hubHtml.includes("New pricing cards"));
});

await test("7. Three safe /release/ controls (sync, push_live behind guard, forward-only rollback)", async () => {
  const auth = `Basic ${btoa("stage:" + TEST_ENV.STAGING_PASSWORD)}`;
  const next = async () => new Response("OK", { status: 200 });
  const storedEvents = [];
  const historyStore = {
    async getLatestEvent(cur) {
      for (let i = storedEvents.length - 1; i >= 0; i--) {
        if (storedEvents[i].newMainSha === cur) return storedEvents[i];
      }
      return null;
    },
    async getPrevSha(cur) {
      const hit = storedEvents.find((e) => e.newMainSha === cur);
      return hit ? hit.prevMainSha : "";
    },
    async saveEvent(evt) {
      storedEvents.push(evt);
    },
  };

  // Extract valid _gate form token from /release/
  const hubRes = await handleStagingRequest(
    new Request("https://stage.example.com/release/", { headers: { Authorization: auth } }),
    { env: { ...TEST_ENV, GITHUB_RELEASE_TOKEN: "" }, next },
  );
  const html = await hubRes.text();
  const gateMatch = html.match(/name="_gate" value="([^"]+)"/);
  assert.ok(gateMatch, "Expected hidden _gate token in /release/ form");
  const gate = gateMatch[1];

  // A. sync_staging conflict stops safely (409 -> err=sync_conflict)
  const conflictRes = await handleStagingRequest(
    new Request("https://stage.example.com/__staging-release", {
      method: "POST",
      headers: { Authorization: auth, "Content-Type": "application/x-www-form-urlencoded" },
      body: `_gate=${gate}&action=sync_staging`,
    }),
    { env: TEST_ENV, next, fetchImpl: makeFetchMock({ "POST /repos/your-org/demo-app/merges": { status: 409, body: {} } }).fetchImpl },
  );
  assert.equal(conflictRes.headers.get("Location"), "/release/?err=sync_conflict");

  // B. push_live requires confirm=YES
  const noConfirm = await handleStagingRequest(
    new Request("https://stage.example.com/__staging-release", {
      method: "POST",
      headers: { Authorization: auth, "Content-Type": "application/x-www-form-urlencoded" },
      body: `_gate=${gate}&action=push_live`,
    }),
    { env: TEST_ENV, next },
  );
  assert.equal(noConfirm.headers.get("Location"), "/release/?err=confirm_needed");

  // C. push_live refuses when behind Production
  const behindMock = makeFetchMock({
    "GET /repos/your-org/demo-app/compare/main...staging": { status: 200, body: { ahead_by: 2, behind_by: 1, base_commit: { sha: "old111" } } },
  });
  const behindRes = await handleStagingRequest(
    new Request("https://stage.example.com/__staging-release", {
      method: "POST",
      headers: { Authorization: auth, "Content-Type": "application/x-www-form-urlencoded" },
      body: `_gate=${gate}&action=push_live&confirm=YES`,
    }),
    { env: TEST_ENV, next, fetchImpl: behindMock.fetchImpl },
  );
  assert.equal(behindRes.headers.get("Location"), "/release/?err=sync_first");

  // D. push_live succeeds when synced + exact-commit tests pass, storing prevMainSha
  const pushMock = makeFetchMock({
    "GET /repos/your-org/demo-app/compare/main...staging": {
      status: 200,
      body: { ahead_by: 2, behind_by: 0, base_commit: { sha: "prev0001" }, commits: [{ sha: "stagehead1" }] },
    },
    "GET /repos/your-org/demo-app/commits/stagehead1/check-runs": {
      status: 200,
      body: { total_count: 1, check_runs: [{ name: "verify", status: "completed", conclusion: "success" }] },
    },
    "GET /repos/your-org/demo-app/commits/stagehead1/status": { status: 200, body: { state: "success", statuses: [] } },
    "POST /repos/your-org/demo-app/merges": { status: 201, body: { sha: "live0002" } },
  });
  const pushOk = await handleStagingRequest(
    new Request("https://stage.example.com/__staging-release", {
      method: "POST",
      headers: { Authorization: auth, "Content-Type": "application/x-www-form-urlencoded" },
      body: `_gate=${gate}&action=push_live&confirm=YES`,
    }),
    { env: TEST_ENV, next, historyStore, fetchImpl: pushMock.fetchImpl },
  );
  assert.equal(pushOk.headers.get("Location"), "/release/?msg=live_ok");
  assert.equal(storedEvents[0].prevMainSha, "prev0001");

  // E. rollback_live creates forward-only commit and patches ref with force: false
  const rbMock = makeFetchMock({
    "GET /repos/your-org/demo-app/commits/main": {
      status: 200,
      body: { sha: "live0002", commit: { message: "release: push Stage batch live to Production" }, parents: [{ sha: "fallback" }] },
    },
    "GET /repos/your-org/demo-app/git/commits/prev0001": { status: 200, body: { tree: { sha: "tree0001" } } },
    "POST /repos/your-org/demo-app/git/commits": { status: 201, body: { sha: "revert0003" } },
    "PATCH /repos/your-org/demo-app/git/refs/heads/main": { status: 200, body: { object: { sha: "revert0003" } } },
  });
  const rbOk = await handleStagingRequest(
    new Request("https://stage.example.com/__staging-release", {
      method: "POST",
      headers: { Authorization: auth, "Content-Type": "application/x-www-form-urlencoded" },
      body: `_gate=${gate}&action=rollback_live&confirm=YES`,
    }),
    { env: TEST_ENV, next, historyStore, fetchImpl: rbMock.fetchImpl },
  );
  assert.equal(rbOk.headers.get("Location"), "/release/?msg=rollback_ok");
  const commitCall = rbMock.calls.find((c) => c.key === "POST /repos/your-org/demo-app/git/commits");
  assert.equal(commitCall.body.tree, "tree0001");
  assert.deepEqual(commitCall.body.parents, ["live0002"]);
  const patchCall = rbMock.calls.find((c) => c.key === "PATCH /repos/your-org/demo-app/git/refs/heads/main");
  assert.equal(patchCall.body.force, false);
});

await test("8. Cloudflare Pages, Vercel, and Netlify wrappers match Production/Dev/Stage rules", async () => {
  const next = async () => new Response("<html><body>Base</body></html>", { status: 200, headers: { "Content-Type": "text/html" } });

  const cfStg = await cfOnRequest({ request: new Request("https://stage.example.com/"), env: TEST_ENV, next });
  assert.equal(cfStg.status, 401);
  const cfProd = await cfOnRequest({ request: new Request("https://example.com/release/"), env: { ...TEST_ENV, ENVIRONMENT: "production" }, next });
  assert.equal(cfProd.status, 404);

  const vcStg = await vercelMiddleware(new Request("https://stage.example.com/"), { env: TEST_ENV, next });
  assert.equal(vcStg.status, 401);
  const vcProd = await vercelMiddleware(new Request("https://example.com/release/"), { env: { ...TEST_ENV, ENVIRONMENT: "production" }, next });
  assert.equal(vcProd.status, 404);

  const nfStg = await netlifyGate(new Request("https://stage.example.com/"), { next }, { env: TEST_ENV, next });
  assert.equal(nfStg.status, 401);
  const nfProd = await netlifyGate(new Request("https://example.com/release/"), { next }, { env: { ...TEST_ENV, ENVIRONMENT: "production" }, next });
  assert.equal(nfProd.status, 404);
});

await test("9. Board stage, turn, and alignment mapping logic", async () => {
  assert.equal(resolveStage({ state: "open", labels: [{ name: "stage:staging" }] }), "Staging");
  assert.equal(resolveStage({ state: "closed", labels: [] }), "Done");
  assert.equal(resolveStage({ state: "open", labels: [], pull_request: {} }), "AI Review");
  assert.equal(resolveWhoseTurn("Your Eyes", ["builder:claude"], ""), "Owner");
  assert.equal(resolveWhoseTurn("AI Review", ["builder:claude"], ""), "Reviewer AI");
  assert.equal(resolveWhoseTurn("AI Review", ["builder:claude"], "Reviewer"), "Builder AI");
  assert.equal(resolveAlignment(["deliverable", "drift-experiment"]), "Sandbox / Drift");
  assert.equal(resolveAlignment(["deliverable"]), "Aligned");
});

await test("10. CLI scripts (setup-labels --dry-run and alignment-check)", async () => {
  const dry = execFileSync(process.execPath, [path.join(ROOT, "scripts/setup-labels.mjs"), "--dry-run", "--repo", "org/app"], { encoding: "utf8" });
  assert.ok(dry.includes("stage:intake"));
  assert.ok(dry.includes("stage:done"));
  assert.ok(dry.includes("drift-experiment"));

  const align = execFileSync(process.execPath, [path.join(ROOT, "scripts/alignment-check.mjs")], { encoding: "utf8" });
  assert.ok(align.includes("STRATEGIC ALIGNMENT CHECK"));
  assert.ok(align.includes("Hard NOT Doing Fences"));
});

await test("11. Isolated Git repo test: pre-push hook blocks main, staging, private branches & missing AI notes", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ai-release-kit-test-"));
  const bare = path.join(tmp, "origin.git");
  const work = path.join(tmp, "work");
  try {
    execFileSync("git", ["init", "--bare", bare], { stdio: "pipe" });
    execFileSync("git", ["init", "-b", "main", work], { stdio: "pipe" });
    execFileSync("git", ["config", "user.name", "Test Bot"], { cwd: work, stdio: "pipe" });
    execFileSync("git", ["config", "user.email", "bot@example.com"], { cwd: work, stdio: "pipe" });

    // Copy hooks, private-branches.txt, and scripts/ai-notes.mjs into temp working repo
    fs.mkdirSync(path.join(work, ".github/hooks"), { recursive: true });
    fs.mkdirSync(path.join(work, "scripts"), { recursive: true });
    fs.mkdirSync(path.join(work, "_ops/notes"), { recursive: true });
    fs.copyFileSync(path.join(ROOT, ".github/hooks/pre-push"), path.join(work, ".github/hooks/pre-push"));
    fs.chmodSync(path.join(work, ".github/hooks/pre-push"), 0o755);
    fs.copyFileSync(path.join(ROOT, ".github/private-branches.txt"), path.join(work, ".github/private-branches.txt"));
    fs.copyFileSync(path.join(ROOT, "scripts/ai-notes.mjs"), path.join(work, "scripts/ai-notes.mjs"));
    fs.writeFileSync(path.join(work, "README.md"), "Init\n");

    execFileSync("git", ["add", "."], { cwd: work, stdio: "pipe" });
    execFileSync("git", ["commit", "-m", "init"], { cwd: work, stdio: "pipe" });
    execFileSync("git", ["remote", "add", "origin", bare], { cwd: work, stdio: "pipe" });
    execFileSync("git", ["config", "core.hooksPath", ".github/hooks"], { cwd: work, stdio: "pipe" });

    // 1. Direct push to main blocked without ALLOW_MAIN_PUSH=1
    assert.throws(() => execFileSync("git", ["push", "-u", "origin", "main"], { cwd: work, stdio: "pipe" }));

    // 2. Initial push to main succeeds WITH ALLOW_MAIN_PUSH=1
    execFileSync("git", ["push", "-u", "origin", "main"], { cwd: work, env: { ...process.env, ALLOW_MAIN_PUSH: "1" }, stdio: "pipe" });

    // 3. Direct push to staging blocked without ALLOW_STAGING_PUSH=1, succeeds WITH it
    execFileSync("git", ["checkout", "-b", "staging"], { cwd: work, stdio: "pipe" });
    assert.throws(() => execFileSync("git", ["push", "-u", "origin", "staging"], { cwd: work, stdio: "pipe" }));
    execFileSync("git", ["push", "-u", "origin", "staging"], { cwd: work, env: { ...process.env, ALLOW_STAGING_PUSH: "1" }, stdio: "pipe" });

    // 4. Private branch always blocked
    execFileSync("git", ["checkout", "-b", "private/secrets", "main"], { cwd: work, stdio: "pipe" });
    assert.throws(() => execFileSync("git", ["push", "-u", "origin", "private/secrets"], { cwd: work, env: { ...process.env, ALLOW_MAIN_PUSH: "1", ALLOW_STAGING_PUSH: "1" }, stdio: "pipe" }));

    // 5. Dev branch without AI note is blocked; adding note via ai-notes.mjs lets push succeed
    execFileSync("git", ["checkout", "-b", "feat/demo-test", "main"], { cwd: work, stdio: "pipe" });
    fs.writeFileSync(path.join(work, "feature.txt"), "hello\n");
    execFileSync("git", ["add", "feature.txt"], { cwd: work, stdio: "pipe" });
    execFileSync("git", ["commit", "-m", "feat: add demo"], { cwd: work, stdio: "pipe" });
    assert.throws(() => execFileSync("git", ["push", "-u", "origin", "feat/demo-test"], { cwd: work, stdio: "pipe" }));

    execFileSync(
      process.execPath,
      [path.join(work, "scripts/ai-notes.mjs"), "add", "--ai", "claude", "--area", "demo", "--summary", "Added demo file.", "--next", "Review PR."],
      { cwd: work, stdio: "pipe" },
    );
    execFileSync("git", ["add", "_ops/notes"], { cwd: work, stdio: "pipe" });
    execFileSync("git", ["commit", "-m", "docs: add handoff note"], { cwd: work, stdio: "pipe" });
    execFileSync("git", ["push", "-u", "origin", "feat/demo-test"], { cwd: work, stdio: "pipe" });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await test("12. Gate 1 Dev (dev.example.com): password lock, blue DEV ribbon, and hard 404 on /release/", async () => {
  const next = async () => new Response("<html><body><h1>Dev Build</h1></body></html>", { status: 200, headers: { "Content-Type": "text/html" } });

  // Dev lock screen returns 401 + noindex
  const devLock = await handleStagingRequest(new Request("https://dev.example.com/"), { env: TEST_ENV, next });
  assert.equal(devLock.status, 401);
  assert.equal(devLock.headers.get("X-Robots-Tag"), "noindex, nofollow, noarchive");
  assert.ok((await devLock.text()).includes("Dev is password protected"));

  // /release/ and /__staging-release are blocked with 404 on Dev even before login
  for (const blockedPath of ["/release", "/release/", "/__staging-release"]) {
    const res = await handleStagingRequest(new Request(`https://dev.example.com${blockedPath}`), { env: TEST_ENV, next });
    assert.equal(res.status, 404);
    assert.ok((await res.text()).includes("Dev environment has no Push Live controls"));
  }

  // Dev login sets __Host-dev_gate and attaches blue DEV bar without /release/ link
  const login = await handleStagingRequest(
    new Request("https://dev.example.com/__dev-auth", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `password=${encodeURIComponent(TEST_ENV.DEV_PASSWORD)}&next=/dashboard`,
    }),
    { env: TEST_ENV, next },
  );
  assert.equal(login.status, 302);
  assert.equal(login.headers.get("Location"), "/dashboard");
  const cookiePair = (login.headers.get("Set-Cookie") || "").split(";")[0];
  assert.ok(cookiePair.includes("__Host-dev_gate="));

  const devHome = await handleStagingRequest(
    new Request("https://dev.example.com/dashboard", { headers: { Cookie: cookiePair } }),
    { env: TEST_ENV, next },
  );
  assert.equal(devHome.status, 200);
  const body = await devHome.text();
  assert.ok(body.includes("ai-release-kit-dev-bar"));
  assert.ok(body.includes("No Push Live button"));
  assert.equal(body.includes("/release/"), false);
});

await test("13. Automatic 308 redirect from staging.example.com -> stage.example.com preserves path + query", async () => {
  const next = async () => new Response("OK", { status: 200 });
  const redir = await handleStagingRequest(new Request("https://staging.example.com/courses/ai?tab=syllabus"), { env: TEST_ENV, next });
  assert.equal(redir.status, 308);
  assert.equal(redir.headers.get("Location"), "https://stage.example.com/courses/ai?tab=syllabus");
  assert.equal(redir.headers.get("X-Robots-Tag"), "noindex, nofollow, noarchive");
});

await test("14. Stage hardened protections: exact-commit test gate and double-rollback lock", async () => {
  // Unit checks for evaluateCommitTests
  assert.equal(evaluateCommitTests({ check_runs: [] }, { statuses: [] }).passed, false);
  assert.equal(evaluateCommitTests({ check_runs: [{ name: "ci", status: "in_progress", conclusion: null }] }, null).passed, false);
  assert.equal(evaluateCommitTests({ check_runs: [{ name: "ci", status: "completed", conclusion: "failure" }] }, null).passed, false);
  assert.equal(evaluateCommitTests({ check_runs: [{ name: "ci", status: "completed", conclusion: "success" }] }, null).passed, true);
  assert.equal(evaluateCommitTests({ check_runs: [{ name: "lint", status: "completed", conclusion: "success" }] }, null, "playwright").passed, false);

  const auth = `Basic ${btoa("stage:" + TEST_ENV.STAGING_PASSWORD)}`;
  const next = async () => new Response("OK", { status: 200 });
  const hubRes = await handleStagingRequest(
    new Request("https://stage.example.com/release/", { headers: { Authorization: auth } }),
    { env: { ...TEST_ENV, GITHUB_RELEASE_TOKEN: "" }, next },
  );
  const gate = (await hubRes.text()).match(/name="_gate" value="([^"]+)"/)[1];

  // Failing/pending tests on Stage HEAD SHA blocks push_live
  const failedTestMock = makeFetchMock({
    "GET /repos/your-org/demo-app/compare/main...staging": {
      status: 200,
      body: { ahead_by: 1, behind_by: 0, base_commit: { sha: "base1" }, commits: [{ sha: "badsha99" }] },
    },
    "GET /repos/your-org/demo-app/commits/badsha99/check-runs": {
      status: 200,
      body: { total_count: 1, check_runs: [{ name: "verify", status: "completed", conclusion: "failure" }] },
    },
    "GET /repos/your-org/demo-app/commits/badsha99/status": { status: 200, body: { state: "failure", statuses: [] } },
  });
  const blockedPush = await handleStagingRequest(
    new Request("https://stage.example.com/__staging-release", {
      method: "POST",
      headers: { Authorization: auth, "Content-Type": "application/x-www-form-urlencoded" },
      body: `_gate=${gate}&action=push_live&confirm=YES`,
    }),
    { env: TEST_ENV, next, fetchImpl: failedTestMock.fetchImpl },
  );
  assert.equal(blockedPush.headers.get("Location"), "/release/?err=tests_not_passed");

  // Double-rollback lock blocks consecutive rollbacks via commit message AND historyStore
  const doubleRbMock = makeFetchMock({
    "GET /repos/your-org/demo-app/compare/main...staging": { status: 200, body: { ahead_by: 0, behind_by: 0, commits: [] } },
    "GET /repos/your-org/demo-app/commits": {
      status: 200,
      body: [{ sha: "rev999", commit: { message: "revert: roll back Production to previous release abc123", author: { date: "2026-12-07T00:00:00Z" } } }],
    },
    "GET /repos/your-org/demo-app/commits/main": {
      status: 200,
      body: { sha: "rev999", commit: { message: "revert: roll back Production to previous release abc123" }, parents: [{ sha: "older" }] },
    },
    "GET /repos/your-org/demo-app/pulls": { status: 200, body: [] },
  });
  const blockedRb = await handleStagingRequest(
    new Request("https://stage.example.com/__staging-release", {
      method: "POST",
      headers: { Authorization: auth, "Content-Type": "application/x-www-form-urlencoded" },
      body: `_gate=${gate}&action=rollback_live&confirm=YES`,
    }),
    { env: TEST_ENV, next, fetchImpl: doubleRbMock.fetchImpl },
  );
  assert.equal(blockedRb.headers.get("Location"), "/release/?err=already_rolled_back");

  const lockedHub = await handleStagingRequest(
    new Request("https://stage.example.com/release/", { headers: { Authorization: auth } }),
    { env: TEST_ENV, next, fetchImpl: doubleRbMock.fetchImpl },
  );
  const lockedHtml = await lockedHub.text();
  assert.ok(lockedHtml.includes("Double-rollback lock active"));
});

await test("15. Optional Step 0 Review Worker (KV publish, lock, sandboxed iframe, Trash it) & publish CLI dry-run", async () => {
  const store = new Map();
  const mockKv = {
    async get(k) {
      return store.has(k) ? store.get(k).value : null;
    },
    async put(k, v, opts) {
      store.set(k, { value: v, opts: opts || {} });
    },
    async delete(k) {
      store.delete(k);
    },
  };
  const revEnv = {
    REVIEW_KV: mockKv,
    REVIEW_PASSWORD: "demo-review-passphrase",
    REVIEW_PUBLISH_TOKEN: "demo-publish-secret",
    PROJECT_NAME: "Demo App",
    DEFAULT_TTL_DAYS: "14",
  };

  // Unauthenticated lock + rejected Bearer token
  const locked = await handleReviewRequest(new Request("https://review.example.com/"), revEnv);
  assert.equal(locked.status, 401);
  assert.equal(locked.headers.get("X-Robots-Tag"), "noindex, nofollow, noarchive");
  assert.ok((await locked.text()).includes("STEP 0 REVIEW"));

  const badPub = await handleReviewRequest(
    new Request("https://review.example.com/api/publish", {
      method: "POST",
      headers: { Authorization: "Bearer wrong", "Content-Type": "application/json" },
      body: JSON.stringify({ slug: "pricing-v2", html: "<h1>Hi</h1>" }),
    }),
    revEnv,
  );
  assert.equal(badPub.status, 401);

  // Valid Bearer publish creates KV entry with TTL and zero Git commits
  const goodPub = await handleReviewRequest(
    new Request("https://review.example.com/api/publish", {
      method: "POST",
      headers: { Authorization: `Bearer ${revEnv.REVIEW_PUBLISH_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: "pricing-v2",
        title: "Pricing Sketch v2",
        summary: "Layout test before Dev",
        html: "<!doctype html><html><body><h1>Sketch</h1></body></html>",
        ttlDays: 7,
      }),
    }),
    revEnv,
  );
  assert.equal(goodPub.status, 201);
  const pubJson = await goodPub.json();
  assert.equal(pubJson.url, "https://review.example.com/r/pricing-v2");
  assert.equal(store.get("rev:pricing-v2").opts.expirationTtl, 7 * 86400);

  // Unlock Review web session -> inspect gallery & sandboxed /r/pricing-v2 -> Trash it -> 404
  const authRes = await handleReviewRequest(
    new Request("https://review.example.com/__review-auth", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `password=${encodeURIComponent(revEnv.REVIEW_PASSWORD)}&next=/r/pricing-v2`,
    }),
    revEnv,
  );
  assert.equal(authRes.status, 302);
  const cookiePair = (authRes.headers.get("Set-Cookie") || "").split(";")[0];
  assert.ok(cookiePair.includes("__Host-rev_gate="));

  const gallery = await handleReviewRequest(
    new Request("https://review.example.com/", { headers: { Cookie: cookiePair } }),
    revEnv,
  );
  const galHtml = await gallery.text();
  assert.ok(galHtml.includes("Why keep Review separate from Dev?"));
  assert.ok(galHtml.includes("Pricing Sketch v2"));
  assert.ok(galHtml.includes("Build this"));

  const viewer = await handleReviewRequest(
    new Request("https://review.example.com/r/pricing-v2", { headers: { Cookie: cookiePair } }),
    revEnv,
  );
  assert.equal(viewer.status, 200);
  const viewHtml = await viewer.text();
  assert.ok(viewHtml.includes('sandbox="allow-scripts allow-forms"'));
  assert.ok(viewHtml.includes("Build this &rarr; Dev"));
  const gateToken = viewHtml.match(/name="_gate" value="([^"]+)"/)[1];

  const trashRes = await handleReviewRequest(
    new Request("https://review.example.com/__review-trash", {
      method: "POST",
      headers: { Cookie: cookiePair, "Content-Type": "application/x-www-form-urlencoded" },
      body: `_gate=${gateToken}&slug=pricing-v2`,
    }),
    revEnv,
  );
  assert.equal(trashRes.headers.get("Location"), "/?msg=trashed");

  const gone = await handleReviewRequest(
    new Request("https://review.example.com/r/pricing-v2", { headers: { Cookie: cookiePair } }),
    revEnv,
  );
  assert.equal(gone.status, 404);

  // CLI dry-run verification
  const tmpHtml = path.join(os.tmpdir(), "ai-release-kit-sketch-test.html");
  try {
    fs.writeFileSync(tmpHtml, "<h1>Test Sketch</h1>");
    const dryOut = execFileSync(
      process.execPath,
      [path.join(ROOT, "review/publish-review.mjs"), "--slug", "test-sketch", "--file", tmpHtml, "--dry-run"],
      { encoding: "utf8" },
    );
    const parsed = JSON.parse(dryOut);
    assert.equal(parsed.dryRun, true);
    assert.equal(parsed.slug, "test-sketch");
  } finally {
    fs.rmSync(tmpHtml, { force: true });
  }
});

await test("16. Hardening (HIGH-1): lock screens never leak _gate tokens & peppered HMAC cookies differ", async () => {
  const next = async () => new Response("OK", { status: 200 });
  const stageLockHtml = await (await handleStagingRequest(new Request("https://stage.example.com/"), { env: TEST_ENV, next })).text();
  assert.equal(stageLockHtml.includes("_gate"), false, "Stage lock screen must never embed _gate token");

  const devLockHtml = await (await handleStagingRequest(new Request("https://dev.example.com/"), { env: TEST_ENV, next })).text();
  assert.equal(devLockHtml.includes("_gate"), false, "Dev lock screen must never embed _gate token");

  const mockKv = { async get() { return null; }, async put() {}, async delete() {} };
  const revEnv = { REVIEW_KV: mockKv, REVIEW_PASSWORD: "demo-review-passphrase", REVIEW_GATE_KEY: "demo-rev-pepper", REVIEW_PUBLISH_TOKEN: "tok" };
  const revLockHtml = await (await handleReviewRequest(new Request("https://review.example.com/"), revEnv)).text();
  assert.equal(revLockHtml.includes("_gate"), false, "Review lock screen must never embed _gate token");

  // Cookie signed with STAGING_GATE_KEY differs from cookie signed without pepper
  const loginWithPepper = await handleStagingRequest(
    new Request("https://stage.example.com/__staging-auth", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": "198.51.100.16" },
      body: `password=${encodeURIComponent(TEST_ENV.STAGING_PASSWORD)}`,
    }),
    { env: TEST_ENV, next },
  );
  const loginNoPepper = await handleStagingRequest(
    new Request("https://stage.example.com/__staging-auth", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": "198.51.100.17" },
      body: `password=${encodeURIComponent(TEST_ENV.STAGING_PASSWORD)}`,
    }),
    { env: { ...TEST_ENV, STAGING_GATE_KEY: "", GITHUB_RELEASE_TOKEN: "" }, next },
  );
  const c1 = (loginWithPepper.headers.get("Set-Cookie") || "").split(";")[0];
  const c2 = (loginNoPepper.headers.get("Set-Cookie") || "").split(";")[0];
  assert.notEqual(c1, c2, "Server pepper must change derived session cookie HMAC");
});

await test("17. Hardening (MED-1): 5 failed logins trigger HTTP 429 lockout on Stage, Dev, Review & Basic Auth", async () => {
  const next = async () => new Response("OK", { status: 200 });

  // Stage form lockout
  for (let i = 1; i <= 5; i++) {
    const r = await handleStagingRequest(
      new Request("https://stage.example.com/__staging-auth", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": "203.0.113.10" },
        body: "password=bad-guess",
      }),
      { env: TEST_ENV, next },
    );
    assert.equal(r.status, i < 5 ? 401 : 429, `Stage attempt ${i} status mismatch`);
  }
  const blockedGoodStage = await handleStagingRequest(
    new Request("https://stage.example.com/__staging-auth", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": "203.0.113.10" },
      body: `password=${encodeURIComponent(TEST_ENV.STAGING_PASSWORD)}`,
    }),
    { env: TEST_ENV, next },
  );
  assert.equal(blockedGoodStage.status, 429);

  // Dev form lockout
  for (let i = 1; i <= 5; i++) {
    const r = await handleStagingRequest(
      new Request("https://dev.example.com/__dev-auth", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": "203.0.113.11" },
        body: "password=bad-guess",
      }),
      { env: TEST_ENV, next },
    );
    assert.equal(r.status, i < 5 ? 401 : 429, `Dev attempt ${i} status mismatch`);
  }

  // Basic Auth lockout on Stage
  const badBasic = `Basic ${btoa("stage:wrong-pw")}`;
  for (let i = 1; i <= 5; i++) {
    const r = await handleStagingRequest(
      new Request("https://stage.example.com/", {
        headers: { Authorization: badBasic, "CF-Connecting-IP": "203.0.113.12" },
      }),
      { env: TEST_ENV, next },
    );
    assert.equal(r.status, 401);
  }
  const blockedBasic = await handleStagingRequest(
    new Request("https://stage.example.com/", {
      headers: { Authorization: `Basic ${btoa("stage:" + TEST_ENV.STAGING_PASSWORD)}`, "CF-Connecting-IP": "203.0.113.12" },
    }),
    { env: TEST_ENV, next },
  );
  assert.equal(blockedBasic.status, 429);

  // Review Worker KV lockout
  const kvMap = new Map();
  const mockKv = {
    async get(k) { return kvMap.has(k) ? kvMap.get(k) : null; },
    async put(k, v) { kvMap.set(k, v); },
    async delete(k) { kvMap.delete(k); },
  };
  const revEnv = { REVIEW_KV: mockKv, REVIEW_PASSWORD: "demo-review-passphrase", REVIEW_GATE_KEY: "pep", REVIEW_PUBLISH_TOKEN: "tok" };
  for (let i = 1; i <= 5; i++) {
    const r = await handleReviewRequest(
      new Request("https://review.example.com/__review-auth", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": "203.0.113.13" },
        body: "password=wrong",
      }),
      revEnv,
    );
    assert.equal(r.status, i < 5 ? 401 : 429, `Review attempt ${i} status mismatch`);
  }
});

await test("18. Hardening (HIGH-2): Board worker fails closed (503), omits wildcard CORS, and enforces BOARD_READ_TOKEN", async () => {
  // No auth config -> 503 + no Access-Control-Allow-Origin + noindex
  const noConfig = await boardWorker.fetch(new Request("https://board.example.com/api/board"), {});
  assert.equal(noConfig.status, 503);
  assert.equal(noConfig.headers.get("Access-Control-Allow-Origin"), null);
  assert.equal(noConfig.headers.get("X-Robots-Tag"), "noindex, nofollow, noarchive");

  // With BOARD_READ_TOKEN + ALLOWED_ORIGIN -> 401 missing/bad token, 200 valid Bearer
  const securedEnv = { BOARD_READ_TOKEN: "super-secret-board-token", ALLOWED_ORIGIN: "https://stage.example.com" };
  const unauth = await boardWorker.fetch(new Request("https://board.example.com/api/board"), securedEnv);
  assert.equal(unauth.status, 401);
  assert.equal(unauth.headers.get("Access-Control-Allow-Origin"), "https://stage.example.com");

  const wrong = await boardWorker.fetch(
    new Request("https://board.example.com/api/board", { headers: { Authorization: "Bearer wrong-token" } }),
    securedEnv,
  );
  assert.equal(wrong.status, 401);

  const ok = await boardWorker.fetch(
    new Request("https://board.example.com/api/board", { headers: { Authorization: "Bearer super-secret-board-token" } }),
    securedEnv,
  );
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("Access-Control-Allow-Origin"), "https://stage.example.com");
  const okJson = await ok.json();
  assert.ok(Array.isArray(okJson.tickets));
});

await test("19. Hardening (MED-2 & MED-3): Release Hub strips unsafe links & installer wires Cloudflare/Vercel/Netlify cleanly", async () => {
  const auth = `Basic ${btoa("stage:" + TEST_ENV.STAGING_PASSWORD)}`;
  const next = async () => new Response("OK", { status: 200 });
  const hubRes = await handleStagingRequest(
    new Request("https://stage.example.com/release/", { headers: { Authorization: auth, "CF-Connecting-IP": "198.51.100.19" } }),
    {
      env: { ...TEST_ENV, GITHUB_RELEASE_TOKEN: "" },
      next,
      loadFallbackData: async () => ({
        stackedOnStaging: [
          {
            title: "XSS link check",
            summary: "Verifies javascript: URIs are stripped.",
            links: [
              { label: "Bad Link", href: "javascript:alert(1)" },
              { label: "Good Path", href: "/pricing" },
              { label: "Good External", href: "https://example.com/docs" },
            ],
          },
        ],
      }),
    },
  );
  assert.equal(hubRes.status, 200);
  const hubHtml = await hubRes.text();
  assert.equal(hubHtml.includes("javascript:alert"), false, "javascript: link must be stripped from Release Hub");
  assert.ok(hubHtml.includes('href="/pricing"'), "Safe relative path link should be preserved");
  assert.ok(hubHtml.includes('href="https://example.com/docs"'), "Safe https:// link should be preserved");

  // Verify non-destructive installer across all 3 edge hosts
  for (const [host, expectedAdapter] of [
    ["cloudflare", "functions/_middleware.js"],
    ["vercel", "middleware.js"],
    ["netlify", "netlify/edge-functions/staging-gate.js"],
  ]) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `ai-rk-install-${host}-`));
    try {
      execFileSync("git", ["init", "-b", "main", tmp], { stdio: "pipe" });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: tmp, stdio: "pipe" });
      execFileSync("git", ["config", "user.email", "t@example.com"], { cwd: tmp, stdio: "pipe" });
      fs.writeFileSync(path.join(tmp, "README.md"), "# User App\n");
      fs.writeFileSync(path.join(tmp, "LICENSE"), "User License\n");
      execFileSync("git", ["add", "."], { cwd: tmp, stdio: "pipe" });
      execFileSync("git", ["commit", "-m", "init"], { cwd: tmp, stdio: "pipe" });

      execFileSync(
        "bash",
        [path.join(ROOT, "scripts/install-into-repo.sh"), tmp, "--host", host, "--with-review", "--with-board"],
        { stdio: "pipe" },
      );

      assert.equal(fs.readFileSync(path.join(tmp, "README.md"), "utf8"), "# User App\n", "Installer must preserve README.md");
      assert.equal(fs.readFileSync(path.join(tmp, "LICENSE"), "utf8"), "User License\n", "Installer must preserve LICENSE");
      const adapterPath = path.join(tmp, expectedAdapter);
      assert.ok(fs.existsSync(adapterPath), `Expected installed adapter at ${expectedAdapter}`);
      execFileSync(process.execPath, ["--check", adapterPath], { stdio: "pipe" });
      // Verify the rewritten relative import actually resolves in Node ESM
      const modUrl = new URL(`file://${adapterPath}`).href;
      const loaded = await import(modUrl);
      assert.ok(loaded, `Installed ${host} adapter should import cleanly`);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
});

console.log(`\nSummary: ${passed} passed, ${process.exitCode ? 1 : 0} failed`);
