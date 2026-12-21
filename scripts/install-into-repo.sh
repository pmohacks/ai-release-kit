#!/usr/bin/env bash
# Safe non-destructive installer for AI Release Kit (100% $0 MIT).
# Copies governance, Git hooks, scripts, and your chosen host adapter into an existing Git repo
# WITHOUT overwriting your README.md, LICENSE, or existing application files.
#
# Usage:
#   bash scripts/install-into-repo.sh [target-repo-path] [--host cloudflare|vercel|netlify|github] [--with-review] [--with-board]

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
KIT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

TARGET_DIR=""
HOST_ADAPTER=""
WITH_REVIEW=0
WITH_BOARD=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --host)
      shift
      HOST_ADAPTER="${1:-}"
      if [ -z "$HOST_ADAPTER" ]; then
        echo "Error: --host requires one of: cloudflare, vercel, netlify, github" >&2
        exit 1
      fi
      ;;
    --host=*)
      HOST_ADAPTER="${1#--host=}"
      ;;
    --with-review)
      WITH_REVIEW=1
      ;;
    --with-board)
      WITH_BOARD=1
      ;;
    -h|--help)
      echo "Usage: bash scripts/install-into-repo.sh [target-repo-path] [--host cloudflare|vercel|netlify|github] [--with-review] [--with-board]"
      exit 0
      ;;
    -*)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
    *)
      if [ -z "$TARGET_DIR" ]; then
        TARGET_DIR="$1"
      else
        echo "Unexpected argument: $1" >&2
        exit 1
      fi
      ;;
  esac
  shift
done

TARGET_DIR="${TARGET_DIR:-$PWD}"
TARGET_DIR="$(cd "$TARGET_DIR" && pwd)"

if [ "$KIT_ROOT" = "$TARGET_DIR" ]; then
  echo "Target is already the AI Release Kit repository. Running bootstrap directly..."
  node "${TARGET_DIR}/scripts/bootstrap.mjs"
  exit 0
fi

echo "=== Installing AI Release Kit (100% \$0 MIT) into: ${TARGET_DIR} ==="

copy_safe() {
  local src_rel="$1"
  local dst_rel="${2:-$1}"
  local src="${KIT_ROOT}/${src_rel}"
  local dst="${TARGET_DIR}/${dst_rel}"
  if [ -e "$dst" ]; then
    echo "Skipped existing ${dst_rel} (kept your version)"
    return 0
  fi
  mkdir -p "$(dirname "$dst")"
  cp "$src" "$dst"
  echo "Installed ${dst_rel}"
}

copy_and_rewrite_import() {
  local src_rel="$1"
  local dst_rel="$2"
  local from_str="$3"
  local to_str="$4"
  local src="${KIT_ROOT}/${src_rel}"
  local dst="${TARGET_DIR}/${dst_rel}"
  if [ -e "$dst" ]; then
    echo "Skipped existing ${dst_rel} (kept your version)"
    return 0
  fi
  mkdir -p "$(dirname "$dst")"
  node -e '
    const fs = require("node:fs");
    const [src, dst, fromStr, toStr] = process.argv.slice(1);
    const content = fs.readFileSync(src, "utf8").split(fromStr).join(toStr);
    fs.writeFileSync(dst, content, "utf8");
  ' "$src" "$dst" "$from_str" "$to_str"
  echo "Installed ${dst_rel} (wired release-core.mjs import -> ${to_str})"
}

# 1. Core governance, hooks, alignment & utility scripts
copy_safe ".cursorrules"
copy_safe ".env.example"
copy_safe ".github/ISSUE_TEMPLATE/deliverable.yml"
copy_safe ".github/PULL_REQUEST_TEMPLATE.md"
copy_safe ".github/hooks/pre-push"
copy_safe ".github/private-branches.txt"
copy_safe "adapters/github-actions/workflows/ai-notes-check.yml" ".github/workflows/ai-notes-check.yml"
copy_safe "AGENTS.md"
copy_safe "CLAUDE.md"
copy_safe "GEMINI.md"
copy_safe "SETUP-GUIDE.md"
copy_safe "SKILL.md"
copy_safe "_ops/DECISIONS.md"
copy_safe "_ops/LIVE-STATUS.md"
copy_safe "_ops/STRATEGY.md"
copy_safe "_ops/staging-batch.json"
copy_safe "_ops/notes/README.md"
copy_safe "scripts/ai-notes.mjs"
copy_safe "scripts/alignment-check.mjs"
copy_safe "scripts/bootstrap.mjs"
copy_safe "scripts/payment-guard.mjs"
copy_safe "scripts/setup-labels.mjs"
copy_safe "scripts/staging-release-status.mjs"
copy_safe "scripts/test-hooks.mjs"

# 2. Optional host adapter with automatic import-path wiring
case "$HOST_ADAPTER" in
  "")
    echo "Tip: pass --host cloudflare|vercel|netlify|github to also install a Dev/Stage password gate & /release/ Hub adapter."
    ;;
  cloudflare|cloudflare-pages)
    copy_safe "adapters/shared/release-core.mjs" "functions/_lib/release-core.mjs"
    copy_safe "adapters/cloudflare-pages/functions/staging-release-data.js" "functions/staging-release-data.js"
    copy_and_rewrite_import \
      "adapters/cloudflare-pages/functions/_middleware.js" \
      "functions/_middleware.js" \
      "../../shared/release-core.mjs" \
      "./_lib/release-core.mjs"
    ;;
  vercel)
    copy_safe "adapters/shared/release-core.mjs" "lib/release-core.mjs"
    copy_safe "adapters/vercel/vercel.json" "vercel.json"
    copy_and_rewrite_import \
      "adapters/vercel/middleware.js" \
      "middleware.js" \
      "../shared/release-core.mjs" \
      "./lib/release-core.mjs"
    ;;
  netlify)
    copy_safe "adapters/shared/release-core.mjs" "netlify/edge-functions/_lib/release-core.mjs"
    copy_safe "adapters/netlify/netlify.toml" "netlify.toml"
    copy_and_rewrite_import \
      "adapters/netlify/netlify/edge-functions/staging-gate.js" \
      "netlify/edge-functions/staging-gate.js" \
      "../../../shared/release-core.mjs" \
      "./_lib/release-core.mjs"
    ;;
  github|github-actions)
    copy_safe "adapters/github-actions/workflows/release-controls.yml" ".github/workflows/release-controls.yml"
    ;;
  *)
    echo "Error: unsupported --host '${HOST_ADAPTER}'. Use: cloudflare, vercel, netlify, or github." >&2
    exit 1
    ;;
esac

# 3. Optional Step 0 Review Scratchpad
if [ "$WITH_REVIEW" -eq 1 ]; then
  copy_safe "review/README.md"
  copy_safe "review/publish-review.mjs"
  copy_safe "review/worker/worker.js"
  copy_safe "review/worker/wrangler.toml.example"
fi

# 4. Optional 6-Stage Web Board
if [ "$WITH_BOARD" -eq 1 ]; then
  copy_safe "board/README.md"
  copy_safe "board/web/index.html"
  copy_safe "board/worker/schema.sql"
  copy_safe "board/worker/worker.js"
  copy_safe "board/worker/wrangler.toml.example"
fi

chmod +x "${TARGET_DIR}/.github/hooks/pre-push"
chmod +x "${TARGET_DIR}/scripts/test-hooks.mjs"

echo ""
(cd "$TARGET_DIR" && node "scripts/bootstrap.mjs")
echo ""
echo "Done. Your existing README.md, LICENSE, and source code were untouched."
echo "Next: open SETUP-GUIDE.md and run 'node scripts/test-hooks.mjs' anytime to verify release safety hooks."
