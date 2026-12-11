# NinjaTrader MCP Server

MCP server that gives Claude Code native tools to interact with NinjaTrader 8.
Wraps the `NinjaTraderHttpServer.cs` AddOn running inside NT8 at `localhost:7890`,
plus reads local CSV files for Markov regime and backtest PnL data.

Originally forked from [ozmnf4/ninjatrader-mcp](https://github.com/ozmnf4/ninjatrader-mcp),
extended with NinjaScript deploy/compile automation and Strategy Analyzer control
(backtest, optimizer, walk-forward, multi-objective). Licensed under [MIT](LICENSE).

## Prerequisites

- Node.js 18+
- NinjaTrader 8 with `NinjaTraderHttpServer.cs` AddOn compiled and active
- The AddOn listens on port 7890 by default

## Setup

### 1. Install dependencies

```bash
cd ~/ninjatrader-mcp
npm install
```

### 2. Configure environment

```bash
cp .env.example .env
# Edit .env if your NT8 port or CSV path differs
```

### 3. Add to Claude Code MCP config

Edit `~/.claude/.mcp.json`:

```json
{
  "mcpServers": {
    "ninjatrader": {
      "command": "node",
      "args": ["/home/eunick/ninjatrader-mcp/src/server.js"]
    }
  }
}
```

### 4. Restart Claude Code

Claude Code will auto-start the MCP server on next launch. Verify with:

```
Use nt_health_check to verify NinjaTrader is connected
```

## Available Tools (36)

### Health
- `nt_health_check` — verify NT8 is running

### Accounts
- `nt_accounts` — list accounts
- `nt_account_balance` — cash, buying power, PnL

### Positions
- `nt_positions` — all open positions
- `nt_position` — single position by instrument

### Orders
- `nt_orders` — list orders
- `nt_place_order` — submit order (Market/Limit/Stop/StopLimit)
- `nt_modify_order` — change price/qty of working order
- `nt_cancel_order` — cancel one order
- `nt_cancel_all_orders` — cancel all working orders

### Market Data
- `nt_quote` — live bid/ask/last
- `nt_historical_bars` — OHLCV bars (1/5/10/15/30/60m, Daily)
- `nt_market_depth` — order book
- `nt_search_instruments` — find symbols

### NinjaScript (requires open chart)
- `nt_indicator_values` — read indicator from chart
- `nt_chart_state` — list open chart windows

### NinjaScript Deploy / Compile
- `nt_strategy_deploy` — all-in-one: copy a `.cs` file to the NT8 Strategies folder, compile with
  NT8's internal compiler, and return any compile errors. Use this first for any new/updated strategy.
- `nt_strategy_copy` — copy a single `.cs` file without triggering a compile (batch multiple files
  before one compile pass)
- `nt_compile` — trigger NT8 compilation and wait for it to finish (legacy; prefer `nt_compile_internal`)
- `nt_compile_internal` — preferred compile tool; drives NT8's NinjaScript Editor (F5) directly
- `nt_compile_errors` — read compile errors from NT8's `error.csv` after a failed compile

### Strategy Analyzer — Backtest
- `nt_backtest_run` — run a backtest; front-month contract is auto-resolved from the strategy name
  unless `pinContract` is set
- `nt_backtest_status` — poll whether a backtest is currently running
- `nt_backtest_get_params` — read current strategy parameter values from the Strategy Analyzer

### Strategy Analyzer — Optimizer / Walk-Forward / Multi-Objective
- `nt_optimizer_run` — configure and run a parameter-sweep optimization
- `nt_optimizer_results` — rows of the newest run (`top`, `compact` default true, `raw`)
- `nt_optimizer_inspect` — read-only diagnostic of Strategy Analyzer optimization state (tab
  properties, BacktestType enum values, commission templates, ICommand/button states) — no Run click
- `nt_walk_forward_run` — run day-based Walk Forward Optimization (`optimizationDays`/`testDays`),
  including native Anchored WFO (`anchored: true`)
- `nt_walk_forward_results` — read per-period IS/OOS walk-forward results
- `nt_multi_objective_run` — Multi-Objective Optimization: pass `objectives` (≥ 2 fitness names) + `params`;
  `nt_optimizer_results` returns every evaluated combo — compute the Pareto frontier client-side
- `nt_optimizer_confirm_best` — re-run the best row (`rankBy`) as a Backtest with its full paramsMap, reconcile,
  archive the CSV to `optimizer_best/`, append `optimizer_ledger.csv`
- `nt_backtest_results` — NT8's own metrics for the newest backtest (no strategy CSV needed)
- `nt_dismiss_popups` — close NT8 message boxes left by a failed automated run and return their text

### Run settings (v2.5.0) — all run tools
- `slippage` (ticks, **default 1** — the SA template default is 0), `orderFillResolution` (`Standard`/`High`),
  `fillResolutionType`/`fillResolutionValue`, `fillLimitOnTouch`, `fillType`
- optimization tools: `method` (Exhaustive / Genetic / any Optimizer class), `optimizerSettings`
  (e.g. Genetic `Generations`, `GenerationSize`), `fitness` (any OptimizationFitness class)
- every run response carries a `settings` block READ BACK from NT8; results rows carry `meta.execution`
  (what the run entry recorded), `metrics` (Sortino, avg win/loss, consecutive losers, …) and `RecoveryFactor`
- validated end to end on 2026-12-12 — see ninja-scripts `docs/reference/NT8_MCP_AUDIT.md`

### Trading-Specific (read local files, NT8 not required)
- `nt_markov_regime` — latest Bull/Bear/Sideways regime from CSV
- `nt_backtest_pnl` — last N trades + summary from strategy CSV log
- `nt_daily_snapshot` — balance + positions + Markov (MNQ & MES) in one call

## Example Usage

```
Use nt_daily_snapshot to show me how I'm doing today
```

```
Use nt_markov_regime with instrument MES to check the regime
```

```
Use nt_backtest_pnl with filename "ATRTrendRSIConfluence_MNQ_MayOptimized.csv" and lastN 10
```

```
Use nt_strategy_deploy with filename "PA_BullPin_MNQ_10M.cs" to copy and compile it in NT8
```

```
Use nt_backtest_run with strategy "DualTrend_MNQ_10M", interval "10", from "2026-04-01", to "2026-07-01"
```

```
Use nt_walk_forward_run with strategy "DualTrend_MNQ_10M", optimizationDays 60, testDays 20, anchored true
```

## Architecture

```
Claude Code  <-stdio->  src/server.js (MCP SDK)
                            | HTTP
                        src/api.js  ──  src/instrument.js (front-month resolution)
                            |
              NinjaTraderHttpServer.cs @ localhost:7890  (NT8 AddOn)
              /mnt/c/Claude_Trader/ninja-trade/*.csv     (local files)

  nt_compile_internal / nt_strategy_deploy drive the NinjaScript Editor and
  Strategy Analyzer UI directly via WPF automation (F5 compile, Run click,
  DataGrid reflection for optimizer/WFO results) — not exposed by the HTTP AddOn.
```

## License

MIT — see [LICENSE](LICENSE). Originally forked from
[ozmnf4/ninjatrader-mcp](https://github.com/ozmnf4/ninjatrader-mcp).
