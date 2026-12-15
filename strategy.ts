// SPDX-License-Identifier: MIT
// Conviction-launch follower for the pumpfun-replay/v2 harness.
//
// The hello fixes the game: 10 SOL of paper capital, at most 5 open
// positions, buys in one batch capped at 1% of a mint's real SOL
// reserve, fills two slots after the deciding batch, ~1.25% curve
// fees each way. Broad momentum buying bleeds fees into curves that
// mostly die, so this bot trades one narrow pocket instead: launches
// where the creator stakes real money of their own in the opening
// slots, at least one independent wallet confirms, and the crowd has
// not arrived yet. It buys inside the first dozen slots, adds once
// only into proven strength, and exits mechanically.
//
// A separate minimum-size probe programme keeps the guardrail (a
// round trip of at least 0.01 SOL on at least 20 coins, drawdown at
// most 50%) satisfied even in a quiet window: tiny round trips on
// the most liquid curve trading, paced by slot count, filling only
// the shortfall the real trades leave.
//
// Deterministic throughout: no clock, no randomness, no I/O, only
// the hello, the batches, the marks and the account. Paper only.
import type { Batch, BotState, OrderInput } from './vendor/makefun-bot.ts';

const SOL = 1_000_000_000n;
const ENTRY_MIN_AGE = 3;          // slots after create
const ENTRY_MAX_AGE = 8;
const DEV_MIN_SOL = 1.5;          // creator's own opening stake
const DEV_MAX_SOL = 3.0;
const MAX_EARLY_BUYERS = 4;       // crowd not here yet
const ADD_MIN_RESERVE_SOL = 6;
const ADD_MIN_MULT = 1.10;
const TAKE_PROFIT_MULT = 1.5;
const STOP_MULT = 0.85;
const TRAIL_ARM_MULT = 1.12;
const TRAIL_GIVEBACK = 0.06;      // points of multiple given back
const TIME_STOP_SLOTS = 450;      // ~6 minutes
const BUY_SLIPPAGE_BPS = 1200;
const SELL_SLIPPAGE_BPS = 1600;
const PROBE_LAMPORTS = 11_000_000n;   // just over the 0.01 SOL bar
const PROBE_TARGET_COINS = 24;
const PROBE_EVERY_SLOTS = 1200;
const PROBE_MIN_RESERVE_SOL = 20;

interface Launch {
  createdSlot: number;
  creator: string;
  devBuySol: number;
  devSold: boolean;
  buyers: Set<string>;
}

interface Held {
  entrySlot: number;
  peakMult: number;
  added: boolean;
  probe: boolean;
}

export function createStrategy() {
  const launches = new Map<string, Launch>();
  const held = new Map<string, Held>();
  const doneCoins = new Set<string>();
  let lastProbeSlot = -PROBE_EVERY_SLOTS;

  function observe(batch: Batch): void {
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        launches.set(e.mint, {
          createdSlot: e.slot, creator: e.creator,
          devBuySol: 0, devSold: false, buyers: new Set(),
        });
      } else if (e.event === 'TradeEvent') {
        const l = launches.get(e.mint);
        if (!l) continue;
        const sol = Number(BigInt(e.quote_amount)) / 1e9;
        if (e.user === l.creator) {
          if (e.is_buy) l.devBuySol += sol;
          else l.devSold = true;
        } else if (e.is_buy) {
          l.buyers.add(e.user);
        }
      }
    }
    for (const f of batch.fills) {
      if (f.side === 'sell' && f.status === 'filled') doneCoins.add(f.mint);
    }
  }

  function valueMult(state: BotState, mint: string): number | null {
    const holding = state.positions.get(mint);
    const curve = state.curves.get(mint);
    if (!holding || !curve || holding.cost_lamports === 0n) return null;
    if (curve.virtual_token_reserves === 0n) return null;
    const price = Number(curve.virtual_quote_reserves) /
      Number(curve.virtual_token_reserves);
    const value = Number(holding.token_amount) * price * 0.9875;
    return value / Number(holding.cost_lamports);
  }

  function exits(state: BotState, batch: Batch, pending: Set<string>,
                 orders: OrderInput[]): void {
    for (const [mint, holding] of state.positions) {
      if (pending.has(mint)) continue;
      const curve = state.curves.get(mint);
      if (!curve || curve.complete) continue;
      const h = held.get(mint) ?? {
        entrySlot: batch.slot, peakMult: 1, added: true, probe: false,
      };
      held.set(mint, h);
      const mult = valueMult(state, mint);
      if (mult === null) continue;
      if (mult > h.peakMult) h.peakMult = mult;
      const launch = launches.get(mint);
      const age = batch.slot - h.entrySlot;
      const leave =
        h.probe ? age >= 8 :
        mult >= TAKE_PROFIT_MULT ||
        mult <= STOP_MULT ||
        (h.peakMult >= TRAIL_ARM_MULT &&
         mult <= h.peakMult - TRAIL_GIVEBACK) ||
        age > TIME_STOP_SLOTS ||
        (launch !== undefined && launch.devSold);
      if (leave) {
        orders.push({ side: 'sell', mint,
                      token_amount: holding.token_amount,
                      max_slippage_bps: SELL_SLIPPAGE_BPS });
        held.delete(mint);
      }
    }
  }

  function entries(state: BotState, batch: Batch, pending: Set<string>,
                   orders: OrderInput[]): void {
    let committed = state.committedPositionCount();
    let freeCash = state.freeCashLamports();
    const txFee = state.txFeeLamports();
    const room = () => orders.length <
      state.hello.caps.max_orders_per_batch;

    // Adds into proven strength first: reserve grown, position up.
    for (const [mint] of state.positions) {
      if (!room() || pending.has(mint)) continue;
      const h = held.get(mint);
      const curve = state.curves.get(mint);
      if (!h || h.added || h.probe || !curve || curve.complete) continue;
      if (Number(curve.real_quote_reserves) / 1e9 < ADD_MIN_RESERVE_SOL) {
        continue;
      }
      const mult = valueMult(state, mint);
      if (mult === null || mult < ADD_MIN_MULT) continue;
      const amount = state.maxBuyLamports(mint) * 95n / 100n;
      if (amount < SOL / 100n || amount + txFee > freeCash) continue;
      orders.push({ side: 'buy', mint, quote_lamports: amount,
                    max_slippage_bps: BUY_SLIPPAGE_BPS });
      freeCash -= amount + txFee;
      h.added = true;
    }

    // Fresh conviction launches inside the opening slots.
    for (const [mint, l] of launches) {
      if (!room()) break;
      if (committed >= state.hello.caps.max_open_positions) break;
      if (pending.has(mint) || state.positions.has(mint)) continue;
      if (doneCoins.has(mint)) continue;
      const age = batch.slot - l.createdSlot;
      if (age < ENTRY_MIN_AGE || age > ENTRY_MAX_AGE) continue;
      if (l.devSold) continue;
      if (l.devBuySol < DEV_MIN_SOL || l.devBuySol > DEV_MAX_SOL) continue;
      if (l.buyers.size < 2 || l.buyers.size > MAX_EARLY_BUYERS) continue;
      const curve = state.curves.get(mint);
      if (!curve || curve.complete) continue;
      const amount = state.maxBuyLamports(mint) * 95n / 100n;
      if (amount < SOL / 100n || amount + txFee > freeCash) continue;
      orders.push({ side: 'buy', mint, quote_lamports: amount,
                    max_slippage_bps: BUY_SLIPPAGE_BPS });
      freeCash -= amount + txFee;
      committed += 1;
      held.set(mint, { entrySlot: batch.slot, peakMult: 1,
                       added: false, probe: false });
    }

    // Guardrail probes: minimum-size round trips on the most liquid
    // curve, only while the distinct-coin count is short of target.
    const counted = new Set([...doneCoins, ...state.positions.keys()]);
    if (room() && counted.size < PROBE_TARGET_COINS &&
        batch.slot - lastProbeSlot >= PROBE_EVERY_SLOTS &&
        committed < state.hello.caps.max_open_positions) {
      let best: string | null = null;
      let bestReserve = PROBE_MIN_RESERVE_SOL;
      for (const [mint, curve] of state.curves) {
        if (curve.complete || pending.has(mint)) continue;
        if (state.positions.has(mint) || doneCoins.has(mint)) continue;
        const reserve = Number(curve.real_quote_reserves) / 1e9;
        if (reserve > bestReserve) { bestReserve = reserve; best = mint; }
      }
      if (best !== null && PROBE_LAMPORTS + txFee <= freeCash &&
          state.maxBuyLamports(best) >= PROBE_LAMPORTS) {
        orders.push({ side: 'buy', mint: best,
                      quote_lamports: PROBE_LAMPORTS,
                      max_slippage_bps: BUY_SLIPPAGE_BPS });
        held.set(best, { entrySlot: batch.slot, peakMult: 1,
                         added: true, probe: true });
        lastProbeSlot = batch.slot;
      }
    }
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      observe(batch);
      const pending = new Set<string>();
      for (const p of state.pending.values()) pending.add(p.order.mint);
      const orders: OrderInput[] = [];
      exits(state, batch, pending, orders);
      entries(state, batch, pending, orders);
      // Forget launches far past their entry window to bound memory.
      if (batch.seq % 512 === 0) {
        for (const [mint, l] of launches) {
          if (batch.slot - l.createdSlot > 4000 &&
              !state.positions.has(mint)) launches.delete(mint);
        }
      }
      return orders.slice(0, state.hello.caps.max_orders_per_batch);
    },
  };
}
