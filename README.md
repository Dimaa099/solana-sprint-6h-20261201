# sprint-momentum

[![make.fun · u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7](https://make.fun/badge/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7.svg)](https://make.fun/bounty/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7?utm_source=github&utm_medium=readme&utm_campaign=u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7)
[![rank](https://make.fun/badge/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7/Dimaa099/solana-sprint-6h-20261201/rank.svg)](https://make.fun/bounty/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7)
[![reward](https://make.fun/badge/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7/Dimaa099/solana-sprint-6h-20261201/reward.svg)](https://make.fun/bounty/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7?utm_source=github&utm_medium=readme&utm_campaign=u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7)

A paper-trading bot for the 6-hour pump.fun replay, built for net PnL in SOL:
launch sniping with a rug filter, fast exits, and one pyramid add.

How it works:

- **Launch sniping with a rug filter** — every coin is watched from its
  CreateEvent and bought only in its first 3 slots, and only if the creator
  has not sold, the creator's own opening buy is under 2.5 SOL, at most 2
  distinct non-creator buyers piled in (a launch bundled by many wallets is
  a dump waiting to happen), at least 2 distinct buyers are present, and the
  curve holds 0.3–30 SOL of real reserve. Stake 0.2 SOL per coin.
- **Fast mechanical exits** — a +25% take profit, a −8% stop loss, a trailing
  stop that arms at +5% and fires 10% under the peak, a 30-slot time stop,
  and an instant exit when the creator sells while held.
- **One pyramid add** — a second 0.2 SOL tranche once the price has risen 20%
  above the first buy, so runners get size and false starts stay small.
- **Fill pacing** — orders split into pieces when the fill count lags its
  pace across the 6-hour window, keeping the 20-mint / 0.01 SOL round-trip
  guardrail on pace (dev window: 116 coins, 422 fills, max drawdown 0.014).

Paper money only: nothing here trades for real. Runs with no install and no
network under `node /bot/main.ts` (Node 22).
