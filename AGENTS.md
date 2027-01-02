# AGENTS.md

Instructions for developers and coding agents working in `handlab` (Next.js + React + TypeScript + Three.js 3D hand-tracked cursor, with a Rust/WASM 3D software rasterizer in `rust/sw3d`).

## Prerequisites

- Node.js 22 (matches `.github/workflows/ci.yml`)
- Install dependencies:

```bash
npm ci
```

## Local Verification Commands

Run the CI verification suite in order before opening or updating a pull request. This mirrors `.github/workflows/ci.yml`, which runs three jobs in parallel on every pull request and push to `main`: `ci` (Node/Next.js), `rust-wasm` (Rust software rasterizer), and `e2e` (Playwright smoke suite). Run all suites locally before pushing.

### 1. Node / Next.js checks (`ci` job)

```bash
npm ci
npm run audit
npm run lint
npm run format:check
NODE_ENV=production npm run build
npm run typecheck
npm test
```

> **Note:** Always run `npm run build` before `npm run typecheck` and `npm test`. Building first generates Next.js route types in `.next/types` for `npm run typecheck` and `.next/app-build-manifest.json` so `lib/perf-budget.test.ts` asserts bundle budgets when `npm test` runs.

Additional local checks:

```bash
# Formatting (Prettier)
npm run format
```

### 2. Rust / WASM checks (`rust-wasm` job)

The software rasterizer lives in `rust/sw3d` and pins its toolchain (`1.99.1`, target `wasm32-unknown-unknown`) in `rust/sw3d/rust-toolchain.toml` so `public/wasm/handlab_sw3d.wasm` is reproducible.

Run formatting, Clippy, unit tests, and build the release WASM binary:

```bash
cd rust/sw3d
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cargo build --locked --target wasm32-unknown-unknown --release
```

Verify byte-for-byte parity between the freshly built binary and the committed `public/wasm/handlab_sw3d.wasm` (from the repository root):

```bash
cmp -s rust/sw3d/target/wasm32-unknown-unknown/release/handlab_sw3d.wasm public/wasm/handlab_sw3d.wasm \
  && echo "OK: WASM binary matches" \
  || { echo "MISMATCH: run 'npm run build:wasm' and commit public/wasm/handlab_sw3d.wasm"; exit 1; }
```

You can also inspect the digests directly:

```bash
sha256sum rust/sw3d/target/wasm32-unknown-unknown/release/handlab_sw3d.wasm public/wasm/handlab_sw3d.wasm
```

### Rebuilding the committed WASM binary

After modifying `rust/sw3d`, regenerate `public/wasm/handlab_sw3d.wasm` and commit it alongside your Rust changes:

```bash
npm run build:wasm
```

`npm run build:wasm` runs `cargo test --locked` and `cargo build --locked --target wasm32-unknown-unknown --release` and copies the raw Cargo release binary directly to `public/wasm/handlab_sw3d.wasm`, so its output always matches the `rust-wasm` CI parity check (even when `binaryen` / `wasm-opt` is installed locally).

### 3. Playwright E2E Smoke Suite (`e2e` job)

`scripts/e2e/smoke.mjs` runs 24 browser-level assertions across four parts (`camera`, `lessons`, `webgl`, `touch`) in headless Chromium with a fake webcam. The `lessons` part hosts a class through `POST /api/class/host`, which requires the `x-host-secret` header matching `HANDLAB_HOST_SECRET`.

#### Install Chromium

```bash
# macOS / standard local setup
npx playwright install chromium

# Ubuntu / Linux (also installs required OS system libraries)
npx playwright install --with-deps chromium
```

#### Build and start the production server on port 3100

```bash
NODE_ENV=production npm run build
HANDLAB_HOST_SECRET=local-dev-host-secret PORT=3100 npm start
```

Wait until `http://127.0.0.1:3100` responds with HTTP 200.

#### Run the E2E suite

In a second terminal (while the server is running), pass the same secret:

```bash
export HANDLAB_HOST_SECRET=local-dev-host-secret

# Run all 24 checks (writes screenshots + results.json to a temp dir)
npm run e2e

# Match CI output directory (writes e2e-out/results.json, e2e-fallback-shapes.png, e2e-touch.png)
node scripts/e2e/smoke.mjs --out e2e-out

# Run a single suite part (camera | lessons | webgl | touch)
node scripts/e2e/smoke.mjs camera --out e2e-out
node scripts/e2e/smoke.mjs lessons --out e2e-out
node scripts/e2e/smoke.mjs webgl --out e2e-out
node scripts/e2e/smoke.mjs touch --out e2e-out
```

When debugging a failed run, inspect `e2e-out/results.json`, `e2e-out/e2e-fallback-shapes.png`, and `e2e-out/e2e-touch.png` (uploaded as the `e2e-artifacts` workflow artifact on CI failures).

## Release Checklist

Follow this checklist before pushing a release tag so `.github/workflows/release.yml` passes both `verify` and `verify-rust-wasm` and publishes `handlab_sw3d.wasm`, `SHA256SUMS.txt`, and build provenance attestations.

### Supported tag formats

- `vX.Y` — minor releases where `package.json` is `X.Y.0` (normalized to `X.Y.0` by `scripts/verify-release-tag.mjs`).
- `vX.Y.Z` — patch releases or explicit three-part releases matching `package.json` (`X.Y.Z`).
- `vX.Y.Z-<prerelease>` — prerelease tags (for example, `v0.10.0-rc.1`) matching `package.json` exactly; GitHub Releases marks tags containing `-` as prereleases.

### Steps

1. **Bump the version in both manifests** so `package.json` and `package-lock.json` stay in sync:

   ```bash
   npm version <X.Y.Z> --no-git-tag-version
   ```

2. **Verify tag parity locally** before tagging (replace `vX.Y.Z` with `vX.Y` or `vX.Y.Z`):

   ```bash
   EVENT_NAME=push REF_NAME=vX.Y.Z REF_TYPE=tag node scripts/verify-release-tag.mjs
   ```

3. **Run the full Node/Next.js CI suite**:

   ```bash
   npm ci
   npm run audit
   npm run lint
   npm run format:check
   NODE_ENV=production npm run build
   npm run typecheck
   npm test
   ```

4. **Verify Rust WASM build and byte-for-byte parity** (mirrors `verify-rust-wasm`):

   ```bash
   (cd rust/sw3d && cargo test --locked && cargo build --locked --target wasm32-unknown-unknown --release)
   cmp -s rust/sw3d/target/wasm32-unknown-unknown/release/handlab_sw3d.wasm public/wasm/handlab_sw3d.wasm
   ```

5. **Optional dry run before tagging**: Trigger `.github/workflows/release.yml` manually via **Actions -> Release -> Run workflow** (`workflow_dispatch`, optionally passing a `tag` input) to confirm `verify` and `verify-rust-wasm` pass without publishing a release.

6. **Commit, tag, and push**: Commit the version bump to `main`, then create and push the release tag (`git tag vX.Y.Z && git push origin vX.Y.Z`).

## Pre-commit Hooks

- `npm install` automatically activates Husky via the `prepare` script in `package.json`.
- `.husky/pre-commit` runs `npx lint-staged` on staged files:
  - TypeScript/JavaScript (`*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}`): `prettier --write` and `eslint --no-warn-ignored --max-warnings=0`.
  - JSON/CSS/Markdown/YAML (`*.{json,css,md,yml,yaml}`): `prettier --write`.
- Whenever files under `rust/sw3d/` are staged, `.husky/pre-commit` also runs:
  - `cargo fmt --manifest-path rust/sw3d/Cargo.toml --check`
  - `cargo clippy --manifest-path rust/sw3d/Cargo.toml --all-targets -- -D warnings`
- Do not bypass hooks or silence ESLint/Clippy warnings.

## Guardrails

- **Ignored & vendored paths**: ESLint (`eslint.config.mjs`) and Prettier (`.prettierignore`) both ignore `public/**`, `.next/**`, `out/**`, `rust/sw3d/target/**`, `.handlab-classroom/**`, and `dogfood-output/**`. Do not format or manually edit vendored binaries/models under `public/`.
- **Pinned Rust toolchain**: Keep `rust/sw3d/rust-toolchain.toml` pinned to `channel = "1.99.1"` and `targets = ["wasm32-unknown-unknown"]` with `components = ["rustfmt", "clippy"]` so `public/wasm/handlab_sw3d.wasm` remains reproducible across machines.
- **Formatting diffs**: Keep formatting-only changes isolated from functional feature commits.
