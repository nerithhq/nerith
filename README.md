# Nerith

The weekend anchor for tokenized stocks on Robinhood Chain. Live at [nerith.xyz](https://nerith.xyz) · [x.com/nerithhq](https://x.com/nerithhq).

When the exchange closes, stock pools keep quoting Friday's price while the real price keeps trading on Hyperliquid HIP-3 perps. Nerith brings that price on-chain through a report-and-challenge oracle, and the pool's fee reads it: a trade that closes a gap the anchor already shows pays most of that gap.

## Mainnet (Robinhood Chain, chain id 4663)

| Contract | Address |
|---|---|
| MarketClock | [`0x1E553e983b88C82230495Ce7339BEB2A99739793`](https://robinhoodchain.blockscout.com/address/0x1E553e983b88C82230495Ce7339BEB2A99739793) |
| KedgeOracle (TSLA/USDG) | [`0x99021Da57717fFB6189ABF1723Ee199dBe79FD02`](https://robinhoodchain.blockscout.com/address/0x99021Da57717fFB6189ABF1723Ee199dBe79FD02) |
| KedgePool (TSLA/USDG) | [`0x1F304266b782D6E96727B742722bb3fd4F8FCf6b`](https://robinhoodchain.blockscout.com/address/0x1F304266b782D6E96727B742722bb3fd4F8FCf6b) |

All three are source-verified on Sourcify (exact match). They keep the working name Kedge in their contract names, because renaming the source would break the verified match. Assets: official Robinhood TSLA [`0x322F…3b2d`](https://robinhoodchain.blockscout.com/address/0x322F0929c4625eD5bAd873c95208D54E1c003b2d) and USDG [`0x5fc5…d168`](https://robinhoodchain.blockscout.com/address/0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168).

## Engine (`engine/contracts`)

| Contract | Job |
|---|---|
| `MarketClock` | NYSE sessions as open/close timestamps, append only. `state(t)` = OPEN, OVERNIGHT or WEEKEND. |
| `KedgeOracle` | Reporter locks stock + USDG at their price. A challenger trades against the bundle at that price and posts a bundle 1.5× bigger at theirs, paying the displaced reporter 0.1%. 15 minutes untouched → anchor. Tracks hourly σ of anchors. |
| `KedgePool` | x·y=k stock/USDG. Fee = 0.30% + 75% of the gap (only toward the anchor) + σ·√hours since the anchor while closed; +3% if the anchor is over 3h old; cap 50%. 10% of each fee funds reporter rewards. |

## Run

```bash
cd engine && npx hardhat test                     # 12 tests
node engine/backtest.mjs                          # real data -> data/backtest.json
node engine/scripts/sessions.mjs                  # NYSE calendar -> data/sessions.json
node src/server.mjs                               # site + desk on http://localhost:5950
node engine/scripts/reporter.mjs mainnet          # keeper: report, challenge, settle
```

Local demo chain: `npx hardhat node --port 8546`, then `scripts/deploy-local.cjs`, `reporter.mjs local` and `scripts/bad-report.cjs` (a wrong report gets challenged and loses).

## Backtest

`engine/backtest.mjs`: $1M constant-product pool per stock, arbitraged every closed hour to the basis-adjusted perps price and then to the real Monday open. Flat 0.30% versus the Nerith fee with an anchor one hour old. Spot from Yahoo Finance, perps from Hyperliquid. Results in `data/backtest.json`.

## Limits

- The pool holds no liquidity yet, and the report bundle is 0.01 TSLA, so the anchor is cheap to move until both grow.
- The keeper reports every two hours, only while NYSE is closed.
- 2027 holidays in `sessions.mjs` follow NYSE rules; check them against nyse.com before appending.
- Not audited. Nothing here is investment advice.
