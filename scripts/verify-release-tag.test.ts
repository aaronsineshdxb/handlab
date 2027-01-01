import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { verifyReleaseTag } from "./verify-release-tag.mjs";

const REPO_ROOT = join(import.meta.dirname, "..");

describe("verifyReleaseTag", () => {
  it("succeeds when a pushed v* tag matches package.json version", () => {
    const result = verifyReleaseTag({
      eventName: "push",
      refName: "v0.8.0",
      refType: "tag",
      packageVersion: "0.8.0",
    });

    expect(result.ok).toBe(true);
    expect(result.message).toContain("v0.8.0");
    expect(result.message).toContain("0.8.0");
  });

  it("fails and prints both versions when pushed tag does not match package.json", () => {
    const result = verifyReleaseTag({
      eventName: "push",
      refName: "v0.9.0",
      refType: "tag",
      packageVersion: "0.8.0",
    });

    expect(result.ok).toBe(false);
    expect(result.message).toContain("0.9.0");
    expect(result.message).toContain("0.8.0");
  });

  it("fails on short-form tag drift such as v0.8 vs 0.8.0", () => {
    const result = verifyReleaseTag({
      eventName: "push",
      refName: "v0.8",
      refType: "tag",
      packageVersion: "0.8.0",
    });

    expect(result.ok).toBe(false);
    expect(result.message).toContain("0.8");
    expect(result.message).toContain("0.8.0");
  });

  it("supports matching prerelease semver tags", () => {
    const result = verifyReleaseTag({
      eventName: "push",
      refName: "v0.9.0-rc.1",
      refType: "tag",
      packageVersion: "0.9.0-rc.1",
    });

    expect(result.ok).toBe(true);
  });

  it("fails when tag does not start with v", () => {
    const result = verifyReleaseTag({
      eventName: "push",
      refName: "0.8.0",
      refType: "tag",
      packageVersion: "0.8.0",
    });

    expect(result.ok).toBe(false);
    expect(result.message).toContain('must start with "v"');
  });

  it("allows workflow_dispatch dry run on a branch without input tag", () => {
    const result = verifyReleaseTag({
      eventName: "workflow_dispatch",
      refName: "main",
      refType: "branch",
      inputTag: "",
      packageVersion: "0.8.0",
    });

    expect(result.ok).toBe(true);
    expect(result.message).toContain("Dry run");
    expect(result.message).toContain("0.8.0");
  });

  it("validates explicit inputTag during workflow_dispatch dry runs", () => {
    const matching = verifyReleaseTag({
      eventName: "workflow_dispatch",
      refName: "main",
      refType: "branch",
      inputTag: "v0.8.0",
      packageVersion: "0.8.0",
    });
    expect(matching.ok).toBe(true);

    const mismatched = verifyReleaseTag({
      eventName: "workflow_dispatch",
      refName: "main",
      refType: "branch",
      inputTag: "v0.9.0",
      packageVersion: "0.8.0",
    });
    expect(mismatched.ok).toBe(false);
    expect(mismatched.message).toContain("0.9.0");
    expect(mismatched.message).toContain("0.8.0");
  });

  it("fails when package.json version is missing or empty", () => {
    const result = verifyReleaseTag({
      eventName: "push",
      refName: "v0.8.0",
      refType: "tag",
      packageVersion: "",
    });

    expect(result.ok).toBe(false);
    expect(result.message).toContain("package.json");
  });
});

describe(".github/workflows/release.yml", () => {
  const workflowPath = join(REPO_ROOT, ".github", "workflows", "release.yml");
  const workflowText = readFileSync(workflowPath, "utf8");

  it("triggers on v* tags and supports manual workflow_dispatch dry runs", () => {
    expect(workflowText).toMatch(/push:\s*\n\s*tags:\s*\n\s*-\s*["']?v\*["']?/);
    expect(workflowText).toContain("workflow_dispatch:");
  });

  it("sets read-only workflow-level permissions and scopes write permissions to publish", () => {
    const jobsIndex = workflowText.indexOf("\njobs:");
    expect(jobsIndex).toBeGreaterThan(0);

    const header = workflowText.slice(0, jobsIndex);
    expect(header).toMatch(/permissions:\s*\n\s*contents:\s*read/);
    expect(header).not.toContain(": write");

    const verifyStart = workflowText.indexOf("\n  verify:");
    const publishStart = workflowText.indexOf("\n  publish:");
    expect(verifyStart).toBeGreaterThan(jobsIndex);
    expect(publishStart).toBeGreaterThan(verifyStart);

    const verifySection = workflowText.slice(verifyStart, publishStart);
    const publishSection = workflowText.slice(publishStart);

    expect(verifySection).not.toContain(": write");
    expect(publishSection).toContain("needs: verify");
    expect(publishSection).toMatch(
      /if:\s*github\.event_name == 'push' && startsWith\(github\.ref, 'refs\/tags\/v'\)/,
    );
    expect(publishSection).toContain("contents: write");
    expect(publishSection).toContain("id-token: write");
    expect(publishSection).toContain("attestations: write");
  });

  it("runs all CI checks, collects wasm artifact + SHA256SUMS.txt, attests provenance, and publishes release", () => {
    expect(workflowText).toContain("- run: npm ci");
    expect(workflowText).toContain("- run: npm run audit");
    expect(workflowText).toContain("- run: npm run lint");
    expect(workflowText).toContain("- run: npm run build");
    expect(workflowText).toContain("NODE_ENV: production");
    expect(workflowText).toContain('CI_SKIP_NEXT_CHECKS: "1"');
    expect(workflowText).toContain("- run: npm run typecheck");
    expect(workflowText).toContain("- run: npm test");

    const auditIdx = workflowText.indexOf("- run: npm run audit");
    const lintIdx = workflowText.indexOf("- run: npm run lint");
    const buildIdx = workflowText.indexOf("- run: npm run build");
    const typecheckIdx = workflowText.indexOf("- run: npm run typecheck");
    const testIdx = workflowText.indexOf("- run: npm test");

    expect(auditIdx).toBeLessThan(lintIdx);
    expect(lintIdx).toBeLessThan(buildIdx);
    expect(buildIdx).toBeLessThan(typecheckIdx);
    expect(typecheckIdx).toBeLessThan(testIdx);

    expect(workflowText).toContain("public/wasm/handlab_sw3d.wasm");
    expect(workflowText).toContain("SHA256SUMS.txt");
    expect(workflowText).toContain(
      "release-artifacts-${{ github.run_id }}-${{ github.run_attempt }}",
    );
    expect(workflowText).toMatch(
      /actions\/attest-build-provenance@[0-9a-f]{40}/,
    );
    expect(workflowText).toContain("gh release create");
    expect(workflowText).toContain("--generate-notes");
  });

  it("never interpolates untrusted GitHub context expressions inside run blocks", () => {
    // Extract every `run:` block (single-line or multi-line YAML block scalar)
    // and assert that `${{` never appears inside any shell command.
    const lines = workflowText.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const match = line.match(/^(\s*)(?:-\s*)?run:\s*(.*)$/);
      if (!match) continue;

      const baseIndent = match[1].length + (line.includes("- run:") ? 2 : 0);
      const inlineCmd = match[2].trim();

      if (inlineCmd && inlineCmd !== "|" && inlineCmd !== ">") {
        expect(inlineCmd).not.toContain("${{");
        continue;
      }

      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j];
        if (next.trim() === "") continue;
        const indent = next.match(/^(\s*)/)?.[1].length ?? 0;
        if (indent <= baseIndent) break;
        expect(next).not.toContain("${{");
      }
    }
  });
});
