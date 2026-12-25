#!/usr/bin/env bash
# Run on Linux or in WSL from a checkout with the wasm32 target installed.
set -euo pipefail
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
cd "$(dirname "$0")/.."
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$HOME/omb-target}"
[[ "$(rustc --version)" == "rustc 1.95.0 "* ]] || { echo 'Expected Rust 1.95.0' >&2; exit 1; }
unit() {
  cargo test --locked -q -p omb-core --release -- --nocapture
}
wasm() {
  cargo build --locked -q -p omb-wasm --release --target wasm32-unknown-unknown
  mkdir -p client/public
  cp "$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/omb_wasm.wasm" client/public/omb.wasm
  ls -l client/public/omb.wasm
}
program() {
  [[ "$(solana --version)" == "solana-cli 2.3.0 "* ]] || { echo 'Expected Agave 2.3.0' >&2; exit 1; }
  local deploy="$CARGO_TARGET_DIR/deploy"
  CARGO_TARGET_DIR="$CARGO_TARGET_DIR/sbf" cargo-build-sbf --tools-version v1.54 \
    --manifest-path program/Cargo.toml --sbf-out-dir "$deploy" -- --locked
  solana-keygen pubkey "$deploy/omb_program-keypair.json" > .local-program
  # Stage only the binary. Local validator keys stay outside the checkout.
  mkdir -p target/mainnet
  cp "$deploy/omb_program.so" target/mainnet/omb_program.so
  ls -l "$deploy/omb_program.so"
}
case "${1:-all}" in
  test) unit ;;
  wasm) wasm ;;
  program) program ;;
  all) unit; wasm; program ;;
  *) echo 'Usage: bash scripts/build.sh [test|wasm|program|all]' >&2; exit 2 ;;
esac
