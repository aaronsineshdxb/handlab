import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { ORT_WASM_GZ_PATHS, ORT_WASM_PATHS } from "./depth/monocular";
import nextConfig from "../next.config";

const publicDir = join(process.cwd(), "public");

/**
 * transformers.web.js overwrites env.backends.onnx.wasm.wasmPaths with a
 * cdn.jsdelivr.net URL as a module-load side effect, and next.config.ts does
 * not allow jsdelivr in connect-src. If the vendored copy is deleted or the
 * override is lost, depth AI fails at runtime with a bare "network error" and
 * no other signal — so assert the files exist at import time instead.
 */
describe("vendored ONNX Runtime wasm", () => {
  for (const [kind, rel] of Object.entries(
    ORT_WASM_PATHS as Record<string, string>,
  )) {
    it(`serves the ${kind} build from same-origin`, () => {
      expect(rel.startsWith("/"), `${kind} must be a same-origin path`).toBe(
        true,
      );
      const file = join(publicDir, rel.replace(/^\//, ""));
      expect(
        existsSync(file),
        `missing vendored ORT asset: public${rel} — see the re-vendor ` +
          `command in next.config.ts`,
      ).toBe(true);
      expect(statSync(file).size).toBeGreaterThan(1024);
    });
  }

  it("offers a precompressed runtime that decodes to the same bytes", () => {
    // The runtime is 25MB raw and ~6MB gzipped. The browser decodes the
    // gzip transparently (Content-Encoding: gzip on /ort/gz/*), so the
    // generated sibling must decompress to exactly the vendored binary —
    // otherwise ORT would silently run different bytes than the pinned one.
    expect(ORT_WASM_GZ_PATHS.wasm.startsWith("/ort/gz/")).toBe(true);
    const gzFile = join(publicDir, ORT_WASM_GZ_PATHS.wasm.replace(/^\//, ""));
    const rawFile = join(publicDir, ORT_WASM_PATHS.wasm.replace(/^\//, ""));
    if (!existsSync(gzFile)) return; // not generated yet (prebuild not run)
    const gz = readFileSync(gzFile);
    const raw = readFileSync(rawFile);
    expect(gz.byteLength).toBeLessThan(raw.byteLength);
    // Compare digests, not the buffers themselves: a deep equality check on
    // 25MB of bytes is far too slow for a unit test.
    const sha = (buf: Buffer): string =>
      createHash("sha256").update(buf).digest("hex");
    expect(sha(gunzipSync(gz))).toBe(sha(raw));
  });

  it("serves the precompressed runtime with Content-Encoding: gzip", async () => {
    const rules = (await nextConfig.headers?.()) as {
      source: string;
      headers: { key: string; value: string }[];
    }[];
    const rule = rules.find((r) => r.source === "/ort/gz/:path*");
    expect(rule, "missing /ort/gz/:path* rule").toBeDefined();
    const enc = rule!.headers.find((h) => h.key === "Content-Encoding");
    expect(enc?.value).toBe("gzip");
    const cache = rule!.headers.find((h) => h.key === "Cache-Control");
    expect(cache?.value).toBe("public, max-age=31536000, immutable");
  });

  it("is cached immutably for a year", async () => {
    const rules = (await nextConfig.headers?.()) as {
      source: string;
      headers: { key: string; value: string }[];
    }[];
    const rule = rules.find((r) => r.source === "/ort/:path*");
    expect(rule, "missing /ort/:path* rule").toBeDefined();
    const cache = rule!.headers.find((h) => h.key === "Cache-Control");
    expect(cache?.value).toBe("public, max-age=31536000, immutable");
  });

  it("keeps the ONNX runtime off the jsdelivr CDN", async () => {
    const rules = (await nextConfig.headers?.()) as {
      source: string;
      headers: { key: string; value: string }[];
    }[];
    const rule = rules.find((r) => r.source === "/(.*)");
    const csp = rule!.headers.find(
      (h) => h.key === "Content-Security-Policy",
    )!.value;
    // jsdelivr is what transformers defaults to; allowing it would mask a
    // broken ORT_WASM_PATHS override behind a third-party CDN.
    expect(csp).not.toContain("jsdelivr");
    expect(csp).toContain("connect-src 'self'");
  });
});
