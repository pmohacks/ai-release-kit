// Cloudflare Pages Functions middleware adapter.
// When copying into a standalone app repo, copy adapters/shared/release-core.mjs to
// functions/_lib/release-core.mjs and update the import path below if needed.

import { handleStagingRequest } from "../../shared/release-core.mjs";

async function ensureReleaseHistoryTable(db) {
  if (!db) return;
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS release_history (id TEXT PRIMARY KEY, action TEXT NOT NULL, prev_main_sha TEXT, new_main_sha TEXT, summary TEXT, created_at INTEGER NOT NULL)",
    )
    .run()
    .catch(() => {});
}

async function ensureGateRateLimitTable(db) {
  if (!db) return;
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS gate_rate_limits (k TEXT PRIMARY KEY, fails INTEGER NOT NULL, reset_at INTEGER NOT NULL)",
    )
    .run()
    .catch(() => {});
}

export async function onRequest(context, testOptions = {}) {
  const { request, env = {}, next } = context;

  const rateLimitStore = env.DB
    ? {
        async isLocked(key) {
          await ensureGateRateLimitTable(env.DB);
          const row = await env.DB.prepare("SELECT fails, reset_at FROM gate_rate_limits WHERE k = ?").bind(key).first();
          if (!row) return false;
          if (Date.now() > Number(row.reset_at)) return false;
          return Number(row.fails) >= 5;
        },
        async recordFailure(key, maxFails, windowMs) {
          await ensureGateRateLimitTable(env.DB);
          const now = Date.now();
          const row = await env.DB.prepare("SELECT fails, reset_at FROM gate_rate_limits WHERE k = ?").bind(key).first();
          const expired = !row || now > Number(row.reset_at);
          const fails = expired ? 1 : Number(row.fails) + 1;
          const resetAt = expired ? now + windowMs : Number(row.reset_at);
          await env.DB.prepare(
            "INSERT INTO gate_rate_limits (k, fails, reset_at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET fails=excluded.fails, reset_at=excluded.reset_at",
          )
            .bind(key, fails, resetAt)
            .run();
          return fails >= maxFails;
        },
        async reset(key) {
          await ensureGateRateLimitTable(env.DB);
          await env.DB.prepare("DELETE FROM gate_rate_limits WHERE k = ?").bind(key).run();
        },
      }
    : testOptions.rateLimitStore;

  const historyStore = env.DB
    ? {
        async getLatestEvent(currentMainSha) {
          await ensureReleaseHistoryTable(env.DB);
          const row = await env.DB.prepare(
            "SELECT action, prev_main_sha, new_main_sha FROM release_history WHERE new_main_sha = ? ORDER BY created_at DESC LIMIT 1",
          )
            .bind(currentMainSha)
            .first();
          return row ? { action: row.action, prevMainSha: row.prev_main_sha, newMainSha: row.new_main_sha } : null;
        },
        async getPrevSha(currentMainSha) {
          await ensureReleaseHistoryTable(env.DB);
          const row = await env.DB.prepare(
            "SELECT prev_main_sha FROM release_history WHERE new_main_sha = ? AND prev_main_sha IS NOT NULL AND prev_main_sha != '' ORDER BY created_at DESC LIMIT 1",
          )
            .bind(currentMainSha)
            .first();
          return row ? row.prev_main_sha : "";
        },
        async saveEvent({ action, prevMainSha, newMainSha, summary }) {
          await ensureReleaseHistoryTable(env.DB);
          const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
          await env.DB.prepare(
            "INSERT INTO release_history (id, action, prev_main_sha, new_main_sha, summary, created_at) VALUES (?, ?, ?, ?, ?, ?)",
          )
            .bind(id, action, prevMainSha, newMainSha, summary, Date.now())
            .run();
        },
      }
    : testOptions.historyStore;

  return handleStagingRequest(request, {
    env,
    next,
    platform: "Cloudflare Pages",
    historyStore,
    rateLimitStore,
    fetchImpl: testOptions.fetchImpl,
    loadFallbackData: async () => {
      const mod = await import("./staging-release-data.js");
      return mod && mod.RELEASE_DATA ? mod.RELEASE_DATA : null;
    },
  });
}
