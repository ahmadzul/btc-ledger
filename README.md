[![make.fun BTC Ledger](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/ahmadzul/btc-ledger/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/ahmadzul/btc-ledger/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

# BTC Ledger — a drawdown-guarded trend follower

An entry for the make.fun bounty [BTC Ledger: Trade 14 Assets, Keep the Most
BTC](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4): a
paper-trading bot that starts with 1 BTC and trades ETH, SOL and RAY against BTC on 15-minute
candles, scored on the BTC it finishes with times one minus its worst drawdown.

`main.ts` speaks the `agent-fun/btc-ledger/v1` line protocol on stdin/stdout (Node 22, no
dependencies): one JSON candle in, one decision (`hold`, `buy` or `sell` with a percent of
total holdings) out. It keeps an exact integer replica of the ledger, follows each asset's
trend against its 8/48-candle moving averages with a ±1% hysteresis band, sizes each position
at 30% of total holdings, and runs a portfolio brake that liquidates everything and pauses
for 12 hours if equity falls 3% under its peak. See [STRATEGY.md](STRATEGY.md) for the full
reasoning.

On the practice window (1–4 Dec 2026) it scores **1.0367 BTC** (final 1.0556 BTC, worst
drawdown 1.78%, 7 trades), against 0.6209 BTC for the house momentum baseline.

## Run it

```sh
node main.ts < candles.ndjson > decisions.ndjson
```

## License

MIT — see [LICENSE](LICENSE).
