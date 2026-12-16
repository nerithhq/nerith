#!/usr/bin/env bash
# Seed the Nerith TSLA pool from YOUR wallet, then optionally make one small swap.
# Run:  bash ~/Documents/projek-token/nerith/seed.sh
set -euo pipefail
cd "$(dirname "$0")"
echo "== Nerith: seed the TSLA pool =="
echo "Paste the private key of YOUR wallet on Robinhood Chain (needs TSLA, USDG and a little ETH)."
echo "Nothing is shown while you type. It is used only for these transactions and is not saved."
read -rs -p "Private key: " SEED_KEY; echo
[ -n "$SEED_KEY" ] || { echo "No key, nothing done."; exit 0; }
SEED_KEY="$SEED_KEY" node engine/scripts/seed.mjs
unset SEED_KEY
