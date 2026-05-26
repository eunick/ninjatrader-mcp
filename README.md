# NinjaTrader MCP Server

MCP server that gives Claude Code native tools to interact with NinjaTrader 8.
Wraps the `NinjaTraderHttpServer.cs` AddOn running inside NT8 at `localhost:7890`,
plus reads local CSV files for Markov regime and backtest PnL data.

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

## Available Tools (19)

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

## Architecture

```
Claude Code  <-stdio->  src/server.js (MCP SDK)
                            | HTTP
                        src/api.js
                            |
              NinjaTraderHttpServer.cs @ localhost:7890  (NT8 AddOn)
              /mnt/c/Claude_Trader/ninja-trade/*.csv     (local files)
```
