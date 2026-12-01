// Sprint Sniper — launch sniping with a rug filter, for the 6-hour Solana sprint.
//
// The idea: the first few slots of a fresh pump.fun coin are where the fast money is
// made and where rugs happen. We only step in when the launch looks honest — the
// creator bought a modest amount themselves, has not sold, and only a couple of other
// wallets have piled in yet. We stake a small fixed amount per coin, take profit
// quickly, cut losses fast, and let a trailing stop ride the rare runner. One pyramid
// add at +20% presses a winner that keeps climbing.
//
// Everything here is deterministic: no clock, no randomness, no environment reads.
// Prices are compared as exact bigint fractions, so the two grading runs agree.

import {
  LAMPORTS_PER_SOL,
  type Batch,
  type BotState,
  type OrderInput,
} from './vendor/makefun-bot.ts';

const SOL = LAMPORTS_PER_SOL;
const STAKE = SOL / 5n; // 0.2 SOL staked on each coin
const MIN_BUY = SOL / 100n; // 0.01 SOL — a smaller buy pays more in fixed tx fees
// than it can earn, and cannot count as a guardrail round trip
const CREATOR_OPEN_MAX = (SOL * 25n) / 10n; // creator's opening buy must stay under 2.5 SOL
const RESERVE_LOW = (SOL * 3n) / 10n; // real reserve must be at least 0.3 SOL
const RESERVE_HIGH = SOL * 30n; // ... and at most 30 SOL
const BUY_AGE_MAX = 3; // only in a coin's first 3 slots after its CreateEvent
const TIME_STOP_SLOTS = 30; // flat after 30 slots in a trade, win or lose
const MAX_OPEN = 5; // harness cap on open positions
const MAX_NEW_BUYS_PER_BATCH = 4; // pace entries across the window instead of dumping in
const MAX_ORDERS_PER_BATCH = 12; // under the harness cap of 16, with room to spare
const BUY_SLIPPAGE_BPS = 500; // 5% on entries — wider lets spike-tops fill, which lose
const SELL_SLIPPAGE_BPS = 2000; // 20% on exits — during a dump an exit must fill now;
 // a rejected exit retries two slots later at a worse price, which is how a
 // -8% stop realises at -11%

// now/base >= p/q, every term a bigint fraction (num/den). Exact, no floats.
function atLeast(nowNum: bigint, nowDen: bigint, baseNum: bigint, baseDen: bigint, p: bigint, q: bigint): boolean {
  return nowNum * baseDen * q >= nowDen * baseNum * p;
}

// now/base <= p/q, every term a bigint fraction (num/den). Exact, no floats.
function atMost(nowNum: bigint, nowDen: bigint, baseNum: bigint, baseDen: bigint, p: bigint, q: bigint): boolean {
  return nowNum * baseDen * q <= nowDen * baseNum * p;
}

// What we remember about one fresh launch, from its CreateEvent and the trades after it.
interface LaunchNote {
  mint: string;
  creator: string;
  createdSlot: number;
  creatorOpeningBuy: bigint | null; // SOL of the creator's first buy, null until they buy
  creatorSold: boolean;
  buyers: Set<string>; // every distinct wallet that bought, creator included
  outsiders: Set<string>; // distinct non-creator buyers
  complete: boolean;
  diagStage: string; // last entry filter this launch reached, for the stderr funnel report
  diagTallied: boolean;
}

// One open trade: the slot the first buy was decided on, the best price seen since,
// and whether the pyramid add has already been sent.
interface OpenTrade {
  mint: string;
  firstBuySlot: number;
  peakNum: bigint; // virtual quote reserves at the peak price
  peakDen: bigint; // virtual token reserves at the peak price
  pyramidSent: boolean;
}

export class SprintSniper {
  readonly #notes = new Map<string, LaunchNote>();
  readonly #trades = new Map<string, OpenTrade>();
  readonly #funnel = new Map<string, number>();
  readonly #exitReasons = new Map<string, number>();
  #notesCreated = 0;
  #buysSent = 0;
  #sellFills = 0;
  #batches = 0;
  #firstSlot = -1;
  #lastSlot = -1;
  #maxCommitted = 0;
  #maxPositions = 0;
  #batchesWithPositions = 0;
  #tradesCreated = 0;
  #exitIterated = 0;
  #exitNoCurve = 0;
  #exitComplete = 0;
  #exitZeroReserves = 0;
  #exitSelling = 0;
  #exitZeroTokens = 0;
  #exitEvaluated = 0;
  readonly #rejectReasons = new Map<string, number>();
  readonly #exitRetSum = new Map<string, number>();
  readonly #exitRetCount = new Map<string, number>();

  // Diagnostic only (floats, never used for decisions): the return at the moment
  // an exit is sent, bucketed by exit reason, to see which exits lose money.
  #noteExitReturn(reason: string, nowNum: bigint, nowDen: bigint, cost: bigint, tokens: bigint): void {
    const ret = (Number(nowNum) * Number(tokens)) / (Number(nowDen) * Number(cost)) - 1;
    this.#exitRetSum.set(reason, (this.#exitRetSum.get(reason) ?? 0) + ret);
    this.#exitRetCount.set(reason, (this.#exitRetCount.get(reason) ?? 0) + 1);
  }

  decide(state: BotState, batch: Batch): OrderInput[] {
    this.#batches += 1;
    if (this.#firstSlot < 0) this.#firstSlot = batch.slot;
    this.#lastSlot = batch.slot;
    const committed = state.committedPositionCount();
    if (committed > this.#maxCommitted) this.#maxCommitted = committed;
    if (state.positions.size > this.#maxPositions) this.#maxPositions = state.positions.size;
    if (state.positions.size > 0) this.#batchesWithPositions += 1;
    this.#absorbFills(state, batch);
    this.#absorbEvents(batch);
    this.#reconcile(state);
    const orders: OrderInput[] = [];
    orders.push(...this.#planExits(state, batch));
    orders.push(...this.#planEntries(state, batch));
    return orders.slice(0, MAX_ORDERS_PER_BATCH);
  }

  // One-line funnel summary for stderr: where launches drop out of the entry filter.
  report(): string {
    const parts: string[] = [
      `notes=${this.#notesCreated}`,
      `buys=${this.#buysSent}`,
      `sellFills=${this.#sellFills}`,
      `batches=${this.#batches}`,
      `slots=${this.#firstSlot}..${this.#lastSlot}`,
      `maxCommitted=${this.#maxCommitted}`,
      `maxPositions=${this.#maxPositions}`,
      `batchesWithPositions=${this.#batchesWithPositions}`,
      `tradesCreated=${this.#tradesCreated}`,
      `exitIterated=${this.#exitIterated}`,
      `exitNoCurve=${this.#exitNoCurve}`,
      `exitComplete=${this.#exitComplete}`,
      `exitZeroReserves=${this.#exitZeroReserves}`,
      `exitSelling=${this.#exitSelling}`,
      `exitZeroTokens=${this.#exitZeroTokens}`,
      `exitEvaluated=${this.#exitEvaluated}`,
    ];
    for (const [reason, count] of this.#rejectReasons) parts.push(`reject:${reason}=${count}`);
    for (const [reason, sum] of this.#exitRetSum) {
      const n = this.#exitRetCount.get(reason) ?? 1;
      parts.push(`ret:${reason}=${(sum / n).toFixed(4)}x${n}`);
    }
    for (const [stage, count] of this.#funnel) parts.push(`${stage}=${count}`);
    for (const [reason, count] of this.#exitReasons) parts.push(`exit:${reason}=${count}`);
    const line = `sprint-sniper funnel: ${parts.join(' ')}`;
    return line;
  }

  // Record the buys that filled so we can manage them; sells are handled by reconcile.
  #absorbFills(state: BotState, batch: Batch): void {
    for (const fill of batch.fills) {
      if (fill.status === 'rejected') {
        const key = `${fill.side}:${fill.reason ?? 'unknown'}`;
        this.#rejectReasons.set(key, (this.#rejectReasons.get(key) ?? 0) + 1);
      }
      if (fill.status !== 'filled') continue;
      if (fill.side === 'sell') this.#sellFills += 1;
      if (fill.side !== 'buy') continue;
      const existing = this.#trades.get(fill.mint);
      if (existing !== undefined) continue;
      const curve = state.curves.get(fill.mint);
      if (curve === undefined || curve.virtual_token_reserves === 0n) continue;
      this.#tradesCreated += 1;
      this.#trades.set(fill.mint, {
        mint: fill.mint,
        firstBuySlot: fill.decided_slot,
        peakNum: curve.virtual_quote_reserves,
        peakDen: curve.virtual_token_reserves,
        pyramidSent: false,
      });
    }
  }

  // Fold this batch's chain events into the launch notes.
  #absorbEvents(batch: Batch): void {
    for (const event of batch.events) {
      if (event.event === 'CreateEvent') {
        if (this.#notes.has(event.mint)) continue;
        this.#notesCreated += 1;
        this.#notes.set(event.mint, {
          mint: event.mint,
          creator: event.creator,
          createdSlot: event.slot,
          creatorOpeningBuy: null,
          creatorSold: false,
          buyers: new Set<string>(),
          outsiders: new Set<string>(),
          complete: false,
          diagStage: 'created',
          diagTallied: false,
        });
        continue;
      }
      if (event.event === 'TradeEvent') {
        const note = this.#notes.get(event.mint);
        if (note === undefined) continue;
        if (event.user === note.creator) {
          if (event.is_buy) {
            if (note.creatorOpeningBuy === null) note.creatorOpeningBuy = BigInt(event.sol_amount);
            note.buyers.add(event.user);
          } else {
            note.creatorSold = true;
          }
        } else if (event.is_buy) {
          note.outsiders.add(event.user);
          note.buyers.add(event.user);
        }
        continue;
      }
      // CompleteEvent: the curve is done; never enter it again.
      const note = this.#notes.get(event.mint);
      if (note !== undefined) note.complete = true;
    }
  }

  // Drop trade records for mints we no longer hold (sold, flattened, or written off).
  #reconcile(state: BotState): void {
    for (const mint of [...this.#trades.keys()]) {
      if (!state.positions.has(mint)) this.#trades.delete(mint);
    }
  }

  // Mints with a sell already in flight, so we never stack two exits on one coin.
  #pendingSellMints(state: BotState): Set<string> {
    const mints = new Set<string>();
    for (const pending of state.pending.values()) {
      if (pending.order.side === 'sell') mints.add(pending.order.mint);
    }
    return mints;
  }

  // Mints with a buy already in flight, so we never double-enter one coin.
  #pendingBuyMints(state: BotState): Set<string> {
    const mints = new Set<string>();
    for (const pending of state.pending.values()) {
      if (pending.order.side === 'buy') mints.add(pending.order.mint);
    }
    return mints;
  }

  // Exits for every open position, plus one pyramid add on a winner that keeps climbing.
  #planExits(state: BotState, batch: Batch): OrderInput[] {
    const orders: OrderInput[] = [];
    const selling = this.#pendingSellMints(state);
    // Positions are keyed by mint: the Holding itself carries no mint field.
    for (const [mint, holding] of state.positions.entries()) {
      this.#exitIterated += 1;
      const curve = state.curves.get(mint);
      if (curve === undefined) {
        this.#exitNoCurve += 1;
        continue;
      }
      if (curve.complete) {
        this.#exitComplete += 1;
        continue;
      }
      if (curve.virtual_token_reserves === 0n) {
        this.#exitZeroReserves += 1;
        continue;
      }
      if (selling.has(mint)) {
        this.#exitSelling += 1;
        continue;
      }
      const tokens = BigInt(holding.token_amount);
      const cost = BigInt(holding.cost_lamports);
      if (tokens === 0n || cost === 0n) {
        this.#exitZeroTokens += 1;
        continue;
      }
      this.#exitEvaluated += 1;
      const nowNum = curve.virtual_quote_reserves;
      const nowDen = curve.virtual_token_reserves;

      let trade = this.#trades.get(mint);
      if (trade === undefined) {
        trade = {
          mint,
          firstBuySlot: batch.slot,
          peakNum: nowNum,
          peakDen: nowDen,
          pyramidSent: false,
        };
        this.#trades.set(mint, trade);
      }

      // Keep the peak current: the best price since we entered.
      if (nowNum * trade.peakDen > trade.peakNum * nowDen) {
        trade.peakNum = nowNum;
        trade.peakDen = nowDen;
      }

      const note = this.#notes.get(mint);
      const sellAll = (reason: string): void => {
        this.#exitReasons.set(reason, (this.#exitReasons.get(reason) ?? 0) + 1);
        this.#noteExitReturn(reason, nowNum, nowDen, cost, tokens);
        orders.push({
          side: 'sell',
          mint,
          token_amount: holding.token_amount,
          max_slippage_bps: SELL_SLIPPAGE_BPS,
        });
      };

      // The creator dumping is the rug signal: leave at once, whatever the price.
      if (note !== undefined && note.creatorSold) {
        sellAll('creatorSold');
        continue;
      }
      // No fixed take-profit leg: banking a quarter, then an eighth, at +20%
      // each scored worse than letting the whole position ride — the trailing
      // stop below captures more of each runner than any leg banked early.
      // So the trailing stop is the profit exit; the stop loss, time stop and
      // creator-sell exit handle the downside.
      // Stop loss at -8% under the average cost.
      if (atMost(nowNum, nowDen, cost, tokens, 92n, 100n)) {
        sellAll('stopLoss');
        continue;
      }
      // Trailing stop: once the peak is +5% or better, exit 10% under that peak.
      if (
        atLeast(trade.peakNum, trade.peakDen, cost, tokens, 21n, 20n) &&
        atMost(nowNum, nowDen, trade.peakNum, trade.peakDen, 9n, 10n)
      ) {
        sellAll('trailing');
        continue;
      }
      // Time stop: flat after 30 slots, win or lose.
      if (batch.slot - trade.firstBuySlot >= TIME_STOP_SLOTS) {
        sellAll('timeStop');
        continue;
      }

      // Pyramid: one extra stake once the price is +20% over the first buy.
      // The stake is capped at 1% of the real reserve, so the add is usually small.
      if (!trade.pyramidSent && atLeast(nowNum, nowDen, cost, tokens, 6n, 5n)) {
        const cap = state.maxBuyLamports(mint);
        const size = cap < STAKE ? cap : STAKE;
        if (size >= MIN_BUY && state.freeCashLamports() >= size + state.txFeeLamports()) {
          trade.pyramidSent = true;
          orders.push({
            side: 'buy',
            mint,
            quote_lamports: size,
            max_slippage_bps: BUY_SLIPPAGE_BPS,
          });
        }
      }
    }
    return orders;
  }

  // Fresh entries: only young, honest-looking launches that pass every filter.
  // Each launch is tallied once into the funnel at the stage it reached when its
  // buy window closed (or when a buy was sent for it).
  #planEntries(state: BotState, batch: Batch): OrderInput[] {
    const orders: OrderInput[] = [];
    const buying = this.#pendingBuyMints(state);
    let sent = 0;
    let reserved = 0n;
    const tally = (note: LaunchNote, stage: string): void => {
      if (note.diagTallied) return;
      note.diagTallied = true;
      this.#funnel.set(stage, (this.#funnel.get(stage) ?? 0) + 1);
    };
    for (const note of this.#notes.values()) {
      if (note.complete) {
        tally(note, note.diagStage);
        continue;
      }
      const age = batch.slot - note.createdSlot;
      if (age < 0 || age > BUY_AGE_MAX) {
        if (age > BUY_AGE_MAX) tally(note, note.diagStage);
        continue;
      }
      if (note.creatorSold) {
        note.diagStage = 'creatorSold';
        continue;
      }
      if (note.creatorOpeningBuy === null) {
        note.diagStage = 'creatorBuyNull';
        continue;
      }
      if (note.creatorOpeningBuy >= CREATOR_OPEN_MAX) {
        note.diagStage = 'creatorBuyBig';
        continue;
      }
      if (note.outsiders.size > 2) {
        note.diagStage = 'outsiders';
        continue;
      }
      if (note.buyers.size < 2) {
        note.diagStage = 'buyers';
        continue;
      }
      const curve = state.curves.get(note.mint);
      if (curve === undefined || curve.complete) {
        note.diagStage = 'noCurve';
        continue;
      }
      const reserve = curve.real_quote_reserves;
      if (reserve < RESERVE_LOW || reserve > RESERVE_HIGH) {
        note.diagStage = 'reserve';
        continue;
      }
      // Rug filter: the creator must not dominate the early reserve. When the
      // creator's own opening buy is most of the money in, they hold most of
      // the supply and can dump it on everyone else — those are the coins
      // that end in a creator-sell exit at a loss. Require outsiders to have
      // put in at least as much as the creator before we step in.
      if (note.creatorOpeningBuy !== null && note.creatorOpeningBuy * 2n > reserve) {
        note.diagStage = 'creatorShare';
        continue;
      }
      if (state.positions.has(note.mint) || this.#trades.has(note.mint)) {
        note.diagStage = 'held';
        continue;
      }
      if (buying.has(note.mint)) {
        note.diagStage = 'pendingBuy';
        continue;
      }
      if (state.committedPositionCount() >= MAX_OPEN) {
        note.diagStage = 'maxOpen';
        continue;
      }
      const cap = state.maxBuyLamports(note.mint);
      const size = cap < STAKE ? cap : STAKE;
      if (size < MIN_BUY) {
        note.diagStage = 'cap';
        continue;
      }
      const need = size + state.txFeeLamports();
      if (state.freeCashLamports() - reserved < need) {
        note.diagStage = 'cash';
        continue;
      }
      if (sent >= MAX_NEW_BUYS_PER_BATCH) {
        note.diagStage = 'paced';
        continue;
      }
      reserved += need;
      sent += 1;
      this.#buysSent += 1;
      tally(note, 'bought');
      orders.push({
        side: 'buy',
        mint: note.mint,
        quote_lamports: size,
        max_slippage_bps: BUY_SLIPPAGE_BPS,
      });
    }
    return orders;
  }
}

export function makeSniper(): SprintSniper {
  return new SprintSniper();
}
