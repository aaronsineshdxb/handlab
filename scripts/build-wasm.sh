#!/usr/bin/env bash
set -euo pipefail

OPTIMIZE=0
for arg in "$@"; do
  case "$arg" in
    --optimize)
      OPTIMIZE=1
      ;;
    -h|--help)
      echo "Usage: $(basename "$0") [--optimize]"
      echo "  --optimize  Run wasm-opt -O3 --enable-bulk-memory on the output (breaks CI parity; for local benchmarking only)."
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      echo "Usage: $(basename "$0") [--optimize]" >&2
      exit 1
      ;;
  esac
done

if [ "$OPTIMIZE" -eq 1 ] && ! command -v wasm-opt >/dev/null 2>&1; then
  echo "Error: --optimize requested, but 'wasm-opt' was not found on PATH." >&2
  exit 1
fi

cd "$(dirname "$0")/../rust/sw3d"
cargo test --locked
cargo build --locked --target wasm32-unknown-unknown --release
cp target/wasm32-unknown-unknown/release/handlab_sw3d.wasm ../../public/wasm/handlab_sw3d.wasm

if [ "$OPTIMIZE" -eq 1 ]; then
  echo "Warning: running wasm-opt (--optimize). Output will NOT match CI parity and should not be committed." >&2
  wasm-opt -O3 --enable-bulk-memory ../../public/wasm/handlab_sw3d.wasm -o ../../public/wasm/handlab_sw3d.wasm
fi

ls -lh ../../public/wasm/handlab_sw3d.wasm
