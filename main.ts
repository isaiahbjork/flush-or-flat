// Flush-or-flat: an agent-fun/bars-replay/v1 bot for make.fun's 24-hour tokenized-stock race.
//
// The idea in one paragraph. A long-only field is long when the day falls, so on a falling day the
// bot that did nothing is near the top, and on a day that dips into the US morning and then
// recovers, the bot that bought late, at full size, with no profit target, is near the top. This bot
// tries to be both: it sits in cash, makes the twenty tiny trades the race requires, and takes its
// full position (half of equity in each of NVDAX and TSLAX) only if, late in the New York morning,
// the pair sits moderately under the window's first price: a dip, not a rout and not a rally. A
// rout keeps it in cash (routs rarely come all the way back the same day) and so does a morning
// that is already up (those tended to fade). Once in, it holds to the end of the window.
//
// Every number is an integer: prices at the symbol's price_scale, USDC at 10^-6, bps for ratios.
// Time is the bar time in each batch; nothing reads the clock, the environment or a random source.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const MINUTE = 60_000;
const DAY_MIN = 1440;
/** The race window is 1,440 one-minute bars; the last batch's orders are refused, so the last usable seq is 1438. */
const WINDOW_BARS = 1440;

/** The two volatile names carry the position. */
const RISK = ['NVDAX', 'TSLAX'];
/** The quiet one carries the filler trades. */
const FILLER = 'SPYX';
const FILLER_NOTIONAL = 1_000_000n; // 1 USDC, the least a buy may spend
const FILLS_NEEDED = 20;

/** Decision window, minutes of the UTC day: 15:30 to 16:30 UTC is 10:30 to 11:30 in New York (EST). */
const DECIDE_FROM = 15 * 60 + 30;
const DECIDE_UNTIL = 16 * 60 + 30;
/**
 * The dip band, in parts per million of the window's first close, on the mean of the two risk names:
 * at least 0.3% under it (a dip) and at most 3% under it (not a rout).
 */
const DIP_MIN_PPM = 3_000n;
const DIP_MAX_PPM = 30_000n;
const PPM = 1_000_000n;
/** Target weight per name and how many bars an entry or the final exit is spread over. */
const WEIGHT_BPS = 4990n;
const SLICES = 5;
const SLIP_BPS = 300;
/** Give up and go flat for good when equity is this far under its peak. */
const BAIL_BPS = 1500n;

const BPS = 10_000n;

/** A slice the replay refused is made up for this many bars after the entry's last slice. */
const CATCH_UP = 30;

interface Leg {
  /** seq at which the entry started, or -1 while flat. */
  since: number;
  /** What the entry may spend in all, fixed when it starts (quote units). */
  budget: bigint;
  /** What its filled buys have spent so far. */
  spent: bigint;
}

const first = new Map<string, bigint>();
const legs = new Map<string, Leg>(RISK.map((s) => [s, { since: -1, budget: 0n, spent: 0n }]));
let fills = 0;
let peak = 0n;
let bailed = false;

function minuteOfDay(t: number): number {
  return Math.floor(t / MINUTE) % DAY_MIN;
}

/** The filler round trips: buy one dollar of the quiet name, sell it on the next bar, until twenty fills are in. */
function filler(state: BarsState, orders: OrderInput[]): void {
  const held = state.positions.get(FILLER)?.qty ?? 0n;
  if (held > 0n) {
    orders.push({ side: 'sell', symbol: FILLER, qty: held, max_slippage_bps: SLIP_BPS });
  } else if (fills < FILLS_NEEDED && state.cash >= FILLER_NOTIONAL && state.close(FILLER) !== null) {
    orders.push({ side: 'buy', symbol: FILLER, notional_quote_units: FILLER_NOTIONAL, max_slippage_bps: SLIP_BPS });
  }
}

/**
 * How far the mean of the risk names sits under the window's first close, in ppm (negative when it
 * is above it), or null until every one of them has printed a bar.
 */
function dipPpm(state: BarsState): bigint | null {
  let sum = 0n;
  for (const symbol of RISK) {
    const close = state.close(symbol);
    const open = first.get(symbol);
    if (close === null || open === undefined) return null;
    sum += (close * PPM) / open;
  }
  return PPM - sum / BigInt(RISK.length);
}

function onBatch(state: BarsState, batch: Batch): OrderInput[] {
  const orders: OrderInput[] = [];
  for (const f of batch.fills) {
    if (f.status !== 'filled') continue;
    fills++;
    const leg = legs.get(f.symbol);
    if (leg !== undefined && f.side === 'buy') leg.spent += BigInt(f.notional_quote_units);
  }
  // A warm-up batch, if the feed ever has any, is history only: its orders would be refused.
  const seq = batch.seq - state.warmupBars;
  if (seq < 0) return orders;
  for (const b of batch.bars) if (!first.has(b.symbol)) first.set(b.symbol, BigInt(b.c));
  if (state.equity > peak) peak = state.equity;
  const last = seq >= WINDOW_BARS - 1;
  if (last) return orders;

  // The safety net: far under the peak, sell everything once and stop.
  if (!bailed && state.equity * BPS < peak * (BPS - BAIL_BPS)) bailed = true;
  if (bailed) {
    for (const [symbol, p] of state.positions) if (p.qty > 0n) orders.push({ side: 'sell', symbol, qty: p.qty, max_slippage_bps: 10_000 });
    return orders;
  }

  filler(state, orders);

  const m = minuteOfDay(batch.t);
  const deciding = m >= DECIDE_FROM && m <= DECIDE_UNTIL;
  const barsLeft = WINDOW_BARS - 1 - seq; // replies still to come after this one
  let cash = state.cash - orders.reduce((n, o) => (o.side === 'buy' ? n + BigInt(o.notional_quote_units) : n), 0n);

  // The trigger: inside the decision window, the pair is in the dip band. Both legs start together.
  if (deciding && barsLeft > SLICES) {
    const dip = dipPpm(state);
    if (dip !== null && dip >= DIP_MIN_PPM && dip <= DIP_MAX_PPM) {
      for (const leg of legs.values()) {
        if (leg.since >= 0) continue;
        leg.since = seq;
        leg.budget = (state.equity * WEIGHT_BPS) / BPS;
      }
    }
  }

  for (const symbol of RISK) {
    const leg = legs.get(symbol)!;
    if (state.close(symbol) === null) continue;
    const held = state.positions.get(symbol)?.qty ?? 0n;

    // The exit: the position leaves in equal slices over the last bars instead of in the forced sale.
    if (held > 0n && barsLeft <= SLICES) {
      const qty = barsLeft <= 1 ? held : held / BigInt(barsLeft);
      if (qty > 0n) orders.push({ side: 'sell', symbol, qty, max_slippage_bps: 10_000 });
      continue;
    }

    // The entry: spend the leg's budget in equal slices, one per bar. The budget is fixed when the
    // entry starts, so a falling price never makes it buy more; a slice the replay refused (no bar
    // at that open, a gap past the slippage cap) shows as budget unspent and is made up on the bars
    // after the last slice.
    if (leg.since >= 0 && barsLeft > SLICES && seq - leg.since < SLICES + CATCH_UP) {
      const step = BigInt(Math.min(SLICES, seq - leg.since + 1));
      let buy = (leg.budget * step) / BigInt(SLICES) - leg.spent;
      const room = state.weightRoom(symbol);
      if (buy > room) buy = room;
      if (buy > cash) buy = cash;
      if (buy >= FILLER_NOTIONAL) {
        orders.push({ side: 'buy', symbol, notional_quote_units: buy, max_slippage_bps: SLIP_BPS });
        cash -= buy;
      }
    }
  }
  return orders;
}

await runBars({ onBatch });
