# NinjaTrader MCP — Status

## Done

- [x] MCP server using @modelcontextprotocol/sdk (v2.0.0)
- [x] 19 tools: health, accounts, balance, positions, orders, market data, NinjaScript, CSV readers
- [x] Unit tests for CSV readers (8/8 pass)
- [x] nt_markov_regime — reads markov_regime_{MNQ|MES}.csv directly
- [x] nt_backtest_pnl — reads strategy CSV logs, returns trades + summary
- [x] nt_daily_snapshot — balance + positions + Markov in one call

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
