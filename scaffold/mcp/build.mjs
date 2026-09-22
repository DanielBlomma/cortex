#!/usr/bin/env node
/**
 * Builds the MCP server only when its TypeScript inputs changed.
 *
 * Every embed/graph-load/test invocation used to run a full `tsc` compile
 * even with untouched sources — twice per bootstrap, on every `cortex
 * update`. This guard hashes the inputs (src/**, tsconfig.json,
 * package-lock.json) and skips the compiler when the previous build is
 * current. `--force` rebuilds unconditionally.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(ROOT, "dist");
const MARKER = path.join(DIST, ".cortex-build-hash");
// Every runtime entrypoint must exist for a build to count as current;
// checking only one would let a partially deleted dist pass as fresh.
const ENTRIES = ["server.js", "embed.js", "loadGraph.js", "conventions.js", "guidance.js", "review.js", "cli/query.js"].map((name) => path.join(DIST, name));

function collectSources(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSources(absolute, files);
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      files.push(absolute);
    }
  }
  return files;
}

function inputHash() {
  const hash = crypto.createHash("sha256");
  const inputs = [
    path.join(ROOT, "tsconfig.json"),
    path.join(ROOT, "package.json"),
    path.join(ROOT, "package-lock.json")
  ];
  const srcDir = path.join(ROOT, "src");
  if (fs.existsSync(srcDir)) {
    inputs.push(...collectSources(srcDir));
  }
  for (const file of inputs) {
    if (!fs.existsSync(file)) {
      continue;
    }
    hash.update(path.relative(ROOT, file));
    hash.update("\0");
    hash.update(fs.readFileSync(file));
    hash.update("\0");
  }
  return hash.digest("hex");
}

const force = process.argv.includes("--force");
const current = inputHash();

if (!force && ENTRIES.every((entry) => fs.existsSync(entry)) && fs.existsSync(MARKER)) {
  try {
    if (fs.readFileSync(MARKER, "utf8").trim() === current) {
      console.log("[build] dist is up to date (sources unchanged)");
      process.exit(0);
    }
  } catch {
    // unreadable marker -> rebuild
  }
}

// On Windows, node_modules/.bin/tsc is a POSIX sh shim that spawnSync cannot
// execute; launch the TypeScript entry script through node instead.
function tscSpawn() {
  const tscJs = path.join(ROOT, "node_modules", "typescript", "bin", "tsc");
  if (process.platform === "win32" && fs.existsSync(tscJs)) {
    return { command: process.execPath, args: [tscJs] };
  }
  return { command: tscLocal, args: [] };
}

const tscLocal = path.join(ROOT, "node_modules", ".bin", "tsc");
if (!fs.existsSync(tscLocal)) {
  console.error("[build] TypeScript not installed; run npm install in this directory first");
  process.exit(1);
}
const tsc = tscSpawn();
const result = spawnSync(tsc.command, [...tsc.args, "-p", "tsconfig.json"], { cwd: ROOT, stdio: "inherit" });
if (result.error) {
  console.error(`[build] failed to launch tsc: ${result.error.message}`);
  process.exit(1);
}
if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

try {
  fs.mkdirSync(DIST, { recursive: true });
  fs.writeFileSync(MARKER, `${current}\n`);
} catch {
  // A missing marker only means the next run rebuilds; never fail the build.
}
