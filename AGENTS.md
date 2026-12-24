# AGENTS.md

Instructions for coding agents and contributors working in `handlab` (Next.js + React + TypeScript + Three.js 3D hand-tracked cursor, with a Rust/WASM 3D software rasterizer in `rust/sw3d`).

## Local Verification Commands

Run the CI verification suite in order before opening or updating a pull request. This mirrors `.github/workflows/ci.yml`:

```bash
npm ci
npm run lint
npm run typecheck
npm run build
npm test
```

> **Note:** Run `npm run build` before `npm test`. `lib/perf-budget.test.ts` checks `.next/app-build-manifest.json` and only asserts bundle budgets when a production build exists.

Additional local checks:

```bash
# Formatting (Prettier)
npm run format:check
npm run format

# End-to-end smoke suite (Playwright)
npm run e2e

# Rust/WASM rasterizer checks (uses pinned toolchain in rust/sw3d/rust-toolchain.toml)
cd rust/sw3d
cargo fmt --check
cargo clippy -- -D warnings
cargo test

# Rebuild vendored WASM binary (only when rust/sw3d source changes)
npm run build:wasm
```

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
