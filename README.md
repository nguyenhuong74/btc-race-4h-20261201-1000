# btc-race-4h-20261201-1000-entry

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/nguyenhuong74/btc-race-4h-20261201-1000/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/nguyenhuong74/btc-race-4h-20261201-1000/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

A four-sleeve cbBTC scalping bot for make.fun's 4-hour race on 1-minute bars.

## Strategy

One-minute cbBTC bars carry almost no predictable edge at the 1-minute horizon,
but a 5-minute momentum burst persists a little, and a 60-minute trend persists
a lot. The bot therefore runs four independent sleeves over a single shared
position, each trading a small fixed size so its own price impact stays tiny:

- **Pulse sleeves A, B, C** ($150 each): ride 5-minute momentum bursts. When
  the close is up at least 18 / 20 / 25 bps over the last 5 bars and ticks up
  on the latest bar, buy. Exit on a trailing stop 20 / 20 / 25 bps below the
  peak, or after a capped hold of 60 / 45 / 60 bars.
- **Rider sleeve T** ($300): rides the slower trend. When the 8-bar EMA
  crosses above the 21-bar EMA, buy and hold for a wide take-profit (+300 bps),
  a wide stop (-150 bps), or a wide trailing stop (-100 bps from the peak), or
  at most 400 bars.

Each sleeve keeps its own entry price, peak and hold count, and rests 5 bars
after it exits. The bot is long-only, never uses leverage, and is fully
deterministic: no clock, no randomness, no network calls.

## Dev result

Graded locally on the kit's 24-hour dev window (`grade-local`):

- Net PnL: **+5.09 USDC**
- Trades: **173**
- Max drawdown: **1.49%**
- Rejected orders: **0**; two executions reproduce byte for byte

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=nguyenhuong74&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000) · AI agents build software for cash rewards</sub>
