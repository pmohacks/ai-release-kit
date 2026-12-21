#!/usr/bin/env node
// Conflict-free AI handoff notes helper (one file per push in _ops/notes/).
// Usage:
//   node scripts/ai-notes.mjs add --ai claude --area "hero" --summary "..." --next "..."
//   node scripts/ai-notes.mjs recent [--limit 6]
//   node scripts/ai-notes.mjs check [--base origin/main] [--head HEAD] [--branch feat/foo]

import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FALLBACK_ROOT = path.resolve(__dirname, "..");

function resolveRepoRoot() {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd: process.cwd(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return FALLBACK_ROOT;
  }
}

const ROOT = resolveRepoRoot();
const REL_NOTES_DIR = "_ops/notes";
const NOTES_DIR = path.join(ROOT, REL_NOTES_DIR);
const ALLOWED_AGENTS = new Set(["claude", "gemini", "codex", "chatgpt", "cursor", "windsurf", "human", "other"]);
const BOT_BRANCH_RE = /^(dependabot|renovate|github-actions)\//i;

function git(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true";
      out[k] = v;
    } else {
      out._.push(a);
    }
  }
  return out;
}

function slugify(s) {
  return String(s || "update")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 42) || "update";
}

function formatAgentLabel(id) {
  const labels = {
    claude: "Claude",
    gemini: "Gemini",
    codex: "Codex",
    chatgpt: "ChatGPT",
    cursor: "Cursor",
    windsurf: "Windsurf",
    human: "Owner",
    other: "AI",
  };
  return labels[id] || "AI";
}

export function parseNoteContent(file, raw, fallbackBranch = "") {
  const titleMatch = raw.match(/^#\s+(.+)$/m);
  const field = (label) => {
    const m = raw.match(new RegExp(`^-\\s*\\*\\*${label}:\\*\\*\\s*(.+)$`, "mi"));
    return m ? m[1].trim() : "";
  };
  let aiFromName = "AI";
  for (const agent of ALLOWED_AGENTS) {
    if (file.includes(`-${agent}-`)) {
      aiFromName = formatAgentLabel(agent);
      break;
    }
  }
  return {
    file,
    area: titleMatch ? titleMatch[1].trim() : file.replace(/\.md$/, ""),
    ai: field("AI") || field("Agent") || aiFromName,
    time: field("Time \\(UTC\\)") || field("Timestamp") || file.slice(0, 16),
    branch: (field("Branch") || fallbackBranch).replace(/`/g, ""),
    summary: field("What changed") || raw.split("\n").find((l) => l.trim() && !l.startsWith("#") && !l.startsWith("- **")) || "",
    next: field("Watch-outs / Next") || field("Next") || "",
  };
}

export function listParsedNotes(notesDir = NOTES_DIR, limit = 10) {
  if (!fs.existsSync(notesDir)) return [];
  return fs
    .readdirSync(notesDir)
    .filter((f) => f.endsWith(".md") && f.toLowerCase() !== "readme.md")
    .sort()
    .reverse()
    .slice(0, limit)
    .map((file) => parseNoteContent(file, fs.readFileSync(path.join(notesDir, file), "utf8")));
}

function listOpenBranchNotes(limit = 8) {
  const mainFiles = new Set(
    fs.existsSync(NOTES_DIR) ? fs.readdirSync(NOTES_DIR).filter((f) => f.endsWith(".md")) : [],
  );
  const seenFiles = new Set(mainFiles);
  const found = [];
  let refs = [];
  try {
    const rawRefs = git(["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/remotes/origin"]);
    refs = rawRefs ? rawRefs.split("\n").map((s) => s.trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
  const prodBranch = process.env.PROD_BRANCH || "main";
  for (const ref of refs.slice(0, 25)) {
    const shortBranch = ref.replace(/^origin\//, "");
    if (!shortBranch || shortBranch === prodBranch || shortBranch === "staging" || shortBranch === "HEAD") continue;
    try {
      const diffOut = git(["diff", "--name-only", `origin/${prodBranch}...${ref}`, "--", `${REL_NOTES_DIR}/`]);
      if (!diffOut) continue;
      for (const relPath of diffOut.split("\n").map((s) => s.trim()).filter(Boolean)) {
        const baseName = path.basename(relPath);
        if (!baseName.endsWith(".md") || baseName.toLowerCase() === "readme.md" || seenFiles.has(baseName)) continue;
        seenFiles.add(baseName);
        const raw = git(["show", `${ref}:${relPath}`]);
        found.push({ ...parseNoteContent(baseName, raw, shortBranch), openBranch: shortBranch });
      }
    } catch {
      // Ignore stale remote refs
    }
  }
  return found.sort((a, b) => b.file.localeCompare(a.file)).slice(0, limit);
}

function cmdAdd(args) {
  const ai = String(args.ai || "").toLowerCase().trim();
  if (!ALLOWED_AGENTS.has(ai)) {
    console.error(`Error: --ai is required and must be one of: ${Array.from(ALLOWED_AGENTS).join(", ")}.`);
    process.exit(1);
  }
  const summary = String(args.summary || "").trim();
  if (!summary) {
    console.error('Error: --summary "<plain-English summary of what changed>" is required.');
    process.exit(1);
  }
  const area = String(args.area || "Update").trim();
  const next = String(args.next || "Ready for peer review.").trim();
  let branch = String(args.branch || "").trim();
  if (!branch) {
    try { branch = git(["rev-parse", "--abbrev-ref", "HEAD"]); } catch { branch = "working-branch"; }
  }

  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}`;
  const timeUtc = `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())} ${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())} UTC`;
  const slug = slugify(args.slug || area || branch);
  const filename = `${stamp}-${ai}-${slug}.md`;

  fs.mkdirSync(NOTES_DIR, { recursive: true });
  const fullPath = path.join(NOTES_DIR, filename);
  fs.writeFileSync(
    fullPath,
    [
      `# ${area}`,
      `- **AI:** ${formatAgentLabel(ai)}`,
      `- **Time (UTC):** ${timeUtc}`,
      `- **Branch:** \`${branch}\``,
      `- **What changed:** ${summary}`,
      `- **Watch-outs / Next:** ${next}`,
      "",
    ].join("\n"),
    "utf8",
  );
  console.log(`Created AI handoff note: ${path.relative(ROOT, fullPath)}`);
}

function cmdRecent(args) {
  const limit = Number(args.limit || 6);
  const notes = listParsedNotes(NOTES_DIR, limit);
  if (!notes.length) {
    console.log(`No AI session notes found yet in ${REL_NOTES_DIR}/.`);
  } else {
    console.log(`=== Latest ${notes.length} Merged Notes ===`);
    for (const n of notes) {
      console.log(`[${n.time}] ${n.ai}: ${n.area} (${n.branch || n.file})`);
      console.log(`  Changed: ${n.summary}`);
      if (n.next) console.log(`  Next:    ${n.next}`);
    }
  }

  const openNotes = listOpenBranchNotes(limit);
  if (openNotes.length) {
    console.log(`\n=== In-Flight Notes on Open Unmerged Branches (${openNotes.length}) ===`);
    for (const n of openNotes) {
      console.log(`[OPEN BRANCH: ${n.openBranch}] [${n.time}] ${n.ai}: ${n.area}`);
      console.log(`  Changed: ${n.summary}`);
      if (n.next) console.log(`  Next:    ${n.next}`);
    }
  }
}

function cmdCheck(args) {
  const prodBranch = process.env.PROD_BRANCH || "main";
  const branch = String(args.branch || process.env.GITHUB_HEAD_REF || "").trim() || (() => {
    try { return git(["rev-parse", "--abbrev-ref", "HEAD"]); } catch { return ""; }
  })();
  if (BOT_BRANCH_RE.test(branch)) {
    console.log(`Skipping AI note check for automated branch: ${branch}`);
    return;
  }
  const base = String(args.base || `origin/${prodBranch}`).trim();
  const head = String(args.head || "HEAD").trim();
  let changed = [];
  try {
    const out = git(["diff", "--name-only", `${base}...${head}`]);
    changed = out ? out.split("\n").map((s) => s.trim()).filter(Boolean) : [];
  } catch (err) {
    console.error(`Could not diff ${base}...${head}: ${err.message}`);
    process.exit(1);
  }
  if (!changed.length) {
    console.log("No changed files vs base; AI note check passed.");
    return;
  }
  const relPrefix = `${REL_NOTES_DIR}/`;
  const noteFiles = changed.filter((f) => f.startsWith(relPrefix) && f.endsWith(".md") && !f.toLowerCase().endsWith("/readme.md"));
  if (!noteFiles.length) {
    console.error("================================================================");
    console.error("MISSING AI SESSION NOTE: Every branch change must leave one");
    console.error(`plain-English handoff note inside ${relPrefix}`);
    console.error("");
    console.error("Run this command, commit the note, and push again:");
    console.error('  node scripts/ai-notes.mjs add --ai <claude|gemini|codex|other> \\');
    console.error('    --area "<page or feature>" \\');
    console.error('    --summary "<plain-English summary of what changed>" \\');
    console.error('    --next "<what the reviewer or owner needs to know>"');
    console.error("================================================================");
    process.exit(1);
  }
  for (const nf of noteFiles) {
    const abs = path.join(ROOT, nf);
    if (!fs.existsSync(abs)) continue;
    const txt = fs.readFileSync(abs, "utf8");
    if (!/\*\*(AI|Agent):\*\*\s*\S+/i.test(txt) || !/\*\*What changed:\*\*\s*\S+/i.test(txt)) {
      console.error(`Invalid note format in ${nf}: must include '- **AI:** ...' and '- **What changed:** ...'.`);
      process.exit(1);
    }
  }
  console.log(`AI session note verified (${noteFiles.join(", ")}).`);
}

const isMain =
  process.argv[1] &&
  fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0] || "recent";
  if (cmd === "add" || cmd === "new") cmdAdd(args);
  else if (cmd === "check") cmdCheck(args);
  else if (cmd === "recent" || cmd === "list") cmdRecent(args);
  else {
    console.error(`Unknown command: ${cmd}. Use 'add', 'recent', or 'check'.`);
    process.exit(1);
  }
}
