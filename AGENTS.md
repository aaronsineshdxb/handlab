# AGENTS.md

Instructions for developers and coding agents working in this repository.

## Prerequisites

- Node.js 22 (matches `.github/workflows/ci.yml`)
- Install dependencies:

```bash
npm ci
```

## Standard CI Checks (`ci` job)

Run these commands locally before pushing changes. Always build before running `npm test` so `lib/perf-budget.test.ts` checks `.next/app-build-manifest.json` instead of skipping bundle-budget assertions:

```bash
npm run lint
npm run typecheck
NODE_ENV=production npm run build
npm test
```

## Playwright E2E Smoke Suite (`e2e` job)

`scripts/e2e/smoke.mjs` runs 23 browser-level assertions across four parts (`camera`, `lessons`, `webgl`, `touch`) in headless Chromium with a fake webcam.

### 1. Install Chromium

```bash
# macOS / standard local setup
npx playwright install chromium

# Ubuntu / Linux (also installs required OS system libraries)
npx playwright install --with-deps chromium
```

### 2. Build and start the production server on port 3100

```bash
NODE_ENV=production npm run build
PORT=3100 npm start
```

Wait until `http://127.0.0.1:3100` responds with HTTP 200.

### 3. Run the E2E suite

In a second terminal (while the server is running):

```bash
# Run all 23 checks (writes screenshots + results.json to a temp dir)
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
