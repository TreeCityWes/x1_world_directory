#!/usr/bin/env bash
# A fresh disposable ledger for each invocation. Run inside Linux or WSL.
set -euo pipefail
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
cd "$(dirname "$0")/.."
D="${CARGO_TARGET_DIR:-$HOME/omb-target}/deploy"
P="${PORT:-8899}"
[[ "$P" =~ ^[0-9]{4,5}$ && "${TICKS:-64}" =~ ^[0-9]+$ ]] || exit 2
PROGRAM=$(solana-keygen pubkey "$D/omb_program-keypair.json")
if [[ "$PROGRAM" != "$(cat .local-program)" ]]; then
  echo 'Program address differs from the client. Rebuild the program.' >&2
  exit 1
fi
ledger=$(mktemp -d "/tmp/omb-$P-XXXXXXXX")
trap 'rmdir --ignore-fail-on-non-empty "$ledger" 2>/dev/null || true' EXIT
echo "Local validator on 127.0.0.1:$P · disposable ledger $ledger"
# The default 10,000 shreds can prune the opening transactions before the
# browser and history checks finish. Keep the disposable ledger bounded.
solana-test-validator --quiet --ledger "$ledger" --rpc-port "$P" --faucet-port $((P + 1001)) --gossip-port $((P + 2001)) \
  --dynamic-port-range $((P + 2002))-$((P + 2040)) --ticks-per-slot "${TICKS:-64}" --bind-address 127.0.0.1 \
  --limit-ledger-size 250000 --bpf-program "$PROGRAM" "$D/omb_program.so" &
pid=$!
trap 'kill -TERM "$pid" 2>/dev/null || true' TERM INT
wait "$pid" || status=$?
wait "$pid" 2>/dev/null || true
if [[ "$ledger" == /tmp/omb-"$P"-???????? ]]; then
  rm -rf -- "$ledger"
fi
exit "${status:-0}"
