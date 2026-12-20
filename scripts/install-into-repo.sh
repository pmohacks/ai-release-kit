#!/usr/bin/env bash
# Safe non-destructive installer for Instant Dev-Stage-Prod (MIT Starter) (MIT).
# Copies starter governance, hooks, and scripts into an existing Git repo WITHOUT overwriting your README.md, LICENSE, or user files.
# Usage: bash scripts/install-into-repo.sh [target-repo-path]

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
KIT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
TARGET_DIR="${1:-$PWD}"
TARGET_DIR="$(cd "$TARGET_DIR" && pwd)"

if [ "$KIT_ROOT" = "$TARGET_DIR" ]; then
  echo "Target is already the starter repository. Running bootstrap directly..."
  node "${TARGET_DIR}/scripts/bootstrap.mjs"
  exit 0
fi

echo "=== Installing Instant Dev-Stage-Prod (MIT Starter) into: ${TARGET_DIR} ==="

copy_safe() {
  local rel="$1"
  local src="${KIT_ROOT}/${rel}"
  local dst="${TARGET_DIR}/${rel}"
  if [ -e "$dst" ]; then
    echo "Skipped existing ${rel} (kept your version)"
    return 0
  fi
  mkdir -p "$(dirname "$dst")"
  cp "$src" "$dst"
  echo "Installed ${rel}"
}

copy_safe ".cursorrules"
copy_safe ".github/ISSUE_TEMPLATE/deliverable.yml"
copy_safe ".github/PULL_REQUEST_TEMPLATE.md"
copy_safe ".github/hooks/pre-push"
copy_safe ".github/private-branches.txt"
copy_safe "AGENTS.md"
copy_safe "CLAUDE.md"
copy_safe "GEMINI.md"
copy_safe "SKILL.md"
copy_safe "_ops/DECISIONS.md"
copy_safe "_ops/LIVE-STATUS.md"
copy_safe "_ops/STRATEGY.md"
copy_safe "_ops/notes/README.md"
copy_safe "scripts/ai-notes.mjs"
copy_safe "scripts/alignment-check.mjs"
copy_safe "scripts/bootstrap.mjs"
copy_safe "scripts/test-hooks.mjs"

chmod +x "${TARGET_DIR}/.github/hooks/pre-push"
chmod +x "${TARGET_DIR}/scripts/test-hooks.mjs"

echo ""
(cd "$TARGET_DIR" && node "scripts/bootstrap.mjs")
echo ""
echo "Done. Your existing README.md, LICENSE, and source code were untouched."
echo "Run 'node scripts/test-hooks.mjs' anytime to verify all 6 release safety hooks."
