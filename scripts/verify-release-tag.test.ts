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

  it("accepts strictly numeric two-part tags normalized to X.Y.0", () => {
    const result = verifyReleaseTag({
      eventName: "push",
      refName: "v0.9",
      refType: "tag",
      packageVersion: "0.9.0",
    });

    expect(result.ok).toBe(true);
    expect(result.message).toContain("v0.9");
    expect(result.message).toContain("0.9.0");
  });

  it("rejects two-part tags when package.json has a non-zero patch version", () => {
    const result = verifyReleaseTag({
      eventName: "push",
      refName: "v0.9",
      refType: "tag",
      packageVersion: "0.9.1",
    });

    expect(result.ok).toBe(false);
    expect(result.message).toContain("v0.9");
    expect(result.message).toContain("0.9.0");
    expect(result.message).toContain("0.9.1");
  });

  it("rejects two-part tags when minor version differs from package.json", () => {
    const result = verifyReleaseTag({
      eventName: "push",
      refName: "v0.10",
      refType: "tag",
      packageVersion: "0.9.0",
    });

    expect(result.ok).toBe(false);
    expect(result.message).toContain("v0.10");
    expect(result.message).toContain("0.10.0");
    expect(result.message).toContain("0.9.0");
  });

  it("accepts exact three-part patch tags", () => {
    const result = verifyReleaseTag({
      eventName: "push",
      refName: "v0.9.1",
      refType: "tag",
      packageVersion: "0.9.1",
    });

    expect(result.ok).toBe(true);
    expect(result.message).toContain("v0.9.1");
    expect(result.message).toContain("0.9.1");
  });

  it("supports matching prerelease semver tags", () => {
    const result = verifyReleaseTag({
      eventName: "push",
      refName: "v0.10.0-rc.1",
      refType: "tag",
      packageVersion: "0.10.0-rc.1",
    });

    expect(result.ok).toBe(true);
  });

  it("rejects invalid two-part prerelease tags and malformed tag formats", () => {
    const twoPartPrerelease = verifyReleaseTag({
      eventName: "push",
      refName: "v0.9-rc.1",
      refType: "tag",
      packageVersion: "0.9.0-rc.1",
    });
    expect(twoPartPrerelease.ok).toBe(false);
    expect(twoPartPrerelease.message).toContain("v0.9-rc.1");

    const singlePart = verifyReleaseTag({
      eventName: "push",
      refName: "v1",
      refType: "tag",
      packageVersion: "1.0.0",
    });
    expect(singlePart.ok).toBe(false);

    const trailingDot = verifyReleaseTag({
      eventName: "push",
      refName: "v0.9.",
      refType: "tag",
      packageVersion: "0.9.0",
    });
    expect(trailingDot.ok).toBe(false);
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
    const verifyRustStart = workflowText.indexOf("\n  verify-rust-wasm:");
    const publishStart = workflowText.indexOf("\n  publish:");
    expect(verifyStart).toBeGreaterThan(jobsIndex);
    expect(verifyRustStart).toBeGreaterThan(verifyStart);
    expect(publishStart).toBeGreaterThan(verifyRustStart);

    const verifySection = workflowText.slice(verifyStart, verifyRustStart);
    const verifyRustSection = workflowText.slice(verifyRustStart, publishStart);
    const publishSection = workflowText.slice(publishStart);

    expect(verifySection).not.toContain(": write");
    expect(verifyRustSection).not.toContain(": write");
    expect(publishSection).toContain("needs: [verify, verify-rust-wasm]");
    expect(publishSection).toMatch(
      /if:\s*github\.event_name == 'push' && startsWith\(github\.ref, 'refs\/tags\/v'\)/,
    );
    expect(publishSection).toContain("contents: write");
    expect(publishSection).toContain("id-token: write");
    expect(publishSection).toContain("attestations: write");
  });

  it("runs Node and Rust WASM verification in parallel, packages the built binary, attests provenance, and publishes release", () => {
    const verifyStart = workflowText.indexOf("\n  verify:");
    const verifyRustStart = workflowText.indexOf("\n  verify-rust-wasm:");
    const publishStart = workflowText.indexOf("\n  publish:");
    const verifySection = workflowText.slice(verifyStart, verifyRustStart);
    const verifyRustSection = workflowText.slice(verifyRustStart, publishStart);
    const publishSection = workflowText.slice(publishStart);

    expect(verifySection).toContain("- run: npm ci");
    expect(verifySection).toContain("- run: npm run audit");
    expect(verifySection).toContain("- run: npm run lint");
    expect(verifySection).toContain("- run: npm run format:check");
    expect(verifySection).toMatch(/actions\/cache@[0-9a-f]{40}/);
    expect(verifySection).toContain("path: .next/cache");
    expect(verifySection).toContain("id: gz-cache");
    expect(verifySection).toContain("public/wasm/gz");
    expect(verifySection).toContain("public/models/gz");
    expect(verifySection).toContain("public/ort/gz");
    expect(verifySection).toContain(
      "if: steps.gz-cache.outputs.cache-hit == 'true'",
    );
    expect(verifySection).toContain("- run: npm run build");
    expect(verifySection).toContain("NODE_ENV: production");
    expect(verifySection).toContain('CI_SKIP_NEXT_CHECKS: "1"');
    expect(verifySection).toContain("- run: npm run typecheck");
    expect(verifySection).toContain("- run: npm test");

    const auditIdx = verifySection.indexOf("- run: npm run audit");
    const lintIdx = verifySection.indexOf("- run: npm run lint");
    const formatCheckIdx = verifySection.indexOf("- run: npm run format:check");
    const nextCacheIdx = verifySection.indexOf("path: .next/cache");
    const gzCacheIdx = verifySection.indexOf("id: gz-cache");
    const gzRefreshIdx = verifySection.indexOf(
      "if: steps.gz-cache.outputs.cache-hit == 'true'",
    );
    const buildIdx = verifySection.indexOf("- run: npm run build");
    const typecheckIdx = verifySection.indexOf("- run: npm run typecheck");
    const testIdx = verifySection.indexOf("- run: npm test");

    expect(auditIdx).toBeLessThan(lintIdx);
    expect(lintIdx).toBeLessThan(formatCheckIdx);
    expect(formatCheckIdx).toBeLessThan(nextCacheIdx);
    expect(nextCacheIdx).toBeLessThan(gzCacheIdx);
    expect(gzCacheIdx).toBeLessThan(gzRefreshIdx);
    expect(gzRefreshIdx).toBeLessThan(buildIdx);
    expect(buildIdx).toBeLessThan(typecheckIdx);
    expect(typecheckIdx).toBeLessThan(testIdx);

    const gzCacheSection = verifySection.slice(gzCacheIdx, gzRefreshIdx);
    expect(gzCacheSection).toContain("scripts/compress-assets.mjs");
    expect(gzCacheSection).not.toContain("restore-keys:");

    // Cache keys in `verify` may hash `public/wasm/handlab_sw3d.wasm`, but
    // `verify` must never package or upload release artifacts.
    const verifyWasmLines = verifySection
      .split("\n")
      .filter((line) => line.includes("public/wasm/handlab_sw3d.wasm"));
    expect(verifyWasmLines.length).toBeGreaterThan(0);
    for (const line of verifyWasmLines) {
      expect(line).toMatch(/^\s*key:.*hashFiles\(/);
    }
    expect(verifySection).not.toContain("release-artifacts");
    expect(verifySection).not.toContain("SHA256SUMS.txt");
    expect(verifySection).not.toContain("actions/upload-artifact");

    expect(verifyRustSection).toMatch(/dtolnay\/rust-toolchain@[0-9a-f]{40}/);
    expect(verifyRustSection).toContain("toolchain: 1.99.1");
    expect(verifyRustSection).toContain("targets: wasm32-unknown-unknown");
    expect(verifyRustSection).toContain("components: rustfmt, clippy");
    expect(verifyRustSection).toMatch(/actions\/cache@[0-9a-f]{40}/);
    expect(verifyRustSection).toContain("working-directory: rust/sw3d");
    expect(verifyRustSection).toContain("cargo fmt --check");
    expect(verifyRustSection).toContain(
      "cargo clippy --locked --all-targets -- -D warnings",
    );
    expect(verifyRustSection).toContain("cargo test --locked");
    expect(verifyRustSection).toContain(
      "cargo build --locked --target wasm32-unknown-unknown --release",
    );
    const rustFmtIdx = verifyRustSection.indexOf("cargo fmt --check");
    const rustClippyIdx = verifyRustSection.indexOf(
      "cargo clippy --locked --all-targets -- -D warnings",
    );
    const rustTestIdx = verifyRustSection.indexOf("cargo test --locked");
    const rustBuildIdx = verifyRustSection.indexOf(
      "cargo build --locked --target wasm32-unknown-unknown --release",
    );
    expect(rustFmtIdx).toBeGreaterThan(0);
    expect(rustFmtIdx).toBeLessThan(rustClippyIdx);
    expect(rustClippyIdx).toBeLessThan(rustTestIdx);
    expect(rustTestIdx).toBeLessThan(rustBuildIdx);

    expect(verifyRustSection).toContain(
      "rust/sw3d/target/wasm32-unknown-unknown/release/handlab_sw3d.wasm",
    );
    expect(verifyRustSection).toContain("public/wasm/handlab_sw3d.wasm");
    expect(verifyRustSection).toContain("cmp -s");
    expect(verifyRustSection).not.toMatch(/^\s*wasm-opt\b/m);
    expect(verifyRustSection).not.toContain("without wasm-opt");
    expect(verifyRustSection).toContain(
      "Run 'npm run build:wasm' locally and commit the updated $COMMITTED.",
    );
    expect(verifyRustSection).toContain(
      'cp "$BUILT" release-artifacts/handlab_sw3d.wasm',
    );
    expect(verifyRustSection).toContain("SHA256SUMS.txt");
    expect(verifyRustSection).toMatch(/actions\/upload-artifact@[0-9a-f]{40}/);
    expect(verifyRustSection).toContain(
      "release-artifacts-${{ github.run_id }}-${{ github.run_attempt }}",
    );

    const usesMatches = workflowText.matchAll(/uses:\s*([^\s#]+)/g);
    for (const [, actionRef] of usesMatches) {
      expect(actionRef).toMatch(/@[0-9a-f]{40}$/);
    }

    expect(publishSection).toContain(
      "release-artifacts-${{ github.run_id }}-${{ github.run_attempt }}",
    );
    expect(publishSection).toContain("sha256sum -c SHA256SUMS.txt");
    expect(publishSection).toMatch(
      /actions\/attest-build-provenance@[0-9a-f]{40}/,
    );
    expect(publishSection).toContain(
      'gh release view "$RELEASE_TAG" --repo "$REPO"',
    );
    expect(publishSection).toContain("gh release upload");
    expect(publishSection).toContain("--clobber");
    expect(publishSection).toContain("gh release create");
    expect(publishSection).toContain("--generate-notes");
    expect(publishSection).toContain("--verify-tag");
    expect(publishSection).toContain("--prerelease");

    const checksumIdx = publishSection.indexOf("sha256sum -c SHA256SUMS.txt");
    const attestIdx = publishSection.indexOf("actions/attest-build-provenance");
    const viewIdx = publishSection.indexOf(
      'gh release view "$RELEASE_TAG" --repo "$REPO"',
    );
    const uploadIdx = publishSection.indexOf("gh release upload");
    const createIdx = publishSection.indexOf("gh release create");

    expect(checksumIdx).toBeLessThan(attestIdx);
    expect(attestIdx).toBeLessThan(viewIdx);
    expect(viewIdx).toBeLessThan(uploadIdx);
    expect(viewIdx).toBeLessThan(createIdx);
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
