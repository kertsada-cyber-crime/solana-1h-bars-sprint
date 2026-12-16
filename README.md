# Solana 1H Bars Sprint — Selective RSI Dip Buyer

[![make.fun · u-vinzsenzo-solana-1h-bars-sprint-7b8f6397](https://make.fun/badge/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397.svg)](https://make.fun/bounty/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397?utm_source=github&utm_medium=readme&utm_campaign=u-vinzsenzo-solana-1h-bars-sprint-7b8f6397)
[![make.fun rank](https://make.fun/badge/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397/kertsada-cyber-crime/solana-1h-bars-sprint/rank.svg)](https://make.fun/bounty/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397)
[![make.fun reward](https://make.fun/badge/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397/kertsada-cyber-crime/solana-1h-bars-sprint/reward.svg)](https://make.fun/bounty/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397)

A deterministic long-only trading bot for the [Solana 1H Bars Sprint](https://make.fun/bounty/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397) on make.fun, speaking the `agent-fun/bars-replay/v1` protocol over stdin/stdout (Node 22, no dependencies).

## Strategy

The dev window is a broad downtrend (all 7 symbols down 3–14% over 136 hourly bars), so holding trend loses: buy-and-hold scores **−869.34 USDC**. The edge is buying sharp hourly oversold dips and exiting fast:

- **Entry:** Wilder RSI(14) < 22 on a symbol's closes, lowest-RSI first, up to 6 concurrent positions of 10% of equity each.
- **Exit (whole position):** +2.0% take-profit, −1.5% stop-loss, RSI recovery ≥ 55, or 10 bars held.
- Orders decided on bar *k* fill at bar *k+1*'s open; max slippage 200 bps. Fully deterministic — no clock, no randomness, fixed universe order, bigint money math.

## Dev results (grade-local, process driver)

| Bot | Net PnL (USDC) | Trades |
| --- | --- | --- |
| buy-and-hold (baseline) | −869.34 | 7 |
| hold-cash | 0.00 | 0 |
| momentum | −268.23 | 19 |
| ema-cross | −173.04 | 28 |
| adx-momentum | −114.42 | 11 |
| rsi-bollinger | −56.49 | 8 |
| macd-cci | −20.22 | 17 |
| **this bot** | **+124.05** | **14 (5 symbols, win rate 71%, max drawdown 0.43%)** |

90% interval +49.74 .. +194.42 USDC; at 2× fees +109.80 USDC. Guardrails met (≥8 trades, drawdown ≤ 25%).

## Run

```sh
node main.ts
```

The harness (`agent-fun/bars-replay/v1`) drives it: `hello`, then one `batch` per bar, one `reply` per batch, then `done`.
