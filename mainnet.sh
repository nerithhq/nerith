#!/usr/bin/env bash
# Nerith: one-shot mainnet launch on Robinhood Chain.
#   1. tops up the Nerith deployer from your wallet (asks for your private key, hidden, and a "yes"; Enter skips)
#      ETH alone is enough to deploy. The keeper reports once the deployer also holds TSLA and USDG.
#      Run this script again any time to top up.
#   2. deploys MarketClock, KedgeOracle, KedgePool (TSLA/USDG)
#   3. verifies them on Sourcify
#   4. the keeper runs on the VPS (systemd nerith-keeper); set NERITH_LOCAL_KEEPER=1 only if the VPS one is stopped
# Run:  bash ~/Documents/projek-token/nerith/mainnet.sh
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$PWD"

echo "== Nerith mainnet launch =="
if [ ! -f "$HOME/.kedge-mainnet/deployer.key" ]; then echo "Missing ~/.kedge-mainnet/deployer.key"; exit 1; fi

echo
echo "Step 1/4  Fund the Nerith deployer (only what is missing: 0.005 ETH, 0.01 TSLA, 4.5 USDG)"
echo "Paste the private key of YOUR wallet on Robinhood Chain, or just press Enter to skip."
echo "Nothing is shown while you type. It is used only for the transfers and is not saved."
read -rs -p "Private key: " FUNDER_KEY; echo
if [ -n "$FUNDER_KEY" ]; then
  FUNDER_KEY="$FUNDER_KEY" node engine/scripts/fund.mjs || true
else
  echo "Skipped funding."
fi
unset FUNDER_KEY

echo
echo "Step 2/4  Deploy contracts"
if [ -f data/deploy-mainnet.json ]; then
  echo "Already deployed (data/deploy-mainnet.json)."
else
  (cd engine && npx hardhat compile --quiet && npx hardhat run scripts/deploy-mainnet.cjs --network rhmain)
fi

echo
echo "Step 3/4  Verify on Sourcify"
(cd engine && node scripts/verify-sourcify.mjs) || echo "Verification failed; rerun: cd engine && node scripts/verify-sourcify.mjs"

echo
echo "Step 4/4  Keeper"
# the keeper runs on the VPS as the systemd service nerith-keeper; never start a second one here
if [ "${NERITH_LOCAL_KEEPER:-0}" = "1" ]; then
  pgrep -f "engine/scripts/reporter.mjs mainnet" >/dev/null || nohup node engine/scripts/reporter.mjs mainnet >> data/keeper-mainnet.out 2>&1 &
  echo "Local keeper started."
else
  echo "Keeper runs on the VPS (systemd: nerith-keeper). Log: /opt/nerith/data/keeper-mainnet.log"
fi

echo
echo "Done. Addresses:"
cat data/deploy-mainnet.json
echo
echo "Explorer: https://robinhoodchain.blockscout.com/address/$(node -e 'console.log(require("./data/deploy-mainnet.json").oracle)')"
