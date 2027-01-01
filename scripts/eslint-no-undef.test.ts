import { join } from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const REPO_ROOT = join(import.meta.dirname, "..");

function getRuleSeverity(ruleEntry: unknown): number | undefined {
  if (typeof ruleEntry === "number") return ruleEntry;
  if (Array.isArray(ruleEntry) && typeof ruleEntry[0] === "number") {
    return ruleEntry[0];
  }
  return undefined;
}

// Loading the full ESLint config takes over 5s when the whole suite runs.
describe("eslint.config.mjs no-undef enforcement", { timeout: 30_000 }, () => {
  const eslint = new ESLint({ cwd: REPO_ROOT });

  it("flags undefined variables in MJS scripts with no-undef", async () => {
    const [result] = await eslint.lintText(
      'export function run() {\n  return missingImport("a", "b");\n}\n',
      { filePath: join(REPO_ROOT, "scripts/e2e/smoke.mjs") },
    );

    const noUndefErrors = result.messages.filter(
      (msg) => msg.ruleId === "no-undef" && msg.severity === 2,
    );
    expect(noUndefErrors).toHaveLength(1);
    expect(noUndefErrors[0].message).toContain("missingImport");
  });

  it("enables no-undef as an error for all JS/MJS extensions", async () => {
    for (const relPath of [
      "scripts/example.js",
      "scripts/example.jsx",
      "scripts/e2e/smoke.mjs",
      "scripts/example.cjs",
    ]) {
      const config = await eslint.calculateConfigForFile(
        join(REPO_ROOT, relPath),
      );
      expect(getRuleSeverity(config?.rules?.["no-undef"]), relPath).toBe(2);
    }
  });

  it("keeps no-undef disabled for TypeScript extensions", async () => {
    for (const relPath of [
      "lib/example.ts",
      "components/example.tsx",
      "vitest.config.mts",
      "lib/example.cts",
    ]) {
      const config = await eslint.calculateConfigForFile(
        join(REPO_ROOT, relPath),
      );
      const severity = getRuleSeverity(config?.rules?.["no-undef"]);
      expect(severity === undefined || severity === 0, relPath).toBe(true);
    }
  });

  it("allows valid Node.js and browser globals in MJS scripts without false positives", async () => {
    const [result] = await eslint.lintText(
      [
        "export async function probe() {",
        "  const url = new URL('http://127.0.0.1:3100');",
        "  console.log(process.env.NODE_ENV, url.href);",
        "  return { fetch, win: window, doc: document };",
        "}",
        "",
      ].join("\n"),
      { filePath: join(REPO_ROOT, "scripts/e2e/smoke.mjs") },
    );

    const noUndefErrors = result.messages.filter(
      (msg) => msg.ruleId === "no-undef",
    );
    expect(noUndefErrors).toEqual([]);
  });
});
