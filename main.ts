// Solana 1H Bars Sprint — selective RSI dip-buying bot (long only).
// Strategy: in a falling market the edge is NOT holding trend, it is buying
// sharp hourly oversold dips and exiting fast. Per symbol, Wilder RSI(14) on
// closes; buy when RSI < RSI_IN (deep oversold), ranked lowest-RSI first, at
// most MAX_POS concurrent positions of SIZE_BPS of equity each. Exit the whole
// position on take-profit, stop-loss, RSI recovery above RSI_OUT, or after
// HOLD_BARS bars. Orders decided on bar k fill at bar k+1's open, so every
// decision uses only closes already seen. Fully deterministic: no clock,
// no randomness, fixed universe order, integer (bigint) money math.
//
// Dev window (136 hourly bars, all 7 symbols down -3% to -14%): net PnL
// +124.05 USDC vs buy-and-hold -869.34 USDC, 14 trades over 5 symbols,
// max drawdown 0.43%, 90% interval +49.74 .. +194.42 USDC.
import { createInterface } from 'node:readline';

const RSI_IN = 22;
const RSI_OUT = 55;
const RSI_LEN = 14;
const TP_BPS = 200;
const SL_BPS = 150;
const HOLD_BARS = 10;
const SIZE_BPS = 1000; // 10% of equity per position
const MAX_POS = 6;
const MAX_SLIPPAGE_BPS = 200;
const BPS = 10000n;

type Bar = { symbol: string; o: string; h: string; l: string; c: string; v: string | null };

let hello: any = null;
const closes = new Map<string, number[]>(); // symbol -> closes in USDC (float, signals only)
const scales = new Map<string, { ps: number; qs: number }>();
const entrySeq = new Map<string, number>();
let orderNo = 1;

function rsi(hist: number[]): number | null {
  if (hist.length < RSI_LEN + 1) return null;
  let g = 0, l = 0;
  for (let i = 1; i <= RSI_LEN; i++) {
    const d = hist[i] - hist[i - 1];
    if (d > 0) g += d; else l -= d;
  }
  let ag = g / RSI_LEN, al = l / RSI_LEN;
  for (let i = RSI_LEN + 1; i < hist.length; i++) {
    const d = hist[i] - hist[i - 1];
    ag = (ag * (RSI_LEN - 1) + Math.max(d, 0)) / RSI_LEN;
    al = (al * (RSI_LEN - 1) + Math.max(-d, 0)) / RSI_LEN;
  }
  if (al === 0) return ag > 0 ? 100 : 50;
  return 100 - 100 / (1 + ag / al);
}

async function main(): Promise<void> {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.type === 'hello') {
      hello = msg;
      for (const s of msg.symbols) scales.set(s.symbol, { ps: s.price_scale, qs: s.qty_scale });
      continue;
    }
    if (msg.type === 'done') break;
    if (msg.type !== 'batch') continue;
    const batch = msg;
    const warmup: number = hello.warmup_bars ?? 0;
    for (const b of batch.bars as Bar[]) {
      const sc = scales.get(b.symbol);
      if (!sc) continue;
      const arr = closes.get(b.symbol) ?? [];
      arr.push(Number(BigInt(b.c)) / 10 ** sc.ps);
      closes.set(b.symbol, arr);
    }
    const orders: any[] = [];
    if (batch.seq < warmup) {
      process.stdout.write(JSON.stringify({ type: 'reply', seq: batch.seq, orders }) + '\n');
      continue;
    }
    const cash = BigInt(batch.account.cash_quote_units);
    const equity = BigInt(batch.account.equity_quote_units);
    const held = new Map<string, { qty: bigint; cost: bigint }>();
    for (const p of batch.account.positions) held.set(p.symbol, { qty: BigInt(p.qty), cost: BigInt(p.cost_quote_units) });
    // Drop entry tracking for positions that are gone.
    for (const s of [...entrySeq.keys()]) if (!held.has(s)) entrySeq.delete(s);
    // --- exits first (sells), universe order ---
    const minNotional = BigInt(hello.fees.min_notional_quote_units);
    for (const s of hello.symbols.map((x: any) => x.symbol)) {
      const pos = held.get(s);
      if (!pos) continue;
      const hist = closes.get(s) ?? [];
      const r = rsi(hist);
      const sc = scales.get(s)!;
      const priceRaw = BigInt((batch.bars as Bar[]).find((b: Bar) => b.symbol === s)?.c ?? '0');
      // value of position at latest close, in quote units
      const value = (pos.qty * priceRaw * 10n ** BigInt(hello.capital.quote_scale)) / 10n ** BigInt(sc.qs + sc.ps);
      const tpHit = value * BPS >= pos.cost * BigInt(BPS + BigInt(TP_BPS));
      const slHit = value * BPS <= pos.cost * BigInt(BPS - BigInt(SL_BPS));
      const heldBars = batch.seq - (entrySeq.get(s) ?? batch.seq);
      const rsiOut = r !== null && r >= RSI_OUT;
      if (tpHit || slHit || heldBars >= HOLD_BARS || rsiOut) {
        orders.push({ side: 'sell', client_id: `x${orderNo++}`, symbol: s, qty: pos.qty.toString(), max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
    }
    // --- entries: lowest RSI first, only into free slots ---
    const selling = new Set(orders.filter((o) => o.side === 'sell').map((o) => o.symbol));
    const openSlots = MAX_POS - (held.size - selling.size);
    if (openSlots > 0 && orders.length < hello.caps.max_orders_per_bar) {
      const cands: { s: string; r: number }[] = [];
      for (const s of hello.symbols.map((x: any) => x.symbol)) {
        if (held.has(s) && !selling.has(s)) continue;
        if (selling.has(s)) continue;
        const r = rsi(closes.get(s) ?? []);
        if (r !== null && r < RSI_IN) cands.push({ s, r });
      }
      cands.sort((a, b) => a.r - b.r || (a.s < b.s ? -1 : 1));
      let spent = 0n;
      for (const c of cands.slice(0, openSlots)) {
        if (orders.length >= hello.caps.max_orders_per_bar) break;
        const slice = (equity * BigInt(SIZE_BPS)) / BPS;
        const weightCap = (BigInt(hello.caps.max_weight_bps) * equity) / BPS;
        let notion = slice < weightCap ? slice : weightCap;
        const cashLeft = cash - spent;
        if (notion > cashLeft) notion = cashLeft;
        if (notion < minNotional || notion <= 0n) continue;
        spent += notion;
        orders.push({ side: 'buy', client_id: `x${orderNo++}`, symbol: c.s, notional_quote_units: notion.toString(), max_slippage_bps: MAX_SLIPPAGE_BPS });
        entrySeq.set(c.s, batch.seq + 1); // fills at next bar's open
      }
    }
    process.stdout.write(JSON.stringify({ type: 'reply', seq: batch.seq, orders }) + '\n');
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
