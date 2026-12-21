// Optional Cloudflare Worker syncing GitHub Issues & Pull Requests to D1
// via signed webhook (instant) + 15-minute backup cron.

const STAGE_LABELS = [
  ["stage:done", "Done"],
  ["stage:staging", "Staging"],
  ["stage:your-eyes", "Your Eyes"],
  ["uat", "Your Eyes"],
  ["stage:ai-review", "AI Review"],
  ["peer-review", "AI Review"],
  ["stage:building", "Building"],
  ["in-progress", "Building"],
  ["stage:intake", "Intake"],
  ["intake", "Intake"],
  ["backlog", "Intake"],
];

export function resolveStage(item) {
  if (item.state === "closed" || item.merged_at) return "Done";
  const labels = new Set((item.labels || []).map((l) => String(l.name || l).toLowerCase()));
  for (const [label, stage] of STAGE_LABELS) {
    if (labels.has(label)) return stage;
  }
  if (item.pull_request && !item.draft) return "AI Review";
  return "Intake";
}

export function resolveWhoseTurn(stage, labels, lastAuthorType) {
  if (stage === "Your Eyes" || stage === "Staging") return "Owner";
  if (stage === "Done") return "Complete";
  if (stage === "AI Review") {
    if (lastAuthorType === "Reviewer") return "Builder AI";
    return "Reviewer AI";
  }
  const set = new Set((labels || []).map((l) => String(l.name || l).toLowerCase()));
  if (set.has("builder:claude")) return "Claude";
  if (set.has("builder:gemini")) return "Gemini";
  if (set.has("builder:other")) return "AI";
  return stage === "Building" ? "Builder AI" : "Owner";
}

export function resolveAlignment(labels) {
  const set = new Set((labels || []).map((l) => String(l.name || l).toLowerCase()));
  if (set.has("drift-experiment")) return "Sandbox / Drift";
  return "Aligned";
}

export default {
  async fetch(request, env = {}) {
    const url = new URL(request.url);
    const origin = String(env.ALLOWED_ORIGIN || "").trim();

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (request.method === "POST" && url.pathname === "/github") {
      const rawBody = await request.text();
      const sig = request.headers.get("X-Hub-Signature-256") || "";
      const secret = String(env.GH_WEBHOOK_SECRET || "").trim();
      if (!secret || !(await verifyGitHubSignature(secret, rawBody, sig))) {
        return json({ error: "invalid_signature" }, 401, origin);
      }
      const res = await syncFromGitHub(env);
      return json({ ok: true, ...res }, 200, origin);
    }

    if (request.method === "GET" && url.pathname === "/api/board") {
      const readToken = String(env.BOARD_READ_TOKEN || "").trim();
      const isPublic = String(env.BOARD_PUBLIC || "").trim().toLowerCase() === "true";
      if (!readToken && !isPublic) {
        return json(
          { error: "board_auth_not_configured", hint: "Set BOARD_READ_TOKEN (recommended for private repos) or BOARD_PUBLIC=true." },
          503,
          origin,
        );
      }
      if (readToken && !(await bearerMatches(request.headers.get("Authorization"), readToken))) {
        return json({ error: "unauthorized" }, 401, origin);
      }
      const tickets = await readBoardTickets(env);
      const lastSync = await readMeta(env, "last_sync_at");
      return json({ tickets, lastSyncAt: lastSync || "" }, 200, origin);
    }

    return json({ error: "not_found" }, 404, origin);
  },

  async scheduled(_event, env) {
    await syncFromGitHub(env);
  },
};

export async function syncFromGitHub(env, fetchImpl = fetch) {
  const token = String(env.GH_TOKEN || "").trim();
  const repo = String(env.GITHUB_REPO || "").trim();
  if (!token || !repo || !env.DB) return { skipped: "missing_config" };

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "ai-release-kit-board-sync",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const issuesRes = await fetchImpl(`https://api.github.com/repos/${repo}/issues?state=all&per_page=60&sort=updated`, { headers });
  if (!issuesRes.ok) return { error: `gh_${issuesRes.status}` };
  const issues = await issuesRes.json();

  const ownerLogin = String(env.REPO_OWNER || (repo.includes("/") ? repo.split("/")[0] : "")).trim();
  let written = 0;
  for (const item of issues) {
    const labels = (item.labels || []).map((l) => String(l.name || l));
    const stage = resolveStage(item);
    const alignment = resolveAlignment(labels);
    const priority = labels.find((l) => /^P[123]$/i.test(l)) || "P2";
    const builder = labels.find((l) => l.startsWith("builder:")) || "team";
    let comments = [];
    let rawRecentComments = [];
    if (item.comments > 0 && item.comments_url) {
      const cRes = await fetchImpl(`${item.comments_url}?per_page=20`, { headers });
      if (cRes.ok) {
        const rawComments = await cRes.json();
        rawRecentComments = Array.isArray(rawComments) ? rawComments.slice(-15) : [];
        comments = rawRecentComments.map((c) => ({
          id: c.id,
          author: detectCommentAuthor(c, ownerLogin),
          body: String(c.body || "").slice(0, 800),
          createdAt: c.created_at,
        }));
      }
    }
    const lastRawComment = rawRecentComments.length ? rawRecentComments[rawRecentComments.length - 1] : null;
    const lastAuthorType =
      lastRawComment &&
      isTrustedCommentAuthor(lastRawComment, ownerLogin) &&
      /Approved|Changes requested/i.test(String(lastRawComment.body || ""))
        ? "Reviewer"
        : "";
    const whoseTurn = resolveWhoseTurn(stage, labels, lastAuthorType);

    await env.DB.prepare(
      `INSERT INTO board_tickets (id, number, kind, title, stage, whose_turn, alignment, priority, builder, labels_json, comments_json, html_url, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title=excluded.title, stage=excluded.stage, whose_turn=excluded.whose_turn,
         alignment=excluded.alignment, priority=excluded.priority, builder=excluded.builder,
         labels_json=excluded.labels_json, comments_json=excluded.comments_json,
         html_url=excluded.html_url, updated_at=excluded.updated_at`,
    )
      .bind(
        `gh-${item.number}`,
        item.number,
        item.pull_request ? "PR" : "Issue",
        item.title,
        stage,
        whoseTurn,
        alignment,
        priority,
        builder,
        JSON.stringify(labels),
        JSON.stringify(comments),
        item.html_url,
        item.updated_at,
      )
      .run();
    written++;
  }

  await env.DB.prepare(
    "INSERT INTO board_meta (k, v) VALUES ('last_sync_at', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v",
  )
    .bind(new Date().toISOString())
    .run();

  return { tickets: issues.length, written };
}

export function isVerifiedOwnerComment(comment, configuredOwner = "") {
  if (!comment || typeof comment !== "object") return false;
  const assoc = String(comment.author_association || "").trim().toUpperCase();
  if (assoc === "OWNER") return true;
  const login = String((comment.user && comment.user.login) || "").trim().toLowerCase();
  const expectedOwner = String(configuredOwner || "").trim().toLowerCase();
  return !!(expectedOwner && login && login === expectedOwner);
}

export function isTrustedCommentAuthor(comment, configuredOwner = "") {
  if (!comment || typeof comment !== "object") return false;
  if (isVerifiedOwnerComment(comment, configuredOwner)) return true;
  const assoc = String(comment.author_association || "").trim().toUpperCase();
  return assoc === "MEMBER" || assoc === "COLLABORATOR";
}

export function detectCommentAuthor(comment, configuredOwner = "") {
  const c = comment && typeof comment === "object" ? comment : {};
  const body = String(c.body || "");
  const login = String((c.user && c.user.login) || "").trim();
  const isOwner = isVerifiedOwnerComment(c, configuredOwner);
  const isTrusted = isTrustedCommentAuthor(c, configuredOwner);

  // Never trust comment text prefixes like "[Owner]" as authentication.
  // Only honor AI attribution markers on comments from verified repo owners or collaborators.
  if (isTrusted) {
    if (/Generated by \[Claude/i.test(body) || /from=claude/i.test(body)) return "Claude";
    if (/from=gemini|\[Gemini/i.test(body)) return "Gemini";
  }
  if (isOwner) return "Owner";
  return login || "Contributor";
}

async function readBoardTickets(env) {
  if (!env.DB) return [];
  const { results } = await env.DB.prepare("SELECT * FROM board_tickets ORDER BY updated_at DESC LIMIT 120").all();
  return (results || []).map((r) => ({
    ...r,
    labels: safeJson(r.labels_json, []),
    comments: safeJson(r.comments_json, []),
  }));
}

async function readMeta(env, k) {
  if (!env.DB) return "";
  const row = await env.DB.prepare("SELECT v FROM board_meta WHERE k = ?").bind(k).first();
  return row ? row.v : "";
}

function safeJson(raw, fallback) {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

async function verifyGitHubSignature(secret, rawBody, header) {
  if (!header || !header.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  const expected =
    "sha256=" +
    Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
  if (expected.length !== header.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ header.charCodeAt(i);
  return diff === 0;
}

async function bearerMatches(header, expected) {
  if (!header || !/^Bearer\s+/i.test(header) || !expected) return false;
  const token = header.replace(/^Bearer\s+/i, "").trim();
  const [a, b] = await Promise.all([sha256Hex(token), sha256Hex(expected)]);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function sha256Hex(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text))));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function corsHeaders(origin) {
  if (!origin) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };
}

function json(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
      ...corsHeaders(origin),
    },
  });
}
