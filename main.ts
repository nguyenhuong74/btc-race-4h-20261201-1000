// Pulse + Rider: a four-sleeve cbBTC scalping bot for the make.fun 4-hour race.
//
// Idea: one-minute cbBTC bars carry almost no predictable edge at the 1-minute
// horizon, but a 5-minute momentum burst does persist a little, and a 60-minute
// trend persists a lot. So the bot runs four independent sleeves over a single
// shared position, each sleeve trading a small fixed size so its own price
// impact stays tiny:
//
//   - Three "pulse" sleeves ride 5-minute momentum bursts: when the close jumps
//     by at least N bps over the last 5 bars and ticks up, buy $150; exit on a
//     trailing stop a few bps below the peak, or after a capped hold.
//   - One "rider" sleeve rides the slower trend: when the 8-bar EMA crosses
//     above the 21-bar EMA, buy $300 and hold for a wide take-profit, a wide
//     stop, or a wide trailing stop.
//
// Each sleeve keeps its own entry, peak and hold count, and rests 5 bars after
// it exits. Everything is deterministic: no clock, no randomness, no network.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const MAX_SLIPPAGE_BPS = 150;
const COOLDOWN_BARS = 5;

const MICRO_PER_USDC = 1_000_000n;

interface SleeveConfig {
  name: string;
  kind: 'pulse' | 'rider';
  sizeMicro: bigint;
  burstBps: number;
  trailBps: number;
  maxHold: number;
  takeProfitBps: number;
  stopLossBps: number;
}

const SLEEVES: SleeveConfig[] = [
  { name: 'A', kind: 'pulse', sizeMicro: 150n * MICRO_PER_USDC, burstBps: 18, trailBps: 20, maxHold: 60, takeProfitBps: 0, stopLossBps: 0 },
  { name: 'B', kind: 'pulse', sizeMicro: 150n * MICRO_PER_USDC, burstBps: 20, trailBps: 20, maxHold: 45, takeProfitBps: 0, stopLossBps: 0 },
  { name: 'C', kind: 'pulse', sizeMicro: 150n * MICRO_PER_USDC, burstBps: 25, trailBps: 25, maxHold: 60, takeProfitBps: 0, stopLossBps: 0 },
  { name: 'T', kind: 'rider', sizeMicro: 300n * MICRO_PER_USDC, burstBps: 0, trailBps: 100, maxHold: 400, takeProfitBps: 300, stopLossBps: 150 },
];

interface SleeveState {
  cfg: SleeveConfig;
  qty: bigint;
  entry: bigint;
  peak: bigint;
  hold: number;
  cool: number;
  counter: number;
}

const sleeves: SleeveState[] = SLEEVES.map((cfg) => ({
  cfg,
  qty: 0n,
  entry: 0n,
  peak: 0n,
  hold: 0,
  cool: 0,
  counter: 0,
}));

// Price history (raw integer closes) and the two EMAs, kept as plain numbers:
// raw prices are below 2^53, so the EMA arithmetic is exact and deterministic.
const closes: bigint[] = [];
let emaFast = 0;
let emaSlow = 0;
let prevEmaFast = 0;
let prevEmaSlow = 0;

function bpsChange(now: bigint, then: bigint): bigint {
  return ((now - then) * 10_000n) / then;
}

// A pulse sleeve buys a 5-minute momentum burst: the close is up at least
// burstBps over the last 5 bars and ticked up on the latest bar.
function pulseBuySignal(sleeve: SleeveState, close: bigint): boolean {
  if (closes.length < 6) return false;
  const fiveAgo = closes[closes.length - 6]!;
  const prevClose = closes[closes.length - 2]!;
  return bpsChange(close, fiveAgo) >= BigInt(sleeve.cfg.burstBps) && close > prevClose;
}

// A rider sleeve buys only on a fresh fast-over-slow EMA cross.
function riderBuySignal(): boolean {
  if (closes.length < 22) return false;
  return emaFast > emaSlow && prevEmaFast <= prevEmaSlow;
}

function buySignal(sleeve: SleeveState, close: bigint): boolean {
  if (sleeve.qty > 0n || sleeve.cool > 0) return false;
  return sleeve.cfg.kind === 'pulse' ? pulseBuySignal(sleeve, close) : riderBuySignal();
}

// A pulse sleeve sells on its trailing stop (bps below its peak) or when its
// hold cap runs out. A rider sleeve adds a wide take-profit and stop-loss.
function sellSignal(sleeve: SleeveState, close: bigint): boolean {
  if (sleeve.qty === 0n) return false;
  if (sleeve.hold >= sleeve.cfg.maxHold) return true;
  if (bpsChange(close, sleeve.peak) <= BigInt(-sleeve.cfg.trailBps)) return true;
  if (sleeve.cfg.kind === 'rider') {
    const pnl = bpsChange(close, sleeve.entry);
    if (pnl >= BigInt(sleeve.cfg.takeProfitBps)) return true;
    if (pnl <= BigInt(-sleeve.cfg.stopLossBps)) return true;
  }
  return false;
}

await runBars({
  onBatch(state: BarsState, batch: Batch) {
    // 1. Fold in the fills of the orders decided on the previous batch.
    // A client id starts with its sleeve's letter, so each fill lands on the
    // sleeve that sent it.
    for (const fill of batch.fills) {
      if (fill.status !== 'filled') continue;
      const sleeve = sleeves.find((s) => fill.client_id.startsWith(s.cfg.name));
      if (sleeve === undefined) continue;
      if (fill.side === 'buy') {
        sleeve.qty += BigInt(fill.qty);
        sleeve.entry = BigInt(fill.price);
        sleeve.peak = BigInt(fill.price);
        sleeve.hold = 0;
      } else {
        sleeve.qty = 0n;
        sleeve.entry = 0n;
        sleeve.peak = 0n;
        sleeve.hold = 0;
        sleeve.cool = COOLDOWN_BARS;
      }
    }

    // 2. Take this batch's bar, if the symbol traded this minute.
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return [];
    const close = BigInt(bar.c);
    const high = BigInt(bar.h);

    // 3. Update history, EMAs and per-sleeve counters.
    prevEmaFast = emaFast;
    prevEmaSlow = emaSlow;
    const closeNum = Number(close);
    if (closes.length === 0) {
      emaFast = closeNum;
      emaSlow = closeNum;
      prevEmaFast = closeNum;
      prevEmaSlow = closeNum;
    } else {
      emaFast = closeNum * (2 / 9) + emaFast * (7 / 9);
      emaSlow = closeNum * (2 / 22) + emaSlow * (20 / 22);
    }
    closes.push(close);
    for (const sleeve of sleeves) {
      if (sleeve.qty > 0n) {
        sleeve.hold += 1;
        if (high > sleeve.peak) sleeve.peak = high;
      } else if (sleeve.cool > 0) {
        sleeve.cool -= 1;
      }
    }

    if (state.warmingUp) return [];

    // 4. Decide orders. Sells empty their sleeve; buys spend at most the cash
    // left after the buys already planned in this same reply.
    const orders: OrderInput[] = [];
    let cashLeft = state.cash;
    for (const sleeve of sleeves) {
      if (sleeve.qty > 0n && sellSignal(sleeve, close)) {
        sleeve.counter += 1;
        orders.push({
          side: 'sell',
          symbol: SYMBOL,
          qty: sleeve.qty,
          max_slippage_bps: MAX_SLIPPAGE_BPS,
          client_id: `${sleeve.cfg.name}s${sleeve.counter}`,
        });
      }
    }
    for (const sleeve of sleeves) {
      if (buySignal(sleeve, close) && cashLeft >= sleeve.cfg.sizeMicro) {
        const spend = sleeve.cfg.sizeMicro <= cashLeft ? sleeve.cfg.sizeMicro : cashLeft;
        cashLeft -= spend;
        sleeve.counter += 1;
        orders.push({
          side: 'buy',
          symbol: SYMBOL,
          notional_quote_units: spend,
          max_slippage_bps: MAX_SLIPPAGE_BPS,
          client_id: `${sleeve.cfg.name}b${sleeve.counter}`,
        });
      }
    }
    return orders;
  },
});
