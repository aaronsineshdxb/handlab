# AGENTS.md

Instructions for coding agents and contributors working in `handlab` (Next.js + React + TypeScript + Three.js 3D hand-tracked cursor, with a Rust/WASM 3D software rasterizer in `rust/sw3d`).

## Local Verification Commands

Run the CI verification suite in order before opening or updating a pull request. This mirrors `.github/workflows/ci.yml`, which runs two jobs in parallel on every pull request and push to `main`: `ci` (Node/Next.js) and `rust-wasm` (Rust software rasterizer). Run both suites locally before pushing.

### 1. Node / Next.js checks (`ci` job)

Requires Node.js 22.

```bash
npm ci
npm run audit
npm run lint
npm run typecheck
NODE_ENV=production npm run build
npm test
```

> **Note:** Run `npm run build` before `npm test`. `lib/perf-budget.test.ts` checks `.next/app-build-manifest.json` and only asserts bundle budgets when a production build exists.

Additional local checks:

```bash
# Formatting (Prettier)
npm run format:check
npm run format

# End-to-end smoke suite (Playwright; requires a running server and HANDLAB_HOST_SECRET)
npm run e2e
```

### 2. Rust / WASM checks (`rust-wasm` job)

The software rasterizer lives in `rust/sw3d` and pins its toolchain (`1.99.1`, target `wasm32-unknown-unknown`) in `rust/sw3d/rust-toolchain.toml` so `public/wasm/handlab_sw3d.wasm` is reproducible.

Run formatting, Clippy, unit tests, and build the release WASM binary:

```bash
cd rust/sw3d
cargo fmt --check
cargo clippy -- -D warnings
cargo test
cargo build --target wasm32-unknown-unknown --release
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

> Note: CI compares the raw `cargo build --target wasm32-unknown-unknown --release` output against `public/wasm/handlab_sw3d.wasm` without running `wasm-opt`. If `binaryen` (`wasm-opt`) is installed locally, `scripts/build-wasm.sh` will optimize the binary and its bytes will differ from CI's raw build — copy `rust/sw3d/target/wasm32-unknown-unknown/release/handlab_sw3d.wasm` directly or run without `wasm-opt` on `PATH` so CI parity passes.

## Pre-commit Hooks

- `npm install` automatically activates Husky via the `prepare` script in `package.json`.
- `.husky/pre-commit` runs `npx lint-staged` on staged files:
  - TypeScript/JavaScript (`*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}`): `prettier --write` and `eslint --no-warn-ignored --max-warnings=0`.
  - JSON/CSS/Markdown (`*.{json,css,md}`): `prettier --write`.
- Whenever files under `rust/sw3d/` are staged, `.husky/pre-commit` also runs:
  - `cargo fmt --manifest-path rust/sw3d/Cargo.toml --check`
  - `cargo clippy --manifest-path rust/sw3d/Cargo.toml -- -D warnings`
- Do not bypass hooks or silence ESLint/Clippy warnings.

## Guardrails

- **Ignored & vendored paths**: ESLint (`eslint.config.mjs`) and Prettier (`.prettierignore`) both ignore `public/**`, `.next/**`, `out/**`, `rust/sw3d/target/**`, `.handlab-classroom/**`, and `dogfood-output/**`. Do not format or manually edit vendored binaries/models under `public/`.
- **Pinned Rust toolchain**: Keep `rust/sw3d/rust-toolchain.toml` pinned to `channel = "1.99.1"` and `targets = ["wasm32-unknown-unknown"]` with `components = ["rustfmt", "clippy"]` so `public/wasm/handlab_sw3d.wasm` remains reproducible across machines.
- **Formatting diffs**: Keep formatting-only changes isolated from functional feature commits.
