// Reports raw and gzip weight of client JS and CSS per route from the .next build manifest.
// Usage: npm run perf
import { readFileSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { gzipSync } from "node:zlib";

const root = join(import.meta.dirname, "..");
const nextDir = join(root, ".next");
const manifestPath = join(nextDir, "app-build-manifest.json");

if (!existsSync(manifestPath)) {
  console.error("no .next/app-build-manifest.json — run `npm run build` first");
  process.exit(1);
}

const kb = (n) => (n / 1024).toFixed(1).padStart(9) + " KB";
// app-build-manifest.json is { pages: { "/page": [files] } }
const { pages } = JSON.parse(readFileSync(manifestPath, "utf8"));
const report = {};

function measureAssets(files, ext) {
  let raw = 0;
  let gz = 0;
  const rows = [];
  for (const f of new Set(files)) {
    if (!f.endsWith(ext)) continue;
    const abs = join(nextDir, f);
    if (!existsSync(abs)) continue;
    const buf = readFileSync(abs);
    const g = gzipSync(buf).length;
    raw += buf.length;
    gz += g;
    rows.push([relative(nextDir, abs), buf.length, g]);
  }
  return { raw, gz, rows };
}

function cssFilesForRoute(route, files) {
  if (
    route === "/layout" ||
    route.endsWith("/layout") ||
    route.endsWith("/route")
  ) {
    return files;
  }
  const combined = [];
  const segments = route.split("/").filter(Boolean);
  if (pages["/layout"]) {
    combined.push(...pages["/layout"]);
  }
  for (let i = 1; i < segments.length; i++) {
    const ancestor = `/${segments.slice(0, i).join("/")}/layout`;
    if (pages[ancestor]) {
      combined.push(...pages[ancestor]);
    }
  }
  combined.push(...files);
  return combined;
}

for (const [route, files] of Object.entries(pages)) {
  const js = measureAssets(files, ".js");
  const css = measureAssets(cssFilesForRoute(route, files), ".css");
  report[route] = { js, css };
  console.log(`\n${route}`);
  console.log(`  js    ${kb(js.raw)} raw  ${kb(js.gz)} gzip`);
  for (const [name, r, g] of js.rows.sort((a, b) => b[2] - a[2]).slice(0, 8)) {
    console.log(`    ${kb(r)}  ${kb(g)}  ${name}`);
  }
  console.log(
    `  css   ${kb(css.raw)} raw  ${kb(css.gz)} gzip  (${css.raw} B raw, ${css.gz} B gzip)`,
  );
  for (const [name, r, g] of css.rows.sort((a, b) => b[2] - a[2])) {
    console.log(`    ${kb(r)}  ${kb(g)}  ${name}  (${r} B raw, ${g} B gzip)`);
  }
}

const jsEntries = Object.entries(report).sort(
  (a, b) => b[1].js.gz - a[1].js.gz,
);
if (jsEntries.length) {
  console.log(
    `\nworst js route:  ${jsEntries[0][0]} at ${kb(jsEntries[0][1].js.gz)} gzip`,
  );
}
const cssEntries = Object.entries(report).sort(
  (a, b) => b[1].css.gz - a[1].css.gz,
);
if (cssEntries.length) {
  console.log(
    `worst css route: ${cssEntries[0][0]} at ${kb(cssEntries[0][1].css.gz)} gzip (${cssEntries[0][1].css.raw} B raw, ${cssEntries[0][1].css.gz} B gzip)`,
  );
}
