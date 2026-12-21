#!/usr/bin/env node
// Prints active Strategic Alignment Anchor (_ops/STRATEGY.md), recent Owner Decisions (_ops/DECISIONS.md),
// and Locked Shared Files (_ops/LIVE-STATUS.md) before any AI starts coding.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function readSafe(rel) {
  const p = path.join(ROOT, rel);
  return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "";
}

function section(text, headingStart) {
  const re = new RegExp(`^##\\s+.*${headingStart}.*$([\\s\\S]*?)(?=^##\\s+|\\Z)`, "mi");
  const m = text.match(re);
  return m ? m[1].trim() : "(Not set yet)";
}

function main() {
  const strategy = readSafe("_ops/STRATEGY.md");
  const decisions = readSafe("_ops/DECISIONS.md");
  const liveStatus = readSafe("_ops/LIVE-STATUS.md");

  console.log("=== STRATEGIC ALIGNMENT CHECK ===");
  if (!strategy) {
    console.log("Warning: _ops/STRATEGY.md not found. Fill your 90-day goal and fences before coding.");
  } else {
    console.log("\n[90-Day North Star]");
    console.log(section(strategy, "North Star"));
    console.log("\n[Active Top 3 Priorities]");
    console.log(section(strategy, "Active Top 3"));
    console.log("\n[Hard NOT Doing Fences]");
    console.log(section(strategy, "NOT Doing"));
  }

  if (decisions) {
    console.log("\n[Recent Locked Decisions (_ops/DECISIONS.md)]");
    const rows = decisions
      .split("\n")
      .filter((l) => l.startsWith("|") && !l.startsWith("| Date") && !l.startsWith("|---"))
      .slice(0, 5);
    console.log(rows.length ? rows.join("\n") : "(None logged yet)");
  }

  if (liveStatus) {
    console.log("\n[Locked Shared Files (_ops/LIVE-STATUS.md)]");
    console.log(section(liveStatus, "Shared Files Currently Locked"));
  }
  console.log("\nNext check: confirm your ticket fits Priority 1-3, crosses 0 fences, or tag as 'drift-experiment'.");
}

main();
