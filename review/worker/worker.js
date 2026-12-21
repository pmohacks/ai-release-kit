// Optional Step 0: Disposable Visual Review Scratchpad Worker (review.yourdomain.com).
// Zero external dependencies. Stores temporary UI mockups in KV (zero Git branches or history clutter)
// and isolates untrusted mockup HTML inside a strict sandboxed iframe without same-origin cookies.

const REVIEW_COOKIE = "__Host-rev_gate";
const COOKIE_SECONDS = 30 * 24 * 60 * 60;
const AUTH_PATH = "/__review-auth";
const LOCK_PATH = "/__review-lock";
const TRASH_PATH = "/__review-trash";
const INDEX_KEY = "rev:__index";
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,60}$/;
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_SECONDS = 15 * 60;
const MEM_RATE_LIMITS = new Map();
const MAX_HTML_BYTES = 2 * 1024 * 1024;

export async function handleReviewRequest(request, env = {}) {
  const url = new URL(request.url);
  const path = url.pathname;
  const kv = env.REVIEW_KV;
  const reviewSecret = String(env.REVIEW_PASSWORD || "").trim();
  const publishToken = String(env.REVIEW_PUBLISH_TOKEN || "").trim();

  if (!kv) {
    return jsonOrText(path, 500, { error: "kv_not_bound" }, "REVIEW_KV binding is missing. Configure wrangler.toml first.");
  }

  // API endpoints (authenticated by Bearer REVIEW_PUBLISH_TOKEN, never browser cookie)
  if (path === "/api/publish") {
    if (request.method !== "POST") return jsonResp(405, { error: "method_not_allowed" });
    if (!publishToken || !(await bearerMatches(request.headers.get("Authorization"), publishToken))) {
      return jsonResp(401, { error: "unauthorized" });
    }
    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResp(400, { error: "invalid_json" });
    }
    const slug = String(body && body.slug || "").trim().toLowerCase();
    const html = String(body && body.html || "");
    const title = String(body && body.title || slug).trim().slice(0, 120);
    const summary = String(body && body.summary || "Disposable Step 0 visual sketch.").trim().slice(0, 280);
    const defaultTtl = clampTtl(env.DEFAULT_TTL_DAYS || 14);
    const ttlDays = clampTtl(body && body.ttlDays !== undefined ? body.ttlDays : defaultTtl);

    if (!SLUG_RE.test(slug)) {
      return jsonResp(400, { error: "invalid_slug", expected: "lowercase letters, numbers, and hyphens (2..61 chars)" });
    }
    if (!html || new TextEncoder().encode(html).length > MAX_HTML_BYTES) {
      return jsonResp(400, { error: "invalid_html", maxBytes: MAX_HTML_BYTES });
    }

    const now = Date.now();
    const expiresAt = now + ttlDays * 86400 * 1000;
    const item = { slug, title, summary, html, createdAt: new Date(now).toISOString(), expiresAt, ttlDays };
    await kv.put(`rev:${slug}`, JSON.stringify(item), { expirationTtl: ttlDays * 86400 });

    const list = await readIndex(kv);
    const updated = [{ slug, title, summary, createdAt: item.createdAt, expiresAt }, ...list.filter((x) => x.slug !== slug)];
    await kv.put(INDEX_KEY, JSON.stringify(updated.slice(0, 100)));

    return jsonResp(201, {
      ok: true,
      slug,
      url: `${url.origin}/r/${slug}`,
      expiresInDays: ttlDays,
    });
  }

  if (path.startsWith("/api/review/")) {
    if (request.method !== "DELETE") return jsonResp(405, { error: "method_not_allowed" });
    if (!publishToken || !(await bearerMatches(request.headers.get("Authorization"), publishToken))) {
      return jsonResp(401, { error: "unauthorized" });
    }
    const slug = decodeURIComponent(path.slice("/api/review/".length)).trim().toLowerCase();
    if (!SLUG_RE.test(slug)) return jsonResp(400, { error: "invalid_slug" });
    await deleteMockup(kv, slug);
    return jsonResp(200, { ok: true, slug, deleted: true });
  }

  if (path.startsWith("/api/")) {
    return jsonResp(401, { error: "review_private" });
  }

  // Require REVIEW_PASSWORD for all interactive web routes (fail closed with 503 if unset)
  if (!reviewSecret) {
    return textResp(503, "Review gate misconfigured: REVIEW_PASSWORD is not set.");
  }

  const reviewPepper = String(env.REVIEW_GATE_KEY || publishToken || "").trim();
  const reviewSignKey = reviewPepper ? `${reviewSecret}|${reviewPepper}` : reviewSecret;
  const ipHash = (await sha256Hex(clientIp(request))).slice(0, 24);

  if (path === LOCK_PATH) {
    if (request.method === "POST") {
      if (!isAllowedFormPost(request, url)) return textResp(403, "Forbidden");
      return redirect("/", [clearGateCookie()]);
    }
    return lockScreen("/", "", env);
  }

  if (path === AUTH_PATH) {
    if (request.method !== "POST") return redirect("/");
    if (!isAllowedFormPost(request, url)) return textResp(403, "Forbidden");
    const params = new URLSearchParams(await request.text());
    const submitted = String(params.get("password") || "").trim();
    const nextPath = safeNext(params.get("next") || "/");
    if (await isReviewRateLimited(kv, ipHash)) {
      return lockScreen(nextPath, "Too many failed attempts. Wait 15 minutes and try again.", env, 429);
    }
    if (await passwordMatches(submitted, reviewSecret)) {
      await resetReviewRateLimit(kv, ipHash);
      const gateToken = await expectedGateToken(reviewSignKey);
      return redirect(nextPath, [setGateCookie(gateToken)]);
    }
    const lockedNow = await recordReviewFailure(kv, ipHash);
    return lockScreen(
      nextPath,
      lockedNow ? "Too many failed attempts. Wait 15 minutes and try again." : "Wrong password. Please try again.",
      env,
      lockedNow ? 429 : 401,
    );
  }

  const expectedGate = await expectedGateToken(reviewSignKey);
  const cookieVal = parseCookies(request)[REVIEW_COOKIE] || "";
  let unlocked = !!(cookieVal && safeEqual(cookieVal, expectedGate));
  const authHeader = request.headers.get("Authorization");
  if (!unlocked && authHeader && /^Basic\s+/i.test(authHeader)) {
    if (await isReviewRateLimited(kv, ipHash)) {
      return textResp(429, "Too many failed attempts. Wait 15 minutes and try again.");
    }
    unlocked = await basicAuthMatches(authHeader, reviewSecret);
    if (unlocked) await resetReviewRateLimit(kv, ipHash);
    else await recordReviewFailure(kv, ipHash);
  }

  if (!unlocked) {
    return lockScreen(safeNext(url.pathname + url.search), "", env);
  }

  if (path === TRASH_PATH) {
    if (request.method !== "POST") return redirect("/");
    if (!isAllowedFormPost(request, url)) return textResp(403, "Forbidden");
    const params = new URLSearchParams(await request.text());
    const gate = String(params.get("_gate") || "");
    if (!gate || !safeEqual(gate, await expectedFormToken(reviewSignKey))) {
      return redirect("/?err=bad_token");
    }
    const slug = String(params.get("slug") || "").trim().toLowerCase();
    if (!SLUG_RE.test(slug)) return redirect("/?err=bad_slug");
    await deleteMockup(kv, slug);
    return redirect("/?msg=trashed");
  }

  if (path === "/" || path === "/index.html") {
    const items = await readIndex(kv);
    const formToken = await expectedFormToken(reviewSignKey);
    return renderGallery(url, env, items, formToken);
  }

  if (path.startsWith("/r/")) {
    const slug = decodeURIComponent(path.slice("/r/".length)).replace(/\/+$/, "").trim().toLowerCase();
    if (!SLUG_RE.test(slug)) return renderNotFound(env, slug);
    const raw = await kv.get(`rev:${slug}`);
    if (!raw) return renderNotFound(env, slug);
    let item;
    try {
      item = JSON.parse(raw);
    } catch {
      return renderNotFound(env, slug);
    }
    const formToken = await expectedFormToken(reviewSignKey);
    return renderMockupViewer(env, item, formToken);
  }

  return renderNotFound(env, path);
}

export default {
  async fetch(request, env) {
    return handleReviewRequest(request, env);
  },
};

function clampTtl(raw) {
  const n = Math.round(Number(raw) || 14);
  return Math.max(1, Math.min(90, n));
}

async function readIndex(kv) {
  const raw = await kv.get(INDEX_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.filter((x) => x && SLUG_RE.test(String(x.slug || "")) && (!x.expiresAt || Number(x.expiresAt) > now));
  } catch {
    return [];
  }
}

async function deleteMockup(kv, slug) {
  await kv.delete(`rev:${slug}`);
  const list = await readIndex(kv);
  const next = list.filter((x) => x.slug !== slug);
  await kv.put(INDEX_KEY, JSON.stringify(next));
}

function renderGallery(url, env, items, formToken) {
  const projectName = String(env.PROJECT_NAME || "Project").trim();
  const msg = url.searchParams.get("msg") || "";
  const err = url.searchParams.get("err") || "";
  const notice =
    msg === "trashed"
      ? `<div class="notice ok" role="status">Mockup trashed cleanly. Zero Dev files or Git history were touched.</div>`
      : err
        ? `<div class="notice err" role="alert">Action could not run cleanly. Reload and try again.</div>`
        : "";

  const cards = items.length
    ? items
        .map(
          (item) => `<article class="card">
  <div class="meta"><span class="pill">THROWAWAY MOCKUP</span><span>${escHtml(item.createdAt ? item.createdAt.slice(0, 10) : "")}</span></div>
  <h2>${escHtml(item.title || item.slug)}</h2>
  <p>${escHtml(item.summary || "")}</p>
  <details class="build-box">
    <summary class="btn primary-outline">Build this (Promote to Dev)</summary>
    <div class="prompt-box">
      <strong>Paste into your AI to move this sketch into Gate 1 Dev:</strong>
      <pre>Check _ops/STRATEGY.md, open a ticket, and build "${escHtml(item.title || item.slug)}" (reviewed at /r/${escHtml(item.slug)}) on a new feat/* Dev branch with tests.</pre>
    </div>
  </details>
  <div class="acts">
    <a class="btn primary" href="/r/${escHtml(item.slug)}">Open Mockup &rarr;</a>
    <form method="POST" action="${TRASH_PATH}" style="margin:0">
      <input type="hidden" name="_gate" value="${escHtml(formToken)}">
      <input type="hidden" name="slug" value="${escHtml(item.slug)}">
      <button type="submit" class="btn danger">Trash it</button>
    </form>
  </div>
</article>`,
        )
        .join("")
    : `<div class="empty"><strong>No throwaway mockups uploaded yet.</strong><p>Use Step 0 ONLY for rough layouts, visual sketches, or early design ideas. Skip Step 0 completely for bug fixes, logic tweaks, or copy edits.</p><pre>node review/publish-review.mjs --slug layout-v1 --file ./sketch.html</pre></div>`;

  const doc = `<!doctype html><html lang="en-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Step 0 Review Scratchpad | ${escHtml(projectName)}</title><style>
*{box-sizing:border-box}body{margin:0;background:#F5F3FF;color:#111214;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
.top{background:#1E1B4B;color:#fff;padding:13px 18px;border-bottom:4px solid #C4B5FD}
.top-in{max-width:1040px;margin:0 auto;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px}
.brand{display:flex;flex-wrap:wrap;align-items:center;gap:10px;font-weight:900;font-size:15px}
.pill{display:inline-block;background:#C4B5FD;color:#1E1B4B;padding:3px 9px;border-radius:99px;font-size:11px;font-weight:900;text-transform:uppercase;letter-spacing:.04em}
.lock-btn{background:#312E81;color:#fff;border:2px solid #A78BFA;border-radius:8px;padding:7px 12px;font:800 12px/1 inherit;cursor:pointer;min-height:40px}
.wrap{max-width:1040px;margin:0 auto;padding:20px 16px 48px;display:grid;gap:18px}
.why{background:#fff;border:3px solid #1E1B4B;border-radius:14px;padding:16px;box-shadow:0 4px 0 #1E1B4B;display:grid;gap:6px}
.why h1{margin:0;font-size:20px;font-weight:900}.why p{margin:0;color:#334155;font-size:14px}
.notice{padding:11px 14px;border-radius:10px;border:2px solid #1E1B4B;font-weight:800;font-size:14px}
.notice.ok{background:#DCFCE7;color:#14532D;border-color:#15803D}.notice.err{background:#FEE2E2;color:#991B1B;border-color:#B91C1C}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:14px}
.card{background:#fff;border:2.5px solid #1E1B4B;border-radius:14px;padding:16px;box-shadow:0 4px 0 #1E1B4B;display:grid;gap:10px}
.meta{display:flex;justify-content:space-between;align-items:center;font-size:12px;color:#475569;font-weight:700}
.card h2{margin:0;font-size:17px;font-weight:900}.card p{margin:0;font-size:14px;color:#334155}
.acts{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:42px;padding:8px 13px;border-radius:9px;border:2px solid #1E1B4B;font:800 13px/1 inherit;text-decoration:none;cursor:pointer;list-style:none}
.btn.primary{background:#C4B5FD;color:#1E1B4B}.btn.primary-outline{background:#F5F3FF;color:#1E1B4B}.btn.danger{background:#FFF1F2;color:#991B1B;border-color:#B91C1C}
.prompt-box{margin-top:8px;background:#111214;color:#F8FAFC;border-radius:10px;padding:10px;font-size:12px;display:grid;gap:6px}
pre{margin:0;white-space:pre-wrap;font:12px/1.45 ui-monospace,Menlo,monospace}
.empty{background:#fff;border:2px dashed #6D28D9;border-radius:14px;padding:20px;display:grid;gap:8px}
.empty pre{background:#111214;color:#F8FAFC;padding:12px;border-radius:8px}
</style></head><body>
<header class="top"><div class="top-in">
  <div class="brand"><span>${escHtml(projectName)} &middot; STEP 0 REVIEW SCRATCHPAD</span><span class="pill">ZERO GIT CLUTTER</span></div>
  <form method="POST" action="${LOCK_PATH}" style="margin:0"><button type="submit" class="lock-btn">Lock Review</button></form>
</div></header>
<main class="wrap">
  ${notice}
  <section class="why">
    <h1>Why keep Review separate from Dev?</h1>
    <p>Throwaway sketches live here so 20 rough visual ideas never pollute real code on Dev. Look at an experiment below and click <strong>Build this</strong> (to open a clean Gate 1 Dev ticket) or <strong>Trash it</strong>. Skip Step 0 completely for bug fixes, logic tweaks, or copy edits.</p>
  </section>
  <section class="grid">${cards}</section>
</main></body></html>`;
  return htmlResp(200, doc);
}

function renderMockupViewer(env, item, formToken) {
  const projectName = String(env.PROJECT_NAME || "Project").trim();
  const slug = String(item.slug || "");
  const title = String(item.title || slug);
  const srcdocAttr = escHtml(String(item.html || ""));

  const doc = `<!doctype html><html lang="en-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escHtml(title)} | Step 0 Review</title><style>
*{box-sizing:border-box}html,body{margin:0;height:100%;background:#1E1B4B;color:#fff;font:14px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;display:flex;flex-direction:column}
.bar{background:#1E1B4B;border-bottom:3px solid #C4B5FD;padding:8px 14px;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;z-index:20}
.left,.right{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.badge{background:#C4B5FD;color:#1E1B4B;padding:3px 8px;border-radius:6px;font-weight:900;font-size:11px;letter-spacing:.04em}
.btn{min-height:38px;padding:6px 11px;border-radius:8px;border:2px solid #C4B5FD;background:#312E81;color:#fff;font:800 12px/1 inherit;text-decoration:none;cursor:pointer;display:inline-flex;align-items:center}
.btn.on{background:#C4B5FD;color:#1E1B4B}.btn.danger{background:#991B1B;border-color:#FCA5A5;color:#fff}.btn.build{background:#15803D;border-color:#86EFAC;color:#fff}
.drawer{background:#111214;border-bottom:2px solid #C4B5FD;padding:10px 14px;display:none;gap:6px}.drawer.open{display:grid}
pre{margin:0;white-space:pre-wrap;background:#1E293B;padding:8px 10px;border-radius:6px;font:12px/1.4 ui-monospace,Menlo,monospace}
.stage{flex:1;padding:12px;display:flex;justify-content:center;background:#0F172A;overflow:auto}
iframe{width:100%;height:100%;min-height:640px;border:3px solid #C4B5FD;border-radius:12px;background:#fff;transition:max-width .2s}
iframe.phone{max-width:390px;border-width:6px;border-radius:24px}
</style></head><body>
<header class="bar">
  <div class="left">
    <a class="btn" href="/">&larr; All Sketches</a>
    <span class="badge">STEP 0 &middot; DISPOSABLE MOCKUP (NOT IN DEV OR STAGE)</span>
    <strong>${escHtml(projectName)}: ${escHtml(title)}</strong>
  </div>
  <div class="right">
    <button type="button" class="btn on" id="v-desk">Desktop</button>
    <button type="button" class="btn" id="v-phone">Phone (390px)</button>
    <button type="button" class="btn build" id="v-build">Build this &rarr; Dev</button>
    <form method="POST" action="${TRASH_PATH}" style="margin:0">
      <input type="hidden" name="_gate" value="${escHtml(formToken)}">
      <input type="hidden" name="slug" value="${escHtml(slug)}">
      <button type="submit" class="btn danger">Trash it</button>
    </form>
  </div>
</header>
<div class="drawer" id="build-drawer">
  <strong>Approved to build real code? Copy this exact Gate 1 Dev prompt for your AI:</strong>
  <pre>Check _ops/STRATEGY.md, open a GitHub Deliverable ticket, and build "${escHtml(title)}" (approved from Step 0 mockup /r/${escHtml(slug)}) on a new feat/${escHtml(slug)} branch targeting dev.yourdomain.com. Run all tests before AI review.</pre>
</div>
<div class="stage">
  <iframe id="rev-frame" sandbox="allow-scripts allow-forms" title="${escHtml(title)}" srcdoc="${srcdocAttr}"></iframe>
</div>
<script>
(function(){
  var f=document.getElementById("rev-frame"),d=document.getElementById("v-desk"),p=document.getElementById("v-phone"),b=document.getElementById("build-drawer");
  d.onclick=function(){d.classList.add("on");p.classList.remove("on");f.classList.remove("phone");};
  p.onclick=function(){p.classList.add("on");d.classList.remove("on");f.classList.add("phone");};
  document.getElementById("v-build").onclick=function(){b.classList.toggle("open");};
})();
</script>
</body></html>`;
  return htmlResp(200, doc, "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
}

function renderNotFound(env, slug) {
  const projectName = String(env.PROJECT_NAME || "Project").trim();
  const doc = `<!doctype html><html lang="en-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mockup Gone | ${escHtml(projectName)}</title><style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#1E1B4B;color:#fff;font:16px/1.5 -apple-system,BlinkMacSystemFont,sans-serif;padding:20px}
.box{max-width:440px;background:#fff;color:#111214;border:3px solid #C4B5FD;border-radius:14px;padding:24px;box-shadow:0 6px 0 #C4B5FD}
a{display:inline-block;margin-top:12px;padding:9px 14px;border-radius:8px;background:#1E1B4B;color:#fff;text-decoration:none;font-weight:800}
</style></head><body><main class="box"><h1>Mockup trashed or expired</h1><p>No active Step 0 sketch exists at <code>${escHtml(slug)}</code>. Disposable mockups expire automatically and never clutter Dev.</p><a href="/">&larr; Back to Review Scratchpad</a></main></body></html>`;
  return htmlResp(404, doc);
}

function lockScreen(nextPath, errMsg, env = {}, statusCode = 401) {
  const projectName = String(env.PROJECT_NAME || "PROJECT").trim().toUpperCase();
  const errHtml = errMsg ? `<p class="err" role="alert">${escHtml(errMsg)}</p>` : "";
  const doc = `<!doctype html><html lang="en-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Step 0 Review | ${escHtml(projectName)}</title><style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;background:#1E1B4B;color:#111214;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
.card{width:100%;max-width:420px;background:#fff;border:3px solid #C4B5FD;border-radius:16px;padding:26px;box-shadow:0 8px 0 #C4B5FD}
.badge{display:inline-block;background:#C4B5FD;color:#1E1B4B;border:2px solid #1E1B4B;border-radius:8px;padding:4px 10px;font-size:12px;font-weight:900;letter-spacing:.05em}
h1{margin:14px 0 6px;font-size:23px;line-height:1.15;font-weight:900}
.sub{margin:0 0 18px;font-size:14px;color:#334155}
.err{margin:0 0 14px;padding:10px 12px;border-radius:8px;background:#FFF1F2;color:#991B1B;border:2px solid #991B1B;font-size:14px;font-weight:700}
label{display:block;font-size:13px;font-weight:800;margin-bottom:6px}
input[type=password]{width:100%;min-height:48px;padding:11px 13px;border:2px solid #1E1B4B;border-radius:10px;font:16px/1.2 inherit;margin-bottom:14px}
.btn{display:block;width:100%;min-height:50px;padding:13px 16px;border-radius:10px;border:3px solid #1E1B4B;background:#C4B5FD;color:#1E1B4B;font:900 16px/1.1 inherit;text-transform:uppercase;box-shadow:0 4px 0 #1E1B4B;cursor:pointer}
.foot{margin:14px 0 0;font-size:12px;color:#475569;text-align:center}
</style></head><body><main class="card">
<div class="badge">${escHtml(projectName)} &middot; STEP 0 REVIEW</div>
<h1>Review scratchpad is private</h1>
<p class="sub">Enter the review password to inspect throwaway mockups safely outside Dev and Stage.</p>
${errHtml}
<form method="POST" action="${AUTH_PATH}">
  <input type="hidden" name="next" value="${escHtml(nextPath)}">
  <input type="hidden" name="username" value="review" autocomplete="username">
  <label for="rev-pw">Review password</label>
  <input id="rev-pw" name="password" type="password" autocomplete="current-password" required autofocus placeholder="Enter review password">
  <button type="submit" class="btn">Unlock Review</button>
</form>
<p class="foot">Disposable experiments only &middot; Zero Git or live impact</p>
</main></body></html>`;
  return htmlResp(statusCode, doc);
}

function jsonResp(status, data) {
  return new Response(JSON.stringify(data), {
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

function htmlResp(status, html, csp = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'") {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
      "Referrer-Policy": "same-origin",
      "Content-Security-Policy": csp,
    },
  });
}

function jsonOrText(path, status, obj, txt) {
  return path.startsWith("/api/") ? jsonResp(status, obj) : textResp(status, txt);
}

function textResp(status, body) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
    },
  });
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

function safeNext(raw) {
  const s = String(raw || "/").trim();
  if (/^\/(?!\/|\\)[^\r\n]{0,300}$/.test(s) && !s.startsWith(AUTH_PATH) && !s.startsWith(LOCK_PATH) && !s.startsWith(TRASH_PATH)) {
    return s;
  }
  return "/";
}

function clientIp(request) {
  const cf = request.headers.get("CF-Connecting-IP");
  if (cf) return cf.trim().slice(0, 64);
  const xff = request.headers.get("X-Forwarded-For");
  if (xff) return xff.split(",")[0].trim().slice(0, 64);
  return "unknown";
}

async function isReviewRateLimited(kv, ipHash) {
  const key = `rl:${ipHash}`;
  const raw = await kv.get(key).catch(() => null);
  if (raw) {
    return Number(raw) >= MAX_LOGIN_ATTEMPTS;
  }
  const mem = MEM_RATE_LIMITS.get(key);
  if (!mem) return false;
  if (Date.now() > mem.resetAt) {
    MEM_RATE_LIMITS.delete(key);
    return false;
  }
  return mem.count >= MAX_LOGIN_ATTEMPTS;
}

async function recordReviewFailure(kv, ipHash) {
  const key = `rl:${ipHash}`;
  const raw = await kv.get(key).catch(() => null);
  const prevCount = raw ? Number(raw) || 0 : 0;
  const nextCount = prevCount + 1;
  await kv.put(key, String(nextCount), { expirationTtl: LOCKOUT_SECONDS }).catch(() => {});
  MEM_RATE_LIMITS.set(key, { count: nextCount, resetAt: Date.now() + LOCKOUT_SECONDS * 1000 });
  return nextCount >= MAX_LOGIN_ATTEMPTS;
}

async function resetReviewRateLimit(kv, ipHash) {
  const key = `rl:${ipHash}`;
  await kv.delete(key).catch(() => {});
  MEM_RATE_LIMITS.delete(key);
}

function isAllowedFormPost(request, url) {
  if (request.headers.get("Sec-Fetch-Site") === "cross-site") return false;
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

async function bearerMatches(header, expected) {
  if (!header || !/^Bearer\s+/i.test(header)) return false;
  const token = header.replace(/^Bearer\s+/i, "").trim();
  return passwordMatches(token, expected);
}

async function expectedFormToken(secret) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("ai-release-kit-review-form-v1"));
  return toHex(new Uint8Array(sig)).slice(0, 24);
}

async function expectedGateToken(secret) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("ai-release-kit-review-gate-v1"));
  return toHex(new Uint8Array(sig));
}

async function passwordMatches(input, secret) {
  if (!input || !secret) return false;
  const [a, b] = await Promise.all([sha256Hex(input), sha256Hex(secret)]);
  return safeEqual(a, b);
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

function setGateCookie(token) {
  return `${REVIEW_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${COOKIE_SECONDS}`;
}

function clearGateCookie() {
  return `${REVIEW_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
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
