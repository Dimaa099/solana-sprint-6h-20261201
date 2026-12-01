// Sprint Sniper — 6-Hour Solana Memecoin Paper-Trading Bot.
//
// Entrypoint: the grader runs `node /bot/main.ts` on Node 22. The strategy
// lives in strategy.ts (launch sniping with a rug filter, fast exits, one
// pyramid add into strength, and order splitting that keeps the 20-mint
// round-trip bar on pace). The SDK shim is vendored beside it in
// vendor/makefun-bot.ts, a byte-identical copy of the kit's sdk/ts/makefun-bot.ts,
// so the entry runs with no install and no network, exactly as the competition
// requires. Paper money only: nothing here trades for real.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
