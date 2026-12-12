/**
 * Dependency-free syntax gate.
 *
 * Walks `src/` and `tests/` for `.js` files and runs `node --check` on each in
 * a child process. This catches files that `tsc` skips (tests, fixtures) and
 * fails fast before the slower test/coverage steps.
 *
 * Usage: node scripts/check-syntax.mjs
 */
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walk(full));
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
      files.push(full);
    }
  }
  return files;
}

const targets = [...walk(resolve(root, "src")), ...walk(resolve(root, "tests"))];
const failures = [];

for (const file of targets) {
  try {
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
  } catch (error) {
    const stderr = error.stderr ? String(error.stderr).trim() : error.message;
    failures.push({ file, message: stderr });
  }
}

for (const { file, message } of failures) {
  console.error(`FAIL ${relative(root, file)}\n${message}`);
}

console.log(`checked ${targets.length} files, ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
