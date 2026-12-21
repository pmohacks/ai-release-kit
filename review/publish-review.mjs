#!/usr/bin/env node
// Zero-dependency CLI to push a disposable Step 0 visual mockup to review.yourdomain.com.
// Supports --dry-run for local verification without network or secrets.

import fs from "node:fs";
import path from "node:path";

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,60}$/;

function parseArgs(argv) {
  const out = { ttl: "14", dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") out.dryRun = true;
    else if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--slug" && argv[i + 1]) out.slug = argv[++i];
    else if (a === "--file" && argv[i + 1]) out.file = argv[++i];
    else if (a === "--title" && argv[i + 1]) out.title = argv[++i];
    else if (a === "--summary" && argv[i + 1]) out.summary = argv[++i];
    else if (a === "--ttl" && argv[i + 1]) out.ttl = argv[++i];
    else if (a === "--base-url" && argv[i + 1]) out.baseUrl = argv[++i];
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.slug || !args.file) {
    console.log(
      "Usage: node review/publish-review.mjs --slug <kebab-slug> --file <mockup.html> [--title \"...\"] [--summary \"...\"] [--ttl 14] [--dry-run]",
    );
    process.exit(args.help ? 0 : 1);
  }

  const slug = String(args.slug).trim().toLowerCase();
  if (!SLUG_RE.test(slug)) {
    console.error(`Invalid slug '${slug}'. Use 2..61 lowercase letters, numbers, or hyphens.`);
    process.exit(1);
  }

  const htmlPath = path.resolve(process.cwd(), args.file);
  if (!fs.existsSync(htmlPath)) {
    console.error(`File not found: ${htmlPath}`);
    process.exit(1);
  }

  const html = fs.readFileSync(htmlPath, "utf8");
  const payload = {
    slug,
    title: String(args.title || slug).trim(),
    summary: String(args.summary || "Disposable Step 0 visual sketch.").trim(),
    ttlDays: Math.max(1, Math.min(90, Math.round(Number(args.ttl) || 14))),
    html,
  };

  const baseUrl = String(args.baseUrl || process.env.REVIEW_BASE_URL || "https://review.example.com").replace(/\/+$/, "");

  if (args.dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          endpoint: `${baseUrl}/api/publish`,
          slug: payload.slug,
          title: payload.title,
          ttlDays: payload.ttlDays,
          htmlBytes: Buffer.byteLength(html, "utf8"),
        },
        null,
        2,
      ),
    );
    return;
  }

  const token = String(process.env.REVIEW_PUBLISH_TOKEN || "").trim();
  if (!token) {
    console.error("Missing REVIEW_PUBLISH_TOKEN environment variable.");
    process.exit(1);
  }

  const res = await fetch(`${baseUrl}/api/publish`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  if (!res.ok) {
    console.error(`Publish failed (${res.status}): ${text}`);
    process.exit(1);
  }
  console.log(text);
}

main();
