// Portable Web-Standard Dev/Stage Gate & /release/ Hub core (zero external dependencies).
// Runs cleanly on Cloudflare Pages Functions, Vercel Edge Middleware, Netlify Edge Functions, and Node 22+.

const STAGE_COOKIE = "__Host-stg_gate";
const DEV_COOKIE = "__Host-dev_gate";
const COOKIE_SECONDS = 30 * 24 * 60 * 60;
const AUTH_PATH = "/__staging-auth";
const LOCK_PATH = "/__staging-lock";
const RELEASE_ACTION_PATH = "/__staging-release";
const DEV_AUTH_PATH = "/__dev-auth";
const DEV_LOCK_PATH = "/__dev-lock";
const DEFAULT_WEBHOOK_PATHS = ["/api/billing/webhook", "/api/stripe/webhook"];
const NON_PROD_ENVS = new Set(["staging", "stage", "dev"]);
const ALLOWED_CONCLUDED = new Set(["success", "skipped", "neutral"]);
const FAILED_CONCLUDED = new Set(["failure", "cancelled", "timed_out", "action_required", "stale", "startup_failure"]);
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
const MEM_RATE_LIMITS = new Map();
const LIVE_PAYMENT_KEY_PATTERNS = [
  /^sk_live_/i,
  /^rk_live_/i,
  /^pk_live_/i,
  /^whsec_live_/i,
  /^paddle_live_/i,
  /^polar_live_/i,
];

/**
 * Code-level guard refusing live payment keys outside Production.
 */
export function assertSafePaymentKey(secretKey, env = {}) {
  const key = String(secretKey || "").trim();
  const environment = String(env.ENVIRONMENT || "stage").trim().toLowerCase();
  if (!key || environment === "production") return true;
  if (LIVE_PAYMENT_KEY_PATTERNS.some((re) => re.test(key))) {
    throw new Error(
      `BLOCKED: Refusing live payment key in '${environment}' environment. Only test keys are allowed outside Production.`,
    );
  }
  return true;
}

/**
 * Returns true ONLY on non-Production environments (stage, staging, dev) and NEVER on Production hosts.
 */
export function isStagingTestEndpointAllowed(request, env = {}) {
  const environment = String(env.ENVIRONMENT || "").trim().toLowerCase();
  if (!NON_PROD_ENVS.has(environment)) return false;
  try {
    if (isProductionHost(new URL(request.url).hostname, env)) return false;
  } catch {
    return false;
  }
  return true;
}

export const isNonProdTestEndpointAllowed = isStagingTestEndpointAllowed;

/**
 * Evaluates GitHub Check Runs + Commit Statuses for one exact commit SHA.
 */
export function evaluateCommitTests(checkRunsData, statusData, requiredCheckName = "") {
  const reqName = String(requiredCheckName || "").trim();
  const checkRuns = Array.isArray(checkRunsData && checkRunsData.check_runs) ? checkRunsData.check_runs : [];
  const statuses = Array.isArray(statusData && statusData.statuses) ? statusData.statuses : [];
  const combinedState = String((statusData && statusData.state) || "").trim().toLowerCase();

  if (reqName) {
    const namedRun = checkRuns.find((cr) => cr && String(cr.name || "").trim() === reqName);
    const namedStatus = statuses.find((st) => st && String(st.context || "").trim() === reqName);
    if (!namedRun && !namedStatus) {
      return {
        passed: false,
        state: "missing",
        reason: `Required check '${reqName}' has not run on this exact commit yet.`,
      };
    }
    if (namedRun) {
      if (namedRun.status !== "completed") {
        return { passed: false, state: "pending", reason: `Required check '${reqName}' is still running.` };
      }
      if (String(namedRun.conclusion || "").toLowerCase() !== "success") {
        return { passed: false, state: "failed", reason: `Required check '${reqName}' did not pass.` };
      }
    }
    if (namedStatus && String(namedStatus.state || "").toLowerCase() !== "success") {
      return { passed: false, state: "failed", reason: `Required status '${reqName}' is not green.` };
    }
  }

  for (const cr of checkRuns) {
    if (!cr) continue;
    if (cr.status !== "completed") {
      return { passed: false, state: "pending", reason: "Tests are still running on this exact Stage commit." };
    }
    const concl = String(cr.conclusion || "").toLowerCase();
    if (FAILED_CONCLUDED.has(concl) || !ALLOWED_CONCLUDED.has(concl)) {
      return { passed: false, state: "failed", reason: "At least one test run failed on this exact Stage commit." };
    }
  }

  for (const st of statuses) {
    if (!st) continue;
    const state = String(st.state || "").toLowerCase();
    if (state === "pending") {
      return { passed: false, state: "pending", reason: "Commit statuses are still running on this Stage commit." };
    }
    if (state === "failure" || state === "error") {
      return { passed: false, state: "failed", reason: "A commit status failed on this exact Stage commit." };
    }
  }

  const passedRuns = checkRuns.filter((cr) => cr && cr.status === "completed" && String(cr.conclusion || "").toLowerCase() === "success").length;
  const passedStatuses = statuses.filter((st) => st && String(st.state || "").toLowerCase() === "success").length;
  const hasCombinedSuccess = combinedState === "success" && statuses.length > 0;

  if (passedRuns + passedStatuses === 0 && !hasCombinedSuccess) {
    return { passed: false, state: "missing", reason: "No passing test check found on this exact Stage commit yet." };
  }

  return {
    passed: true,
    state: "passed",
    count: passedRuns + passedStatuses,
    reason: `Passed ${passedRuns + passedStatuses} check(s) on exact Stage commit.`,
  };
}

/**
 * Unified request handler for edge middlewares (Production, Dev, and Stage).
 */
export async function handleStagingRequest(request, options = {}) {
  const env = options.env || {};
  const next = options.next;
  if (typeof next !== "function") {
    throw new Error("handleStagingRequest requires an options.next() callback.");
  }

  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();
  const prodHostsBypass = isProductionHost(host, env);
  const environment = String(env.ENVIRONMENT || "").trim().toLowerCase();

  const isStagingControlPath =
    url.pathname === "/release" ||
    url.pathname === "/release/" ||
    url.pathname === AUTH_PATH ||
    url.pathname === LOCK_PATH ||
    url.pathname === RELEASE_ACTION_PATH;

  // 1. Hard Production lockout: never gate Production, and return 404 for Stage/Release paths.
  if (prodHostsBypass || environment === "production") {
    if (isStagingControlPath || url.pathname === DEV_AUTH_PATH || url.pathname === DEV_LOCK_PATH) {
      return textResp(404, "Not Found");
    }
    return await next();
  }

  // 2. Gate 1 Dev handler (dev.yourdomain.com): password-locked, noindex, isolated DB, zero Push Live controls.
  const isDevEnv = environment === "dev" || isHostInCsv(host, env.DEV_HOSTS);
  if (isDevEnv) {
    return await handleDevRequest(request, url, env, next, options);
  }

  // 3. Optional automatic clean redirect (e.g. staging.yourdomain.com -> stage.yourdomain.com).
  const redirectFromHosts = parseCsvSet(env.STAGING_REDIRECT_FROM, []);
  const canonicalStageHost = String(env.STAGING_CANONICAL_HOST || "").trim().toLowerCase();
  if (redirectFromHosts.has(host) && canonicalStageHost && canonicalStageHost !== host) {
    return new Response(null, {
      status: 308,
      headers: {
        Location: `https://${canonicalStageHost}${url.pathname}${url.search}`,
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow, noarchive",
        "Referrer-Policy": "same-origin",
      },
    });
  }

  // 4. Gate 2 Stage handler (fail closed whenever non-production staging config is incomplete).
  const isStageEnv =
    environment === "staging" ||
    environment === "stage" ||
    (canonicalStageHost !== "" && host === canonicalStageHost);
  if (!isStageEnv) {
    if (isStagingControlPath) {
      return textResp(404, "Not Found");
    }
    return textResp(
      503,
      "Staging gate misconfigured: ENVIRONMENT is not set to production, dev, or stage.",
    );
  }
  const secret = String(env.STAGING_PASSWORD || "").trim();
  if (!secret) {
    return textResp(503, "Staging gate misconfigured: STAGING_PASSWORD is not set.");
  }

  // Security note: this bypass only skips the Stage password screen for configured webhook paths.
  // Your downstream webhook endpoint MUST still cryptographically verify the HMAC signature!
  const webhookPaths = parseCsvSet(env.STAGING_WEBHOOK_BYPASS_PATHS, DEFAULT_WEBHOOK_PATHS);
  const hasWebhookSig =
    request.headers.has("Stripe-Signature") ||
    request.headers.has("Paddle-Signature") ||
    request.headers.has("Webhook-Signature") ||
    request.headers.has("X-Hub-Signature-256");
  if (request.method === "POST" && webhookPaths.has(url.pathname) && hasWebhookSig) {
    return withNoIndex(await next());
  }

  const stagePepper = String(env.STAGING_GATE_KEY || env.GITHUB_RELEASE_TOKEN || "").trim();
  const stageSignKey = stagePepper ? `${secret}|${stagePepper}` : secret;
  const ipKey = `stage:${clientIp(request)}`;

  if (url.pathname === LOCK_PATH) {
    if (request.method === "POST") {
      if (!isAllowedFormPost(request, url)) return textResp(403, "Forbidden");
      return redirect("/", [clearGateCookie(STAGE_COOKIE)]);
    }
    return lockScreen("/", "", env, "stage");
  }

  if (url.pathname === AUTH_PATH) {
    if (request.method !== "POST") return redirect("/");
    if (!isAllowedFormPost(request, url)) return textResp(403, "Forbidden");
    const params = new URLSearchParams(await request.text());
    const submitted = String(params.get("password") || "").trim();
    const nextPath = safeNext(params.get("next") || "/");
    if (await isRateLimited(ipKey, options.rateLimitStore)) {
      return lockScreen(nextPath, "Too many failed attempts. Wait 15 minutes and try again.", env, "stage", 429);
    }
    if (await passwordMatches(submitted, secret)) {
      await resetRateLimit(ipKey, options.rateLimitStore);
      const token = await expectedGateToken(stageSignKey, "ai-release-kit-staging-gate-v1");
      return redirect(nextPath, [setGateCookie(STAGE_COOKIE, token)]);
    }
    const lockedNow = await recordRateLimitFailure(ipKey, options.rateLimitStore);
    return lockScreen(
      nextPath,
      lockedNow ? "Too many failed attempts. Wait 15 minutes and try again." : "Wrong password. Please try again.",
      env,
      "stage",
      lockedNow ? 429 : 401,
    );
  }

  const expectedGate = await expectedGateToken(stageSignKey, "ai-release-kit-staging-gate-v1");
  const cookieVal = parseCookies(request)[STAGE_COOKIE] || "";
  let unlocked = !!(cookieVal && safeEqual(cookieVal, expectedGate));
  const authHeader = request.headers.get("Authorization");
  if (!unlocked && authHeader && /^Basic\s+/i.test(authHeader)) {
    if (await isRateLimited(ipKey, options.rateLimitStore)) {
      return textResp(429, "Too many failed attempts. Wait 15 minutes and try again.");
    }
    unlocked = await basicAuthMatches(authHeader, secret);
    if (unlocked) await resetRateLimit(ipKey, options.rateLimitStore);
    else await recordRateLimitFailure(ipKey, options.rateLimitStore);
  }

  if (unlocked) {
    if (url.pathname === RELEASE_ACTION_PATH) {
      if (request.method !== "POST") return redirect("/release/");
      if (!isAllowedFormPost(request, url)) return textResp(403, "Forbidden");
      return await handleReleaseAction(request, env, stageSignKey, options);
    }
    if (url.pathname === "/release" || url.pathname === "/release/") {
      return await renderReleaseHub(url, env, stageSignKey, options);
    }
    const res = withNoIndex(await next());
    return maybeAttachEnvBar(res, url, env, "stage");
  }

  if (url.pathname.startsWith("/api/")) {
    return jsonError(401, "stage_private");
  }

  const nextTarget = safeNext(url.pathname + url.search);
  return lockScreen(nextTarget, "", env, "stage");
}

async function handleDevRequest(request, url, env, next, options = {}) {
  if (
    url.pathname === "/release" ||
    url.pathname === "/release/" ||
    url.pathname === RELEASE_ACTION_PATH ||
    url.pathname === AUTH_PATH ||
    url.pathname === LOCK_PATH
  ) {
    return textResp(404, "Dev environment has no Push Live controls. Promote approved updates to Stage first.");
  }

  const devSecret = String(env.DEV_PASSWORD || env.STAGING_PASSWORD || "").trim();
  if (!devSecret) {
    return textResp(503, "Dev gate misconfigured: DEV_PASSWORD is not set.");
  }

  const devPepper = String(env.DEV_GATE_KEY || env.STAGING_GATE_KEY || "").trim();
  const devSignKey = devPepper ? `${devSecret}|${devPepper}` : devSecret;
  const ipKey = `dev:${clientIp(request)}`;

  if (url.pathname === DEV_LOCK_PATH) {
    if (request.method === "POST") {
      if (!isAllowedFormPost(request, url)) return textResp(403, "Forbidden");
      return redirect("/", [clearGateCookie(DEV_COOKIE)]);
    }
    return lockScreen("/", "", env, "dev");
  }

  if (url.pathname === DEV_AUTH_PATH) {
    if (request.method !== "POST") return redirect("/");
    if (!isAllowedFormPost(request, url)) return textResp(403, "Forbidden");
    const params = new URLSearchParams(await request.text());
    const submitted = String(params.get("password") || "").trim();
    const nextPath = safeNext(params.get("next") || "/");
    if (await isRateLimited(ipKey, options.rateLimitStore)) {
      return lockScreen(nextPath, "Too many failed attempts. Wait 15 minutes and try again.", env, "dev", 429);
    }
    if (await passwordMatches(submitted, devSecret)) {
      await resetRateLimit(ipKey, options.rateLimitStore);
      const token = await expectedGateToken(devSignKey, "ai-release-kit-dev-gate-v1");
      return redirect(nextPath, [setGateCookie(DEV_COOKIE, token)]);
    }
    const lockedNow = await recordRateLimitFailure(ipKey, options.rateLimitStore);
    return lockScreen(
      nextPath,
      lockedNow ? "Too many failed attempts. Wait 15 minutes and try again." : "Wrong password. Please try again.",
      env,
      "dev",
      lockedNow ? 429 : 401,
    );
  }

  const expectedGate = await expectedGateToken(devSignKey, "ai-release-kit-dev-gate-v1");
  const cookieVal = parseCookies(request)[DEV_COOKIE] || "";
  let unlocked = !!(cookieVal && safeEqual(cookieVal, expectedGate));
  const authHeader = request.headers.get("Authorization");
  if (!unlocked && authHeader && /^Basic\s+/i.test(authHeader)) {
    if (await isRateLimited(ipKey, options.rateLimitStore)) {
      return textResp(429, "Too many failed attempts. Wait 15 minutes and try again.");
    }
    unlocked = await basicAuthMatches(authHeader, devSecret);
    if (unlocked) await resetRateLimit(ipKey, options.rateLimitStore);
    else await recordRateLimitFailure(ipKey, options.rateLimitStore);
  }

  if (unlocked) {
    const res = withNoIndex(await next());
    return maybeAttachEnvBar(res, url, env, "dev");
  }

  if (url.pathname.startsWith("/api/")) {
    return jsonError(401, "dev_private");
  }

  return lockScreen(safeNext(url.pathname + url.search), "", env, "dev");
}

function jsonError(status, code) {
  return new Response(JSON.stringify({ error: code, staging_private: code === "stage_private" }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
      "Referrer-Policy": "same-origin",
    },
  });
}

function isProductionHost(hostname, env) {
  return isHostInCsv(hostname, env.PRODUCTION_HOSTS);
}

function isHostInCsv(hostname, csv) {
  const host = String(hostname || "").toLowerCase();
  const configured = parseCsvSet(csv, []);
  if (configured.size === 0) return false;
  return configured.has(host);
}

function parseCsvSet(raw, fallbackList = []) {
  const s = String(raw || "").trim();
  if (!s) return new Set(fallbackList);
  return new Set(
    s
      .split(",")
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean),
  );
}

async function ghApi(token, repo, method, apiPath, body, fetchImpl = fetch) {
  const init = {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "ai-release-kit-release-hub",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    signal: AbortSignal.timeout(8000),
  };
  if (body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const res = await fetchImpl(`https://api.github.com/repos/${repo}${apiPath}`, init);
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { ok: res.ok, status: res.status, data };
}

function cleanCommitTitle(raw) {
  const first = String(raw || "").split("\n")[0].trim();
  const second = String(raw || "").split("\n").slice(1).map((l) => l.trim()).find(Boolean) || "";
  const chosen = /^Merge pull request #\d+ from /i.test(first) && second ? second : first;
  const cleaned = chosen
    .replace(/^Merge pull request #\d+ from [^:]+:\s*/i, "")
    .replace(/^Merge pull request #\d+ from \S+\s*/i, "")
    .replace(/^Merge pull request #\d+:\s*/i, "")
    .replace(/^(feat|fix|ops|docs|chore|refactor|test)(\([^)]+\))?:\s*/i, "")
    .replace(/\s*\(#\d+\)\s*$/, "")
    .trim();
  return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : "Release update";
}

function fmtShortDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });
}

function isRollbackCommitMessage(message) {
  return /^revert:\s*roll back\b/i.test(String(message || "").trim());
}

async function fetchStageHeadSha(token, repo, stagingBranch, cmpData, fetchImpl) {
  if (cmpData && Array.isArray(cmpData.commits) && cmpData.commits.length > 0) {
    const last = cmpData.commits[cmpData.commits.length - 1];
    if (last && last.sha) return String(last.sha);
  }
  const headRes = await ghApi(token, repo, "GET", `/commits/${encodeURIComponent(stagingBranch)}`, undefined, fetchImpl);
  if (headRes.ok && headRes.data && headRes.data.sha) {
    return String(headRes.data.sha);
  }
  return "";
}

async function fetchCommitTestStatus(token, repo, sha, env, fetchImpl) {
  if (!sha) {
    return { passed: false, state: "missing", sha: "", reason: "Could not determine Stage commit SHA for test verification." };
  }
  const [checksRes, statusRes] = await Promise.all([
    ghApi(token, repo, "GET", `/commits/${encodeURIComponent(sha)}/check-runs`, undefined, fetchImpl),
    ghApi(token, repo, "GET", `/commits/${encodeURIComponent(sha)}/status`, undefined, fetchImpl),
  ]);
  if (!checksRes.ok && !statusRes.ok) {
    return {
      passed: false,
      state: "missing",
      sha,
      reason: "Test checks have not reported cleanly on this exact Stage commit yet.",
    };
  }
  const evalResult = evaluateCommitTests(
    checksRes.ok ? checksRes.data : null,
    statusRes.ok ? statusRes.data : null,
    env.REQUIRED_CHECK_NAME || "",
  );
  return { ...evalResult, sha };
}

async function handleReleaseAction(request, env, secret, options) {
  const params = new URLSearchParams(await request.text());
  const gateToken = String(params.get("_gate") || "");
  const expectedGate = await expectedFormToken(secret);
  if (!gateToken || !safeEqual(gateToken, expectedGate)) {
    return redirect("/release/?err=bad_token");
  }

  const token = String(env.GITHUB_RELEASE_TOKEN || "").trim();
  const repo = String(env.GITHUB_REPO || "").trim();
  if (!token || !repo) {
    return redirect("/release/?err=no_key");
  }

  const prodBranch = String(env.PROD_BRANCH || "main").trim();
  const stagingBranch = String(env.STAGING_BRANCH || "staging").trim();
  const fetchImpl = options.fetchImpl || fetch;
  const historyStore = options.historyStore || null;
  const action = String(params.get("action") || "").trim();

  if (action === "sync_staging") {
    const res = await ghApi(token, repo, "POST", "/merges", {
      base: stagingBranch,
      head: prodBranch,
      commit_message: "chore(stage): sync Stage with latest Live updates",
    }, fetchImpl);
    if (res.status === 204) return redirect("/release/?msg=sync_already");
    if (res.status === 201) return redirect("/release/?msg=sync_ok");
    if (res.status === 409) return redirect("/release/?err=sync_conflict");
    if (res.status === 401 || res.status === 403) return redirect("/release/?err=token_perm");
    return redirect("/release/?err=gh_failed");
  }

  if (action === "push_live") {
    if (params.get("confirm") !== "YES") return redirect("/release/?err=confirm_needed");
    const cmp = await ghApi(
      token,
      repo,
      "GET",
      `/compare/${encodeURIComponent(prodBranch)}...${encodeURIComponent(stagingBranch)}`,
      undefined,
      fetchImpl,
    );
    if (!cmp.ok || !cmp.data) {
      return redirect(cmp.status === 401 || cmp.status === 403 ? "/release/?err=token_perm" : "/release/?err=gh_failed");
    }
    if ((cmp.data.ahead_by || 0) === 0) return redirect("/release/?msg=live_already");
    if ((cmp.data.behind_by || 0) > 0) return redirect("/release/?err=sync_first");

    const requireTests = String(env.REQUIRE_PASSING_TESTS ?? "true").trim().toLowerCase() !== "false";
    if (requireTests) {
      const stageSha = await fetchStageHeadSha(token, repo, stagingBranch, cmp.data, fetchImpl);
      const testGate = await fetchCommitTestStatus(token, repo, stageSha, env, fetchImpl);
      if (!testGate.passed) {
        return redirect("/release/?err=tests_not_passed");
      }
    }

    const prevMainSha = cmp.data.base_commit && cmp.data.base_commit.sha ? String(cmp.data.base_commit.sha) : "";
    const mergeRes = await ghApi(token, repo, "POST", "/merges", {
      base: prodBranch,
      head: stagingBranch,
      commit_message: "release: push Stage batch live to Production",
    }, fetchImpl);
    if (mergeRes.status === 204) return redirect("/release/?msg=live_already");
    if (mergeRes.status === 409) return redirect("/release/?err=sync_first");
    if (mergeRes.status === 401 || mergeRes.status === 403) return redirect("/release/?err=token_perm");
    if (mergeRes.status !== 201 || !mergeRes.data || !mergeRes.data.sha) return redirect("/release/?err=gh_failed");

    if (historyStore && typeof historyStore.saveEvent === "function") {
      await historyStore
        .saveEvent({
          action: "push_live",
          prevMainSha,
          newMainSha: String(mergeRes.data.sha),
          summary: `Batch of ${cmp.data.ahead_by} commit(s)`,
        })
        .catch(() => {});
    }
    return redirect("/release/?msg=live_ok");
  }

  if (action === "rollback_live") {
    if (params.get("confirm") !== "YES") return redirect("/release/?err=confirm_needed");
    const cur = await ghApi(token, repo, "GET", `/commits/${encodeURIComponent(prodBranch)}`, undefined, fetchImpl);
    if (!cur.ok || !cur.data || !cur.data.sha) {
      return redirect(cur.status === 401 || cur.status === 403 ? "/release/?err=token_perm" : "/release/?err=gh_failed");
    }
    const currentMainSha = String(cur.data.sha);

    // Double-rollback lock: block consecutive rollbacks via release history OR live commit message.
    const latestEvt =
      historyStore && typeof historyStore.getLatestEvent === "function"
        ? await historyStore.getLatestEvent(currentMainSha).catch(() => null)
        : null;
    const curMsg = cur.data.commit && cur.data.commit.message ? cur.data.commit.message : "";
    if ((latestEvt && latestEvt.action === "rollback_live") || isRollbackCommitMessage(curMsg)) {
      return redirect("/release/?err=already_rolled_back");
    }

    let targetSha = "";
    if (historyStore && typeof historyStore.getPrevSha === "function") {
      targetSha = String((await historyStore.getPrevSha(currentMainSha).catch(() => "")) || "");
    }
    if (!targetSha && Array.isArray(cur.data.parents) && cur.data.parents[0] && cur.data.parents[0].sha) {
      targetSha = String(cur.data.parents[0].sha);
    }
    if (!targetSha) return redirect("/release/?err=no_prev");

    const targetCommit = await ghApi(
      token,
      repo,
      "GET",
      `/git/commits/${encodeURIComponent(targetSha)}`,
      undefined,
      fetchImpl,
    );
    const treeSha = targetCommit.ok && targetCommit.data && targetCommit.data.tree && targetCommit.data.tree.sha;
    if (!treeSha) return redirect("/release/?err=gh_failed");

    // Forward-only rollback commit: restores previous tree without rewriting Git history or touching Stage.
    const newCommit = await ghApi(token, repo, "POST", "/git/commits", {
      message: `revert: roll back Production to previous release ${targetSha.slice(0, 7)}`,
      tree: treeSha,
      parents: [currentMainSha],
    }, fetchImpl);
    if (!newCommit.ok || !newCommit.data || !newCommit.data.sha) {
      return redirect(newCommit.status === 401 || newCommit.status === 403 ? "/release/?err=token_perm" : "/release/?err=gh_failed");
    }

    const refRes = await ghApi(
      token,
      repo,
      "PATCH",
      `/git/refs/heads/${encodeURIComponent(prodBranch)}`,
      { sha: String(newCommit.data.sha), force: false },
      fetchImpl,
    );
    if (!refRes.ok) {
      return redirect(refRes.status === 401 || refRes.status === 403 ? "/release/?err=token_perm" : "/release/?err=gh_failed");
    }

    if (historyStore && typeof historyStore.saveEvent === "function") {
      await historyStore
        .saveEvent({
          action: "rollback_live",
          prevMainSha: currentMainSha,
          newMainSha: String(newCommit.data.sha),
          summary: `Rolled back to ${targetSha.slice(0, 7)}`,
        })
        .catch(() => {});
    }
    return redirect("/release/?msg=rollback_ok");
  }

  return redirect("/release/");
}

async function loadReleaseData(env, options) {
  let fallback = {
    updatedLabel: "Just now",
    sync: { syncedWithProd: true, commitsBehindMain: 0, commitsAheadOfMain: 0 },
    stackedOnStaging: [],
    inPipeline: [],
    recentlyLive: [],
    liveConnected: false,
    previousLiveTitle: "",
    doubleRollbackLocked: false,
    testGate: { required: String(env.REQUIRE_PASSING_TESTS ?? "true").toLowerCase() !== "false", passed: false, state: "missing", sha: "", reason: "Waiting for commit test verification." },
  };
  if (typeof options.loadFallbackData === "function") {
    try {
      const custom = await options.loadFallbackData();
      if (custom) fallback = { ...fallback, ...custom };
    } catch {
      // keep starter defaults
    }
  }

  const token = String(env.GITHUB_RELEASE_TOKEN || "").trim();
  const repo = String(env.GITHUB_REPO || "").trim();
  if (!token || !repo) return fallback;

  const prodBranch = String(env.PROD_BRANCH || "main").trim();
  const stagingBranch = String(env.STAGING_BRANCH || "staging").trim();
  const fetchImpl = options.fetchImpl || fetch;
  const historyStore = options.historyStore || null;

  try {
    const [cmpRes, mainLogRes, pullsRes] = await Promise.all([
      ghApi(token, repo, "GET", `/compare/${encodeURIComponent(prodBranch)}...${encodeURIComponent(stagingBranch)}`, undefined, fetchImpl),
      ghApi(token, repo, "GET", `/commits?sha=${encodeURIComponent(prodBranch)}&per_page=8`, undefined, fetchImpl),
      ghApi(token, repo, "GET", "/pulls?state=open&per_page=25", undefined, fetchImpl),
    ]);

    if (cmpRes.ok && cmpRes.data) {
      const ahead = Number(cmpRes.data.ahead_by || 0);
      const behind = Number(cmpRes.data.behind_by || 0);
      fallback.sync = {
        syncedWithProd: behind === 0,
        commitsBehindMain: behind,
        commitsAheadOfMain: ahead,
      };
      if (ahead === 0) {
        fallback.stackedOnStaging = [];
      } else if (Array.isArray(cmpRes.data.commits)) {
        const liveCommits = cmpRes.data.commits.filter((c) => c && c.commit).slice(-10).reverse();
        if (liveCommits.length > 0 && fallback.stackedOnStaging.length === 0) {
          fallback.stackedOnStaging = liveCommits.map((c, idx) => ({
            id: c.sha || `c-${idx}`,
            title: cleanCommitTitle(c.commit.message),
            summary: "Approved and stacked on Stage, waiting for batch release.",
            owner: (c.commit.author && c.commit.author.name) || "Team",
            added: fmtShortDate(c.commit.author && c.commit.author.date),
            links: [{ label: "Open Stage Home", href: "/" }],
          }));
        }
      }
      if (fallback.testGate.required) {
        const stageSha = await fetchStageHeadSha(token, repo, stagingBranch, cmpRes.data, fetchImpl);
        const res = await fetchCommitTestStatus(token, repo, stageSha, env, fetchImpl);
        fallback.testGate = { ...fallback.testGate, ...res };
      } else {
        fallback.testGate = { required: false, passed: true, state: "bypassed", sha: "", reason: "Test gate disabled by config." };
      }
      fallback.liveConnected = true;
    }

    if (mainLogRes.ok && Array.isArray(mainLogRes.data)) {
      const items = mainLogRes.data.slice(0, 6).map((c) => ({
        title: cleanCommitTitle(c.commit && c.commit.message),
        date: fmtShortDate(c.commit && c.commit.author && c.commit.author.date),
      }));
      if (items.length > 0) fallback.recentlyLive = items;
      if (items.length > 1) fallback.previousLiveTitle = items[1].title;

      const latestMain = mainLogRes.data[0];
      const latestSha = latestMain && latestMain.sha ? String(latestMain.sha) : "";
      const latestMsg = latestMain && latestMain.commit && latestMain.commit.message ? latestMain.commit.message : "";
      const latestEvt =
        latestSha && historyStore && typeof historyStore.getLatestEvent === "function"
          ? await historyStore.getLatestEvent(latestSha).catch(() => null)
          : null;
      fallback.doubleRollbackLocked = (latestEvt && latestEvt.action === "rollback_live") || isRollbackCommitMessage(latestMsg);
    }

    if (pullsRes.ok && Array.isArray(pullsRes.data)) {
      fallback.inPipeline = pullsRes.data.map((p) => {
        const headRef = (p.head && p.head.ref) || "";
        return {
          title: cleanCommitTitle(p.title),
          owner: /^claude\//i.test(headRef) ? "Claude" : /^gemini\//i.test(headRef) ? "Gemini" : "Dev",
          stage: p.draft ? "Draft" : "Waiting for Stage OK",
          updated: fmtShortDate(p.updated_at),
        };
      });
    }
  } catch {
    // Graceful fallback if GitHub is unreachable
  }

  return fallback;
}

async function renderReleaseHub(url, env, secret, options) {
  const data = await loadReleaseData(env, options);
  const projectName = String(env.PROJECT_NAME || "Project").trim();
  const prodHostDisplay = String(env.PRODUCTION_HOSTS || "your live site").split(",")[0].trim();
  const sync = data.sync || { syncedWithProd: true, commitsBehindMain: 0, commitsAheadOfMain: 0 };
  const stacked = Array.isArray(data.stackedOnStaging) ? data.stackedOnStaging : [];
  const pipe = Array.isArray(data.inPipeline) ? data.inPipeline : [];
  const live = Array.isArray(data.recentlyLive) ? data.recentlyLive : [];
  const synced = !!sync.syncedWithProd;
  const aheadCount = Number(sync.commitsAheadOfMain || 0);
  const testGate = data.testGate || { required: true, passed: false, state: "missing", sha: "" };
  const testsOk = !testGate.required || !!testGate.passed;
  const doubleRollbackLocked = !!data.doubleRollbackLocked;
  const canPushLive = synced && testsOk && (aheadCount > 0 || stacked.length > 0);
  const formToken = await expectedFormToken(secret);

  const msg = url.searchParams.get("msg") || "";
  const err = url.searchParams.get("err") || "";
  const banners = {
    sync_ok: ["ok", "Live updates added into Stage cleanly. Everything stacked here is still intact."],
    sync_already: ["ok", "Stage already has 100% of the latest Live updates."],
    live_ok: ["ok", "Stage batch published live. Deployment starts within about 60 seconds."],
    live_already: ["ok", "Live Production already matches Stage. Nothing new to push."],
    rollback_ok: ["ok", "Production rolled back cleanly to the previous live release (~15s)."],
  };
  const errBanners = {
    no_key: ["warn", "One-time setup: add GITHUB_RELEASE_TOKEN and GITHUB_REPO in Stage settings to activate 1-tap release controls."],
    token_perm: ["err", "GitHub token rejected this action. Confirm Contents (Read & write), Pull requests, Checks, and Commit statuses (Read-only)."],
    sync_conflict: ["err", "Both Stage and Live edited the same file. Nothing was overwritten. Resolve safely on GitHub first."],
    sync_first: ["err", 'Stage is missing newer Live updates or a recent rollback. Click "Add Live Updates to Stage" first so Live is never overwritten.'],
    tests_not_passed: ["err", "Push Live is blocked until all tests pass on this exact Stage commit SHA."],
    already_rolled_back: ["err", "Double-rollback lock active: Live is already on a rollback commit. Ship a reviewed fix forward via Dev -> Stage instead."],
    confirm_needed: ["err", "Check the confirmation checkbox before pushing live or rolling back."],
    no_prev: ["err", "No previous live release found to roll back to yet."],
    bad_token: ["err", "Security token expired. Reload this page and try again."],
    gh_failed: ["err", "Could not reach GitHub right now. Try again in a moment; nothing was changed."],
  };

  let bannerHtml = "";
  if (msg && banners[msg]) {
    bannerHtml = `<div class="notice ${banners[msg][0]}" role="status">${escHtml(banners[msg][1])}</div>`;
  } else if (err && errBanners[err]) {
    bannerHtml = `<div class="notice ${errBanners[err][0]}" role="alert">${escHtml(errBanners[err][1])}</div>`;
  }

  const keyBanner = data.liveConnected
    ? ""
    : `<div class="notice warn" role="status">Setup tip: add <code>GITHUB_RELEASE_TOKEN</code> and <code>GITHUB_REPO</code> in Stage environment settings to enable 1-tap controls below.</div>`;

  const syncBadge = synced
    ? '<span class="pill ok">Synced with live</span>'
    : `<span class="pill warn">${sync.commitsBehindMain} live update(s) not on Stage yet</span>`;
  const shaShort = testGate.sha ? String(testGate.sha).slice(0, 7) : "HEAD";
  const testKpiText = !testGate.required
    ? "Bypassed"
    : testGate.passed
      ? `Passed (${shaShort})`
      : `Tests blocked (${shaShort})`;
  const prevTarget = data.previousLiveTitle || (live[1] && live[1].title) || "previous live commit";

  const stackedHtml = stacked.length
    ? stacked
        .map((item) => {
          const links = (item.links || [])
            .map((l) => {
              const safeHref = safeLinkHref(l && l.href);
              return safeHref ? `<a class="link-btn" href="${escHtml(safeHref)}">${escHtml(l.label)} &rarr;</a>` : "";
            })
            .filter(Boolean)
            .join("");
          return `<article class="item staged">
            <div class="meta-row"><span class="tag amber">Stacked on Stage</span><span class="muted">${escHtml(item.owner || "Team")} &middot; ${escHtml(item.added || "")}</span></div>
            <h3>${escHtml(item.title)}</h3>
            <p>${escHtml(item.summary || "")}</p>
            ${links ? `<div class="links">${links}</div>` : ""}
          </article>`;
        })
        .join("")
    : `<div class="empty">Nothing waiting in Stage right now. Stage matches live ${escHtml(prodHostDisplay)}.</div>`;

  const pipeHtml = pipe.length
    ? pipe
        .map((item) => {
          const isDraft = item.stage === "Draft";
          return `<article class="item">
            <div class="meta-row"><span class="tag ${isDraft ? "muted-tag" : "ink"}">${escHtml(item.stage || "In Progress")}</span><span class="muted">${escHtml(item.owner || "Dev")} &middot; ${escHtml(item.updated || "")}</span></div>
            <h3>${escHtml(item.title)}</h3>
          </article>`;
        })
        .join("")
    : `<div class="empty">No open Dev branches waiting for Stage right now.</div>`;

  const liveHtml = live.length
    ? live
        .map((item, idx) => `<li><strong>${idx === 0 ? '<span class="live-dot">LIVE</span> ' : ""}${escHtml(item.title)}</strong><span>${escHtml(item.date || "")}</span></li>`)
        .join("")
    : `<li><strong>Baseline live state</strong><span>Ready</span></li>`;

  let pushSubtitle = "No staged updates waiting to publish right now.";
  if (!synced) {
    pushSubtitle = "Blocked until Live updates or rollback commits are synced to Stage (Step 1).";
  } else if (!testsOk) {
    pushSubtitle = `Blocked: ${testGate.reason || "Tests must pass on this exact Stage commit before pushing live."}`;
  } else if (canPushLive) {
    pushSubtitle = `Publish ${stacked.length || aheadCount} approved update(s) to ${escHtml(prodHostDisplay)}.`;
  }

  const doc = `<!doctype html><html lang="en-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Stage Release Hub | ${escHtml(projectName)}</title><style>
*{box-sizing:border-box}body{margin:0;background:#F8FAFC;color:#0F172A;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
.top{background:#0F172A;color:#fff;padding:14px 18px;border-bottom:4px solid #FACC15}
.top-in{max-width:1040px;margin:0 auto;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}
.brand{display:flex;flex-wrap:wrap;align-items:center;gap:10px;font-weight:900;font-size:15px}
.pill{display:inline-block;padding:4px 10px;border-radius:99px;font-size:11px;font-weight:900;letter-spacing:.04em;text-transform:uppercase}
.pill.ok{background:#15803D;color:#fff}.pill.warn{background:#FACC15;color:#0F172A}.pill.err{background:#B91C1C;color:#fff}
.top-acts{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.lock-btn{background:#1E293B;color:#fff;border:2px solid #64748B;border-radius:8px;padding:7px 12px;font:700 12px/1 inherit;cursor:pointer;min-height:40px}
.wrap{max-width:1040px;margin:0 auto;padding:22px 16px 48px;display:grid;gap:22px}
.notice{padding:12px 14px;border-radius:10px;border:2px solid #0F172A;font-weight:800;font-size:14px}
.notice.ok{background:#DCFCE7;color:#14532D;border-color:#15803D}
.notice.warn{background:#FEF9C3;color:#713F12;border-color:#CA8A04}
.notice.err{background:#FEE2E2;color:#991B1B;border-color:#B91C1C}
.deck{background:#fff;border:3px solid #0F172A;border-radius:14px;padding:16px;box-shadow:0 5px 0 #0F172A;display:grid;gap:12px}
.deck-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px}
.deck-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;align-items:start}
.act-card{background:#F8FAFC;border:2px solid #0F172A;border-radius:12px;padding:12px;display:grid;gap:8px}
.act-card.primary{background:#FEFCE8}
.act-card.danger{background:#FFF1F2;border-color:#B91C1C}
.act-card p{margin:0;font-size:13px;color:#334155}
.act-btn{display:block;width:100%;min-height:48px;padding:12px 14px;border-radius:10px;border:3px solid #0F172A;font:900 14px/1.2 inherit;text-align:center;cursor:pointer;text-transform:uppercase;letter-spacing:.02em;list-style:none}
.act-btn::-webkit-details-marker{display:none}
.act-btn.ink{background:#0F172A;color:#fff;box-shadow:0 3px 0 #475569}
.act-btn.amber{background:#FACC15;color:#0F172A;box-shadow:0 4px 0 #0F172A}
.act-btn.red{background:#B91C1C;color:#fff;border-color:#7F1D1D;box-shadow:0 3px 0 #7F1D1D}
.act-btn[disabled]{opacity:.45;cursor:not-allowed}
.confirm-box{margin-top:10px;padding:12px;background:#fff;border:2px solid #0F172A;border-radius:10px;display:grid;gap:10px}
.chk{display:flex;align-items:flex-start;gap:8px;font-size:13px;font-weight:700;cursor:pointer}
.chk input{width:20px;height:20px;margin:0;flex:0 0 auto}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px}
.kpi{background:#fff;border:2px solid #0F172A;border-radius:12px;padding:14px;box-shadow:0 3px 0 #0F172A}
.kpi span{display:block;font-size:12px;font-weight:700;color:#475569}
.kpi strong{display:block;font-size:20px;font-weight:900;margin-top:4px}
.sec{display:grid;gap:12px}
h1{margin:0;font-size:21px;font-weight:900}h2{margin:0;font-size:18px;font-weight:900}
.sub{margin:2px 0 0;color:#475569;font-size:14px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(270px,1fr));gap:12px}
.item{background:#fff;border:2px solid #0F172A;border-radius:12px;padding:16px;box-shadow:0 3px 0 #0F172A;display:grid;gap:8px}
.item.staged{background:#FEFCE8;border-width:3px}
.item h3{margin:0;font-size:16px;font-weight:900}.item p{margin:0;font-size:14px;color:#334155}
.meta-row{display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:12px}
.tag{display:inline-block;padding:3px 8px;border-radius:6px;font-weight:900;font-size:11px;text-transform:uppercase}
.tag.amber{background:#FACC15;color:#0F172A;border:1px solid #0F172A}.tag.ink{background:#0F172A;color:#FACC15}.tag.muted-tag{background:#E2E8F0;color:#0F172A}
.muted{color:#475569;font-weight:600}.links{display:flex;flex-wrap:wrap;gap:6px}
.link-btn{display:inline-flex;align-items:center;min-height:40px;padding:7px 12px;border-radius:8px;background:#0F172A;color:#FACC15;text-decoration:none;font-weight:800;font-size:13px}
.empty{background:#fff;border:2px dashed #64748B;border-radius:12px;padding:18px;font-weight:700;color:#475569}
.live-list{margin:0;padding:0;list-style:none;background:#fff;border:2px solid #0F172A;border-radius:12px;overflow:hidden}
.live-list li{display:flex;justify-content:space-between;gap:12px;padding:11px 14px;border-bottom:1px solid #E2E8F0;font-size:14px}
.live-list li:last-child{border-bottom:0}.live-list span{color:#475569;font-weight:700;white-space:nowrap}
.live-dot{display:inline-block;background:#15803D;color:#fff;font-size:10px;font-weight:900;padding:2px 6px;border-radius:4px;margin-right:4px}
@media (prefers-reduced-motion: reduce){*{animation:none !important;transition:none !important}}
</style></head><body>
<header class="top"><div class="top-in">
  <div class="brand"><span>${escHtml(projectName)} &middot; PRIVATE STAGE HUB</span>${syncBadge}</div>
  <div class="top-acts">
    <a class="lock-btn" style="text-decoration:none;display:inline-flex;align-items:center" href="/">View Stage Site</a>
    <form method="POST" action="${LOCK_PATH}" style="margin:0"><button class="lock-btn" type="submit">Lock Stage</button></form>
  </div>
</div></header>
<main class="wrap">
  ${bannerHtml}
  ${keyBanner}
  <section class="deck" aria-labelledby="h-controls">
    <div class="deck-head">
      <div><h1 id="h-controls">AI Release Kit Controls</h1><p class="sub">Updated ${escHtml(data.updatedLabel || "Just now")} &middot; Safe batch controls</p></div>
    </div>
    <div class="deck-grid">
      <div class="act-card">
        <p><strong>1. Add Live Updates to Stage</strong><br>${synced ? "Stage already includes all latest Live updates and rollback commits." : `${sync.commitsBehindMain} live update(s) or rollback commit(s) must sync into Stage first.`}</p>
        <form method="POST" action="${RELEASE_ACTION_PATH}" style="margin:0">
          <input type="hidden" name="_gate" value="${escHtml(formToken)}">
          <input type="hidden" name="action" value="sync_staging">
          <button type="submit" class="act-btn ink" ${!data.liveConnected ? "disabled" : ""}>Add Live Updates to Stage</button>
        </form>
      </div>
      <div class="act-card primary">
        <p><strong>2. Push Stage Batch Live</strong><br>${pushSubtitle}</p>
        <details>
          <summary class="act-btn amber">Push Stage Batch Live</summary>
          <form method="POST" action="${RELEASE_ACTION_PATH}" class="confirm-box">
            <input type="hidden" name="_gate" value="${escHtml(formToken)}">
            <input type="hidden" name="action" value="push_live">
            <label class="chk"><input type="checkbox" name="confirm" value="YES" required> <span>I reviewed Stage and verified exact-commit tests are green.</span></label>
            <button type="submit" class="act-btn amber" ${!data.liveConnected || !synced || !testsOk ? "disabled" : ""}>Confirm: Publish Live Now</button>
          </form>
        </details>
      </div>
      <div class="act-card danger">
        <p><strong>3. Undo Last Live Release</strong><br>${doubleRollbackLocked ? "Double-rollback lock active: Live is already on a rollback commit. Ship a reviewed fix forward via Dev -> Stage." : `Restores ${escHtml(prodHostDisplay)} back to: <strong>${escHtml(prevTarget)}</strong> (forward-only commit).`}</p>
        <details>
          <summary class="act-btn red">Roll Back Live to Last Release</summary>
          <form method="POST" action="${RELEASE_ACTION_PATH}" class="confirm-box">
            <input type="hidden" name="_gate" value="${escHtml(formToken)}">
            <input type="hidden" name="action" value="rollback_live">
            <label class="chk"><input type="checkbox" name="confirm" value="YES" required> <span>Yes, roll live back once safely (forward-only commit, zero lost history).</span></label>
            <button type="submit" class="act-btn red" ${!data.liveConnected || doubleRollbackLocked ? "disabled" : ""}>Confirm: Roll Back Live Now</button>
          </form>
        </details>
      </div>
    </div>
  </section>
  <section class="kpis" aria-label="Release summary">
    <div class="kpi"><span>Stacked on Stage</span><strong>${stacked.length}</strong></div>
    <div class="kpi"><span>Live Parity</span><strong>${synced ? "100% Synced" : `${sync.commitsBehindMain} Behind`}</strong></div>
    <div class="kpi"><span>Exact-Commit Tests</span><strong>${escHtml(testKpiText)}</strong></div>
    <div class="kpi"><span>Billing Guard</span><strong>$0 Test Safe</strong></div>
  </section>
  <section class="sec" aria-labelledby="h-stacked">
    <h2 id="h-stacked">1. Stacked on Stage (Waiting for Batch Release)</h2>
    <div class="grid">${stackedHtml}</div>
  </section>
  <section class="sec" aria-labelledby="h-pipe">
    <h2 id="h-pipe">2. In Pipeline (Dev Branches / Waiting for Approval)</h2>
    <div class="grid">${pipeHtml}</div>
  </section>
  <section class="sec" aria-labelledby="h-live">
    <h2 id="h-live">3. Recently Shipped Live (${escHtml(prodHostDisplay)})</h2>
    <ul class="live-list">${liveHtml}</ul>
  </section>
</main></body></html>`;

  return new Response(doc, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
      "Referrer-Policy": "same-origin",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    },
  });
}

function lockScreen(nextPath, errMsg, env = {}, mode = "stage", statusCode = 401) {
  const isDev = mode === "dev";
  const projectName = String(env.PROJECT_NAME || "PROJECT").trim().toUpperCase();
  const prodHostDisplay = String(env.PRODUCTION_HOSTS || "your live site").split(",")[0].trim();
  const errHtml = errMsg ? `<p class="err" role="alert">${escHtml(errMsg)}</p>` : "";
  const badgeText = isDev ? `${escHtml(projectName)} &middot; PRIVATE DEV` : `${escHtml(projectName)} &middot; PRIVATE STAGE`;
  const heading = isDev ? "Dev is password protected" : "Stage is password protected";
  const sub = isDev
    ? "Test working branches with isolated data safely. Push Live controls stay disabled here."
    : "Enter the stage password to review approved batches and release safely.";
  const authAction = isDev ? DEV_AUTH_PATH : AUTH_PATH;
  const accent = isDev ? "#38BDF8" : "#FACC15";
  const btnTextColor = isDev ? "#0F172A" : "#0F172A";
  const btnLabel = isDev ? "Unlock Dev" : "Unlock Stage";
  const pageTitle = isDev ? `Private Dev | ${escHtml(projectName)}` : `Private Stage | ${escHtml(projectName)}`;

  const doc = `<!doctype html><html lang="en-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${pageTitle}</title><style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;background:#0F172A;color:#0F172A;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
.card{width:100%;max-width:420px;background:#fff;border:3px solid ${accent};border-radius:16px;padding:26px;box-shadow:0 8px 0 ${accent}}
.badge{display:inline-block;background:${accent};color:#0F172A;border:2px solid #0F172A;border-radius:8px;padding:4px 10px;font-size:12px;font-weight:900;letter-spacing:.05em}
h1{margin:14px 0 6px;font-size:24px;line-height:1.15;font-weight:900}
.sub{margin:0 0 18px;font-size:14px;color:#334155}
.err{margin:0 0 14px;padding:10px 12px;border-radius:8px;background:#FFF1F2;color:#991B1B;border:2px solid #991B1B;font-size:14px;font-weight:700}
label{display:block;font-size:13px;font-weight:800;margin-bottom:6px}
input[type=password]{width:100%;min-height:48px;padding:11px 13px;border:2px solid #0F172A;border-radius:10px;font:16px/1.2 inherit;margin-bottom:14px}
input[type=password]:focus{outline:3px solid ${accent};outline-offset:1px}
.btn{display:block;width:100%;min-height:50px;padding:13px 16px;border-radius:10px;border:3px solid #0F172A;background:${accent};color:${btnTextColor};font:900 16px/1.1 inherit;letter-spacing:.02em;text-transform:uppercase;box-shadow:0 4px 0 #0F172A;cursor:pointer}
.foot{margin:14px 0 0;font-size:12px;color:#475569;text-align:center}
</style></head><body><main class="card">
<div class="badge">${badgeText}</div>
<h1>${heading}</h1>
<p class="sub">${sub}</p>
${errHtml}
<form method="POST" action="${authAction}">
  <input type="hidden" name="next" value="${escHtml(nextPath)}">
  <input type="hidden" name="username" value="${isDev ? "dev" : "stage"}" autocomplete="username">
  <label for="gate-pw">${isDev ? "Dev password" : "Stage password"}</label>
  <input id="gate-pw" name="password" type="password" autocomplete="current-password" required autofocus placeholder="Enter password">
  <button type="submit" class="btn">${btnLabel}</button>
</form>
<p class="foot">Unlocks this browser for 30 days &middot; Isolated from live ${escHtml(prodHostDisplay)}</p>
</main></body></html>`;
  return new Response(doc, {
    status: statusCode,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
      "Referrer-Policy": "same-origin",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    },
  });
}

function withNoIndex(res) {
  const headers = new Headers(res.headers);
  headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

async function maybeAttachEnvBar(res, url, env, mode = "stage") {
  const ct = String(res.headers.get("Content-Type") || "").toLowerCase();
  if (!ct.includes("text/html")) return res;
  if (res.status < 200 || res.status >= 300) return res;
  const html = await res.text();
  if (html.includes('id="ai-release-kit-staging-bar"') || html.includes('id="ai-release-kit-dev-bar"')) {
    return new Response(html, { status: res.status, statusText: res.statusText, headers: res.headers });
  }
  const projectName = escHtml(String(env.PROJECT_NAME || (mode === "dev" ? "Dev" : "Stage")).trim());
  const bar =
    mode === "dev"
      ? `<div id="ai-release-kit-dev-bar" style="position:sticky;top:0;z-index:2147483640;background:#0F172A;color:#F8FAFC;border-bottom:3px solid #38BDF8;padding:7px 14px;font:700 12px/1.3 -apple-system,BlinkMacSystemFont,sans-serif;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px">` +
        `<span><strong style="background:#38BDF8;color:#0F172A;padding:2px 6px;border-radius:4px;margin-right:6px">DEV</strong>${projectName} (${escHtml(url.pathname)}) &middot; Isolated DB &middot; No Push Live button</span>` +
        `<form method="POST" action="${DEV_LOCK_PATH}" style="margin:0"><button type="submit" style="background:#1E293B;color:#fff;border:1px solid #64748B;border-radius:6px;padding:4px 9px;font:700 11px/1 inherit;cursor:pointer">Lock</button></form>` +
        `</div>`
      : `<div id="ai-release-kit-staging-bar" style="position:sticky;top:0;z-index:2147483640;background:#0F172A;color:#F8FAFC;border-bottom:3px solid #FACC15;padding:7px 14px;font:700 12px/1.3 -apple-system,BlinkMacSystemFont,sans-serif;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px">` +
        `<span><strong style="background:#FACC15;color:#0F172A;padding:2px 6px;border-radius:4px;margin-right:6px">STAGE</strong>${projectName} (${escHtml(url.pathname)})</span>` +
        `<span style="display:flex;gap:8px;align-items:center"><a href="/release/" style="background:#FACC15;color:#0F172A;text-decoration:none;padding:4px 10px;border-radius:6px;font-weight:900">Release Hub &rarr;</a><form method="POST" action="${LOCK_PATH}" style="margin:0"><button type="submit" style="background:#1E293B;color:#fff;border:1px solid #64748B;border-radius:6px;padding:4px 9px;font:700 11px/1 inherit;cursor:pointer">Lock</button></form></span>` +
        `</div>`;

  const patched = /<body\b[^>]*>/i.test(html)
    ? html.replace(/<body\b[^>]*>/i, (m) => `${m}\n${bar}`)
    : `${bar}\n${html}`;
  const headers = new Headers(res.headers);
  headers.delete("Content-Length");
  headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  return new Response(patched, { status: res.status, statusText: res.statusText, headers });
}

function safeLinkHref(raw) {
  const s = String(raw || "").trim();
  if (/^\/(?!\/|\\)[^\r\n]{0,300}$/.test(s)) return s;
  if (/^https:\/\/[^\s\r\n]{1,300}$/i.test(s)) return s;
  return "";
}

function clientIp(request) {
  const cf = request.headers.get("CF-Connecting-IP");
  if (cf) return cf.trim().slice(0, 64);
  const xff = request.headers.get("X-Forwarded-For");
  if (xff) return xff.split(",")[0].trim().slice(0, 64);
  return "unknown";
}

async function isRateLimited(key, store) {
  if (store && typeof store.isLocked === "function") {
    return !!(await store.isLocked(key).catch(() => false));
  }
  const rec = MEM_RATE_LIMITS.get(key);
  if (!rec) return false;
  if (Date.now() > rec.resetAt) {
    MEM_RATE_LIMITS.delete(key);
    return false;
  }
  return rec.count >= MAX_LOGIN_ATTEMPTS;
}

async function recordRateLimitFailure(key, store) {
  if (store && typeof store.recordFailure === "function") {
    return !!(await store.recordFailure(key, MAX_LOGIN_ATTEMPTS, LOCKOUT_MS).catch(() => false));
  }
  const now = Date.now();
  const prev = MEM_RATE_LIMITS.get(key);
  const next = !prev || now > prev.resetAt
    ? { count: 1, resetAt: now + LOCKOUT_MS }
    : { count: prev.count + 1, resetAt: prev.resetAt };
  MEM_RATE_LIMITS.set(key, next);
  return next.count >= MAX_LOGIN_ATTEMPTS;
}

async function resetRateLimit(key, store) {
  if (store && typeof store.reset === "function") {
    await store.reset(key).catch(() => {});
    return;
  }
  MEM_RATE_LIMITS.delete(key);
}

function safeNext(raw) {
  const s = String(raw || "/").trim();
  if (
    /^\/(?!\/|\\)[^\r\n]{0,300}$/.test(s) &&
    !s.startsWith(AUTH_PATH) &&
    !s.startsWith(LOCK_PATH) &&
    !s.startsWith(DEV_AUTH_PATH) &&
    !s.startsWith(DEV_LOCK_PATH)
  ) {
    return s;
  }
  return "/";
}

function isAllowedFormPost(request, url) {
  const site = request.headers.get("Sec-Fetch-Site");
  if (site === "cross-site") return false;
  const origin = request.headers.get("Origin");
  if (origin && origin !== "null") {
    try {
      if (new URL(origin).origin !== url.origin) return false;
    } catch {
      return false;
    }
  }
  const ref = request.headers.get("Referer");
  if (ref) {
    try {
      if (new URL(ref).origin !== url.origin) return false;
    } catch {
      return false;
    }
  }
  return true;
}

async function expectedFormToken(secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("ai-release-kit-staging-form-v1"));
  return toHex(new Uint8Array(sig)).slice(0, 24);
}

async function passwordMatches(input, secret) {
  if (!input || !secret) return false;
  const [a, b] = await Promise.all([sha256Hex(input), sha256Hex(secret)]);
  return safeEqual(a, b);
}

async function expectedGateToken(secret, purpose = "ai-release-kit-staging-gate-v1") {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(purpose));
  return toHex(new Uint8Array(sig));
}

async function basicAuthMatches(header, secret) {
  if (!header || !/^Basic\s+/i.test(header)) return false;
  try {
    const decoded = atob(header.replace(/^Basic\s+/i, "").trim());
    const idx = decoded.indexOf(":");
    const pw = idx >= 0 ? decoded.slice(idx + 1) : decoded;
    return await passwordMatches(pw, secret);
  } catch {
    return false;
  }
}

function setGateCookie(cookieName, token) {
  return `${cookieName}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${COOKIE_SECONDS}`;
}

function clearGateCookie(cookieName) {
  return `${cookieName}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

function redirect(location, cookies = []) {
  const headers = new Headers({
    Location: location,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "Referrer-Policy": "no-referrer",
  });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers });
}

function textResp(status, body) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
      "Referrer-Policy": "same-origin",
    },
  });
}

function parseCookies(request) {
  const out = Object.create(null);
  for (const part of (request.headers.get("Cookie") || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function escHtml(s) {
  return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function sha256Hex(text) {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}

function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
