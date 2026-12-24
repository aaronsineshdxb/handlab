# AGENTS.md

Instructions for contributors and coding agents working in this repository.

## Local CI Verification

CI (`.github/workflows/ci.yml`) runs two jobs in parallel on every pull request and push to `main`: `ci` (Node/Next.js) and `rust-wasm` (Rust software rasterizer). Run both suites locally before pushing.

### 1. Node / Next.js checks (`ci` job)

Requires Node.js 22.

```bash
npm ci
npm run lint
npm run typecheck
NODE_ENV=production npm run build
npm test
```

> Note: Always run `npm run build` before `npm test` — `lib/perf-budget.test.ts` checks `.next/app-build-manifest.json` and only asserts when a production build exists.

### 2. Rust / WASM checks (`rust-wasm` job)

The software rasterizer lives in `rust/sw3d` and pins its toolchain (`1.99.1`, target `wasm32-unknown-unknown`) in `rust/sw3d/rust-toolchain.toml` so `public/wasm/handlab_sw3d.wasm` is reproducible.

Run the Rust unit tests and build the release WASM binary:

```bash
cd rust/sw3d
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
