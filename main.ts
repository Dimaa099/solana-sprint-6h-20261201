// Sprint Sniper entrypoint: wires the launch-sniping strategy to the replay driver.
//
// The bot trades 10 SOL of paper money on a 6-hour pump.fun replay. Every trading
// decision lives in strategy.ts; this file only connects it to the harness.
import { runBot } from './vendor/makefun-bot.ts';
import { makeSniper } from './strategy.ts';

const sniper = makeSniper();

await runBot({
  onBatch(state, batch) {
    return sniper.decide(state, batch);
  },
  onDone() {
    console.error(sniper.report());
  },
});
