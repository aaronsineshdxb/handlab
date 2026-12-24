import type { NextConfig } from "next";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Audit §2.2: defensive headers. HandLab requests webcam + WebXR, so
// framing (clickjacking/permission-jacking) and over-broad permissions
// are the main risks. The CSP below is deliberately scoped:
//   - Everything binary is vendored same-origin: the MediaPipe WASM
//     (/public/wasm), the hand model (/public/models), the ONNX Runtime
//     (/public/ort) and the Depth Anything V2 weights
//     (/public/models/onnx-community/depth-anything-v2-small).
//   - connect-src is therefore 'self' only. It previously allowed
//     https://huggingface.co and https://*.hf.co for the depth weights; both
//     entries were needed because HF resolve URLs 302 to a storage CDN whose
//     host has moved over time (cdn-lfs -> us.aws.cdn.hf.co) and is
//     region-scoped, and `*.hf.co` does not match the apex. Vendoring the
//     weights deletes that whole failure mode — and the dependency on a
//     third-party host staying put — in one step. lib/depth/monocular.ts
//     sets env.allowRemoteModels=false so a missing vendored file fails
//     loudly rather than quietly phoning home.
//   - jsdelivr is deliberately NOT allowed. transformers.web.js rewrites
//     `env.backends.onnx.wasm.wasmPaths` to a cdn.jsdelivr.net URL as a
//     module-load side effect; lib/depth/monocular.ts overrides it to
//     same-origin /ort after import. If that override is ever lost, depth AI
//     fails with a bare network error rather than an obvious 403, so keep
//     jsdelivr out and keep the vendored copy in sync with node_modules:
//       cp node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.* public/ort/
//   - Fonts are self-hosted at build time via `next/font/google`, so
//     font-src and style-src stay same-origin without external Google Fonts
//     hosts.
//   - script-src keeps 'unsafe-eval'/'unsafe-inline': required by Next.js
//     runtime + Transformers.js WASM workers, plus the static THEME_INIT
//     bootstrap script injected via dangerouslySetInnerHTML in app/layout.tsx
//     (which is a compile-time constant with no user-controlled input).
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-eval' 'unsafe-inline'",
  "worker-src 'self' blob:",
  "connect-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "frame-ancestors 'self'",
  "object-src 'none'",
  "base-uri 'self'",
].join("; ");

/**
 * Content hash of a vendored asset, used to version the URL it is served at.
 *
 * public/wasm/handlab_sw3d.wasm is compiled from rust/sw3d and committed, so
 * its bytes change whenever the Rust source changes — while its URL does not.
 * /wasm/* is served immutable for a year, so a browser that cached the old
 * binary would keep running that old rasterizer indefinitely. The hash rides
 * along as a query string: a new build means a new URL, which keeps the
 * immutable cache correct instead of stale.
 */
function assetVersion(relPath: string): string {
  try {
    const abs = join(__dirname, relPath);
    if (!existsSync(abs)) return "";
    return createHash("sha256")
      .update(readFileSync(abs))
      .digest("hex")
      .slice(0, 12);
  } catch {
    return "";
  }
}

const skipNextChecks = process.env.CI_SKIP_NEXT_CHECKS === "1";

const nextConfig: NextConfig = {
  // CI runs `npm run lint` before `npm run build` and `npm run typecheck`
  // after it (so Next-generated route types are checked), allowing CI to skip
  // Next.js's duplicate passes via CI_SKIP_NEXT_CHECKS=1. Local and production
  // builds keep both enabled.
  eslint: {
    ignoreDuringBuilds: skipNextChecks,
  },
  typescript: {
    ignoreBuildErrors: skipNextChecks,
  },
  // Inlined into the client bundle at build time (lib/sw3d.ts stamps it onto
  // the wasm URL). Empty when the binary is missing — the URL then stays
  // unversioned and the plain file is served.
  env: {
    NEXT_PUBLIC_SW3D_WASM_VERSION: assetVersion(
      "public/wasm/handlab_sw3d.wasm",
    ),
  },
  // The home directory holds a stray package-lock.json, so Next.js would
  // otherwise infer the workspace root as ~ and run output file tracing from
  // there. Pin the root to this file's directory instead.
  outputFileTracingRoot: __dirname,
  // motion/react is only imported inside the lazy lab/VR chunks, but without
  // this the bundler keeps the whole barrel available per importer. Measured
  // win is small (~KBs); the flag is free and cannot change behaviour.
  experimental: {
    optimizePackageImports: ["motion"],
  },
  async headers() {
    return [
      // Order matters: these specific rules must precede the /(.*) catch-all.
      // Precompressed hand-tracking payload (scripts/compress-assets.mjs
      // writes gzip siblings under public/{wasm,models}/gz/): served with
      // Content-Encoding so the browser decodes transparently — tasks-vision
      // and its worker fetch these URLs internally and get compressed
      // transfer with no client code and no CSP change. Only the /gz/
      // directories declare Content-Encoding: their siblings are generated
      // gzip, while the originals must stay un-declared or browsers would
      // double-decode them into garbage.
      {
        source: "/wasm/gz/:path*",
        headers: [
          { key: "Content-Encoding", value: "gzip" },
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        source: "/models/gz/:path*",
        headers: [
          { key: "Content-Encoding", value: "gzip" },
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        source: "/ort/gz/:path*",
        headers: [
          { key: "Content-Encoding", value: "gzip" },
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      // The vendored MediaPipe runtime (22MB: 11MB simd + 10MB nosimd;
      // module_internal duplicate removed — FilesetResolver uses the
      // non-module build by default), hand model (7.8MB), ORT
      // runtime (26.8MB) and Depth Anything V2 weights (50MB fp16 / 27MB q8)
      // are content-stable and never change in place, so they are safe to
      // cache immutably. Without this, every cold session pays a
      // revalidation round trip for tens of MB before the webcam can
      // initialise or depth can start.
      {
        source: "/wasm/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        source: "/models/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        source: "/ort/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(self), xr-spatial-tracking=(self), microphone=()",
          },
          { key: "Content-Security-Policy", value: CSP },
        ],
      },
    ];
  },
};

export default nextConfig;
