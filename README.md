[![make.fun · u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7](https://make.fun/badge/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7.svg)](https://make.fun/bounty/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7?utm_source=github&utm_medium=readme&utm_campaign=u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7)
[![rank](https://make.fun/badge/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7/Dimaa099/solana-sprint-6h-20261201/rank.svg)](https://make.fun/bounty/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7)
[![reward](https://make.fun/badge/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7/Dimaa099/solana-sprint-6h-20261201/reward.svg)](https://make.fun/bounty/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7?utm_source=github&utm_medium=readme&utm_campaign=u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7)

# Sprint Sniper

A paper-trading bot for the "$2 Sprint: 6-Hour Solana Memecoin Paper-Trading Bot" bounty. It snipes fresh pump.fun launches in their first 3 slots, but only when the launch looks honest: the creator bought a modest amount themselves, has not sold, and at most two other wallets have piled in. Each coin gets a 0.2 SOL stake.

Exits: take profit at +25%, stop loss at -8%, a trailing stop that arms at +5% and fires 10% under the peak, a 30-slot time stop, and an instant exit when the creator sells. One pyramid add of 0.2 SOL at +20% presses a winner that keeps climbing.

Nothing is traded for real — all 10 SOL is paper money on a replay of Solana chain data. The entrypoint is `main.ts`; the strategy is `strategy.ts`; the replay driver is vendored at `vendor/makefun-bot.ts`.
