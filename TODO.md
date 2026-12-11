# NinjaTrader MCP — Status

## Done

- [x] MCP server using @modelcontextprotocol/sdk (v2.5.0)
- [x] 32 tools: health, accounts, balance, positions, orders, market data, NinjaScript, CSV readers,
      strategy deploy/compile, Strategy Analyzer backtest/optimizer/walk-forward/multi-objective
- [x] Unit tests for CSV readers (8/8 pass)
- [x] nt_markov_regime — reads markov_regime_{MNQ|MES}.csv directly
- [x] nt_backtest_pnl — reads strategy CSV logs, returns trades + summary
- [x] nt_daily_snapshot — balance + positions + Markov in one call
- [x] nt_strategy_deploy/copy/compile/compile_internal/compile_errors — push and compile
      NinjaScript strategies without leaving Claude Code
- [x] nt_backtest_run/status/get_params — drive the Strategy Analyzer's single-backtest mode
- [x] nt_optimizer_run/results/inspect — parameter-sweep optimization + diagnostic dump
- [x] nt_walk_forward_run/results — day-based WFO, including native Anchored WFO
- [x] nt_multi_objective_run — Pareto-front multi-objective optimization
- [x] src/instrument.js — auto-resolves bare/expired contract names to current front month
- [x] v2.5.0 (2026-12-12): execution realism (slippage default 1 tick, fill resolution), real Genetic optimizer,
      fitness, Multi-Objective objectives, confirm_best, backtest_results, dismiss_popups, extra metrics

## To activate in Claude Code

1. Ensure NinjaTrader 8 is running with NinjaTraderHttpServer AddOn active
2. Add to ~/.claude/.mcp.json:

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

3. Restart Claude Code
4. Ask: "Use nt_health_check to verify NinjaTrader is connected"
