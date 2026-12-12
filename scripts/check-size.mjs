/**
 * Guards the published bundle size.
 *
 * Measures the gzip size (level 9) of the minified UMD builds and fails when
 * the core or the combined bundle grows past its budget. Runs against `dist/`,
 * so `npm run build` must happen first.
 *
 * Usage: node scripts/check-size.mjs
 */
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const root = new URL("../dist/", import.meta.url);

const limits = [
  { file: "baseAjax.umd.min.js", label: "core", maxBytes: 10240 },
  // 13 KiB leaves room for the v2.2 plugin additions (metrics, cache
  // LRU/staleIfError, queue limits) while keeping the combined bundle small.
  { file: "baseAjax.all.umd.min.js", label: "combined", maxBytes: 13312 },
];

let failed = false;

for (const { file, label, maxBytes } of limits) {
  let source;
  try {
    source = readFileSync(new URL(file, root));
  } catch (error) {
    console.error(`FAIL ${label}: cannot read dist/${file} (run npm run build first)`);
    failed = true;
    continue;
  }
  const gzipBytes = gzipSync(source, { level: 9 }).length;
  const ok = gzipBytes <= maxBytes;
  console.log(
    `${ok ? "OK" : "FAIL"} ${label}: ${gzipBytes} bytes gzip ` +
      `(limit ${maxBytes}) — dist/${file}`,
  );
  if (!ok) failed = true;
}

if (failed) {
  console.error("Bundle size budget exceeded or output missing. Shrink the change or revisit the budget.");
  process.exitCode = 1;
}
