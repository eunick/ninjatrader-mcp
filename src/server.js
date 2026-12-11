import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import * as api from './api.js';
import { normalizeInstrument } from './instrument.js';

// ── MCP Server ────────────────────────────────────────────────────────────────
const server = new Server(
  { name: 'ninjatrader-mcp', version: '2.5.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args = {} } = req.params;
  try {
    const result = await dispatch(name, args);
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
  } catch (err) {
    return {
      isError: true,
      content: [{ type: 'text', text: err.message }],
    };
  }
});

// ── Tool dispatch ─────────────────────────────────────────────────────────────
async function dispatch(name, a) {
  switch (name) {
    // Health
    case 'nt_health_check':      return api.healthCheck();

    // Accounts
    case 'nt_accounts':          return api.getAccounts();
    case 'nt_account_balance':   return api.getAccountBalance(a.accountId);

    // Positions
    case 'nt_positions':         return api.getPositions(a.accountId);
    case 'nt_position':          return api.getPosition(a.accountId, a.instrument);

    // Orders
    case 'nt_orders':            return api.getOrders(a.accountId, a.status);
    case 'nt_place_order':       return api.placeOrder(a);
    case 'nt_modify_order':      return api.modifyOrder(a);
    case 'nt_cancel_order':      return api.cancelOrder({ orderId: a.orderId, accountId: a.accountId });
    case 'nt_cancel_all_orders': return api.cancelAllOrders({ accountId: a.accountId });

    // Market data
    case 'nt_quote':             return api.getQuote(a.symbol);
    case 'nt_historical_bars':   return api.getHistoricalBars(a.symbol, a.interval, a.bars);
    case 'nt_market_depth':      return api.getMarketDepth(a.symbol);
    case 'nt_search_instruments':return api.searchInstruments(a.query);

    // NinjaScript
    case 'nt_indicator_values':  return api.getIndicatorValues(a.symbol, a.indicatorName);
    case 'nt_chart_state':       return api.getChartState();

    // NinjaScript deploy / compile
    case 'nt_strategy_copy':     return api.copyStrategy(a.filename, a.srcDir, a.destDir);
    case 'nt_compile':           return api.compileNinjaScript(a.waitSeconds ?? 30);
    case 'nt_compile_errors':    return api.getCompileErrors(a.path);
    case 'nt_compile_internal': return api.compileNinjaScriptInternal(a.waitSeconds ?? 90);
    case 'nt_backtest_run':        return api.runBacktest(normalizeInstrument(a));
    case 'nt_backtest_status':     return api.getBacktestStatus();
    case 'nt_backtest_get_params': return api.getBacktestParams();
    case 'nt_backtest_results':    return api.getBacktestResults(a);
    case 'nt_optimizer_run':          return api.runOptimizer(normalizeInstrument(a));
    case 'nt_optimizer_results':      return api.getOptimizerResults(a);
    case 'nt_optimizer_confirm_best': return api.confirmBest(a);
    case 'nt_dismiss_popups':         return api.dismissPopups();
    case 'nt_optimizer_inspect':      return api.inspectOptimizer(a.backtestType);
    case 'nt_walk_forward_run':       return api.runWalkForward(normalizeInstrument(a));
    case 'nt_walk_forward_results':   return api.getWalkForwardResults(a);
    case 'nt_multi_objective_run':    return api.runMultiObjective(normalizeInstrument(a));
    case 'nt_strategy_deploy': {
      // All-in-one: copy → compile (NT8 internal compiler — reliable) → check errors
      const copy = api.copyStrategy(a.filename, a.srcDir, a.destDir);
      let compile = await api.compileNinjaScriptInternal(a.waitSeconds ?? 90);
      if (!compile.triggered) // editor may need a second attempt to open
        compile = await api.compileNinjaScriptInternal(a.waitSeconds ?? 90);
      const errors = compile.hasErrors ? await api.getCompileErrors(compile.errorCsvPath) : null;
      return { copy, compile, errors };
    }

    // Trading-specific (new)
    case 'nt_markov_regime':     return api.readMarkovCsv(a.instrument ?? 'MNQ');
    case 'nt_backtest_pnl':      return api.readBacktestCsv(a.filename, a.lastN ?? 20);
    case 'nt_daily_snapshot':    return api.getDailySnapshot(a.accountId);

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// ── Shared schema fragments (v2.5.0) ──────────────────────────────────────────
// Execution realism — applied to the SA StrategyTemplate and READ BACK in the response "settings" block;
// each results row's meta.execution shows what the run entry actually recorded.
const EXECUTION_PROPS = {
  slippage: { type: 'number', default: 1,
    description: 'Slippage in ticks for market / stop-market / MIT fills (limit orders never slip). DEFAULT 1 ' +
      '(the SA template default is 0, which flatters results vs the research 1-tick cost model). 0 = legacy comparability.' },
  orderFillResolution: { type: 'string', enum: ['Standard', 'High'],
    description: 'Standard = fills from the backtest bars split into 3 virtual bars (fast). High = fills from a finer ' +
      'series (fillResolutionType/Value). NT8 does not allow High for multi-series / multi-instrument strategies or Tick Replay.' },
  fillResolutionType: { type: 'string', enum: ['Tick', 'Second', 'Minute', 'Day'], description: 'High fill resolution series type (e.g. Minute)' },
  fillResolutionValue: { type: 'number', description: 'High fill resolution series value (e.g. 1)' },
  fillLimitOnTouch: { type: 'boolean', description: 'true = limit orders fill on a single touch (optimistic); default false (needs trade-through)' },
  fillType: { type: 'string', description: 'Historical FillType NinjaScript class (stock NT8: DefaultFillType); list via nt_optimizer_inspect extra.fillTypes' },
};
const OPTIMIZER_PROPS = {
  method: { type: 'string', default: 'Exhaustive',
    description: 'Optimizer: "Exhaustive" (DefaultOptimizer, every combination), "Genetic" (GeneticOptimizer — approximate, ' +
      'leaves grid holes), or any Optimizer class name from nt_optimizer_inspect extra.optimizers. Read back in settings.optimizer.type.' },
  optimizerSettings: { type: 'object', additionalProperties: true,
    description: 'Optimizer properties, e.g. Genetic {"Generations":5,"GenerationSize":25,"MutationRatePercent":2,' +
      '"CrossoverRatePecent":80 (NT8 spelling),"ConvergenceThreshold":20,"MinimumPerformance":0,"MutationStrengthPercent":25,' +
      '"ResetSizePercent":3,"StabilitySizePercent":4}; KeepBestResults is forced to 1000 unless given.' },
  fitness: { type: 'string',
    description: 'OptimizationFitness class (what NT8 ranks/keeps by and what Genetic evolves toward): MaxNetProfit, ' +
      'MaxProfitFactor, MaxSharpeRatio, MaxSortinoRatio, MinDrawDown, MaxR2, MaxStrength, MaxUlcerRatio, MaxWinLossRatio, … ' +
      '(+Long/Short variants). Omit = keep the SA\'s current fitness (read back in settings.fitness).' },
};
const RESULTS_PROPS = {
  top: { type: 'number', description: 'Rows to return, best net first (0 = all rows)' },
  compact: { type: 'boolean', default: true, description: 'Drop the long display-name params string (paramsMap keeps the values)' },
  raw: { type: 'boolean', default: false, description: 'Legacy full dump of SA log entries (diagnostics only)' },
};

// ── Tool definitions ──────────────────────────────────────────────────────────
const TOOLS = [
  // ── Health ──
  {
    name: 'nt_health_check',
    description: 'Verify NinjaTrader 8 is running and the HTTP AddOn is responding.',
    inputSchema: { type: 'object', properties: {} },
  },

  // ── Accounts ──
  {
    name: 'nt_accounts',
    description: 'List all trading accounts registered in NinjaTrader 8.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'nt_account_balance',
    description:
      'Get cash value, buying power, realized PnL, and unrealized PnL for an account. If no accountId is provided, uses the first available account.',
    inputSchema: {
      type: 'object',
      properties: {
        accountId: { type: 'string', description: 'Account name (optional — defaults to first account)' },
      },
    },
  },

  // ── Positions ──
  {
    name: 'nt_positions',
    description: 'Get all open positions. Optionally filter by account.',
    inputSchema: {
      type: 'object',
      properties: {
        accountId: { type: 'string', description: 'Filter by account name (optional)' },
      },
    },
  },
  {
    name: 'nt_position',
    description: 'Get a specific open position by account and instrument symbol.',
    inputSchema: {
      type: 'object',
      properties: {
        accountId: { type: 'string' },
        instrument: { type: 'string', description: 'e.g. "MNQ 06-26" or "MES 06-26"' },
      },
    },
  },

  // ── Orders ──
  {
    name: 'nt_orders',
    description: 'List orders in NinjaTrader. Filter by account or status.',
    inputSchema: {
      type: 'object',
      properties: {
        accountId: { type: 'string' },
        status: { type: 'string', description: 'Filter by order state e.g. "Working", "Filled"' },
      },
    },
  },
  {
    name: 'nt_place_order',
    description: 'Submit a new order to NinjaTrader. Supports Market, Limit, Stop, StopLimit.',
    inputSchema: {
      type: 'object',
      required: ['accountId', 'instrument', 'quantity', 'action'],
      properties: {
        accountId:   { type: 'string', description: 'Account name' },
        instrument:  { type: 'string', description: 'e.g. "MNQ 06-26"' },
        quantity:    { type: 'number', description: 'Number of contracts' },
        action:      { type: 'string', enum: ['Buy', 'Sell', 'SellShort', 'BuyToCover'] },
        orderType:   { type: 'string', enum: ['Market', 'Limit', 'Stop', 'StopLimit'], default: 'Market' },
        limitPrice:  { type: 'number' },
        stopPrice:   { type: 'number' },
      },
    },
  },
  {
    name: 'nt_modify_order',
    description: 'Modify an existing working order (cancel + resubmit with new parameters).',
    inputSchema: {
      type: 'object',
      required: ['orderId'],
      properties: {
        orderId:    { type: 'string' },
        accountId:  { type: 'string' },
        quantity:   { type: 'number' },
        limitPrice: { type: 'number' },
        stopPrice:  { type: 'number' },
      },
    },
  },
  {
    name: 'nt_cancel_order',
    description: 'Cancel a specific order by order ID.',
    inputSchema: {
      type: 'object',
      required: ['orderId'],
      properties: {
        orderId:   { type: 'string' },
        accountId: { type: 'string' },
      },
    },
  },
  {
    name: 'nt_cancel_all_orders',
    description: 'Cancel all working orders, optionally limited to one account.',
    inputSchema: {
      type: 'object',
      properties: {
        accountId: { type: 'string' },
      },
    },
  },

  // ── Market data ──
  {
    name: 'nt_quote',
    description: 'Get the current live quote (bid, ask, last, volume) for a symbol. NT8 must be connected to a data feed.',
    inputSchema: {
      type: 'object',
      required: ['symbol'],
      properties: {
        symbol: { type: 'string', description: 'e.g. "MNQ", "MES", "ES"' },
      },
    },
  },
  {
    name: 'nt_historical_bars',
    description: 'Get historical OHLCV bars for a symbol. Returns up to 500 bars.',
    inputSchema: {
      type: 'object',
      required: ['symbol'],
      properties: {
        symbol:   { type: 'string', description: 'Full contract name e.g. "MNQ 09-26", "MES 09-26". Use nt_search_instruments to find the exact name.' },
        interval: { type: 'string', default: '1', description: 'Bar interval: 1, 5, 10, 15, 30, 60, D' },
        bars:     { type: 'number', default: 100, description: 'Number of bars to return (max 500)' },
      },
    },
  },
  {
    name: 'nt_market_depth',
    description: 'Get order book / level 2 market depth for a symbol.',
    inputSchema: {
      type: 'object',
      required: ['symbol'],
      properties: {
        symbol: { type: 'string' },
      },
    },
  },
  {
    name: 'nt_search_instruments',
    description: 'Search for instruments in NinjaTrader by name or symbol (returns up to 50 results).',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string', description: 'Partial name or symbol, e.g. "MNQ", "micro", "ES"' },
      },
    },
  },

  // ── NinjaScript deploy / compile ──
  {
    name: 'nt_strategy_deploy',
    description:
      'All-in-one: copy a .cs strategy file from the ninjascripts source dir to the NT8 Strategies ' +
      'folder, compile it with NT8\'s internal compiler, and return any compile errors. ' +
      'USE THIS FIRST for any new or updated strategy — a strategy must compile cleanly before ' +
      'nt_backtest_run can load it. SUCCESS = compile.success:true and errors:null. ' +
      'NOTE: a successful compile restarts the NT8 HTTP AddOn — if the NEXT tool call times out, retry it.',
    inputSchema: {
      type: 'object',
      required: ['filename'],
      properties: {
        filename:   { type: 'string', description: 'e.g. "PA_BullPin_MNQ_10M.cs"' },
        waitSeconds:{ type: 'number', default: 90,
                      description: 'Seconds to wait for NT8 compile to finish (default 90)' },
        srcDir:     { type: 'string', description: 'Override source dir (optional)' },
        destDir:    { type: 'string', description: 'Override NT8 Strategies dir (optional)' },
      },
    },
  },
  {
    name: 'nt_strategy_copy',
    description:
      'Copy a single .cs strategy file from the ninjascripts source dir to the NT8 Strategies folder ' +
      'without triggering compilation. Useful if you want to copy multiple files before a single compile.',
    inputSchema: {
      type: 'object',
      required: ['filename'],
      properties: {
        filename: { type: 'string', description: 'e.g. "PA_BullPin_MNQ_10M.cs"' },
        srcDir:   { type: 'string', description: 'Override source dir (optional)' },
        destDir:  { type: 'string', description: 'Override NT8 Strategies dir (optional)' },
      },
    },
  },
  {
    name: 'nt_compile',
    description:
      'Trigger NT8 NinjaScript compilation and wait for it to finish. ' +
      'WARNING: can return triggered:true WITHOUT actually rebuilding (success:false is the tell) — ' +
      'prefer nt_compile_internal after changing any .cs file, and treat only success:true as compiled. ' +
      'Returns hasErrors=true if NT8 wrote an error.csv. ' +
      'Follow with nt_compile_errors to get the full error list.',
    inputSchema: {
      type: 'object',
      properties: {
        waitSeconds: { type: 'number', default: 30,
                       description: 'Seconds to wait for compile to finish (default 30, max 60)' },
      },
    },
  },
  {
    name: 'nt_compile_internal',
    description:
      "PREFERRED compile tool — use after deploying or changing any .cs strategy file, and BEFORE " +
      'running a backtest on it (an uncompiled strategy makes the Strategy Analyzer silently keep ' +
      'the previous strategy loaded). ' +
      "Triggers NT8's built-in NinjaScript compiler by finding (or auto-opening) the " +
      'NinjaScript Editor window and sending F5. ' +
      'SUCCESS = success:true AND hasErrors:false. ' +
      'RECOVERY: if it errors with "No open method found", call it again — the second attempt ' +
      'usually succeeds. NOTE: a successful compile restarts the NT8 HTTP AddOn, so the NEXT tool ' +
      'call may time out once — just retry that call. ' +
      'Returns hasErrors=true if compile failed. Follow with nt_compile_errors for details.',
    inputSchema: {
      type: 'object',
      properties: {
        waitSeconds: { type: 'number', default: 90,
                       description: 'Seconds to wait for NT8 compile to finish (default 90, max 120)' },
      },
    },
  },
  {
    name: 'nt_compile_errors',
    description:
      'Read compile errors from NT8\'s error.csv after a failed compile. ' +
      'Returns clean=true if no error file exists (compile succeeded).',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string',
                description: 'Override error.csv path (optional — auto-detected from NT8 Documents folder)' },
      },
    },
  },
  {
    name: 'nt_backtest_run',
    description:
      'Run a backtest in the NT8 Strategy Analyzer. Simplest call: ' +
      '{ "strategy": "MyStrat_MNQ_10M", "interval": "10", "from": "2026-04-01", "to": "2026-07-01" }. ' +
      'Do NOT pass instrument — the current front-month contract (e.g. "MNQ SEP26") is chosen ' +
      'automatically from the strategy name. Stale contracts are auto-rolled to the front month. ' +
      'SUCCESS = runStarted:true in the response. Then: (1) poll nt_backtest_status until running:false, ' +
      '(2) read results with nt_backtest_pnl using filename "<StrategyClassName>.csv". ' +
      'RECOVERY STEPS, in order: ' +
      '(a) runStarted:false → call this tool once more with the same arguments (the first call after ' +
      'the Strategy Analyzer opens often fails to click Run). ' +
      '(b) still failing → call nt_backtest_get_params; if it returns a DIFFERENT strategy name than ' +
      'requested, the strategy is not compiled in NT8 — run nt_compile_internal, then retry this tool. ' +
      '(c) the call timed out → the run may still have started; check nt_backtest_status, then retry. ' +
      'Optional "params" overrides strategy property values (names must match nt_backtest_get_params ' +
      'output). Commission is always included; BacktestType is always forced to Backtest. ' +
      'Execution realism: slippage defaults to 1 tick; orderFillResolution/fillResolution*/fillLimitOnTouch optional. ' +
      'The response "settings" block is read back from NT8. NT8\'s own metrics for the run: nt_backtest_results.',
    inputSchema: {
      type: 'object',
      required: ['strategy'],
      properties: {
        strategy:   { type: 'string', description: 'Strategy class name, e.g. "DualTrend_MNQ_10M"' },
        instrument: { type: 'string', description: 'LEAVE EMPTY (recommended) — the current front-month contract is selected automatically, e.g. "MNQ SEP26". Accepts "MNQ", "MNQ 09-26", or "MNQ SEP26"; expired contracts are auto-rolled to the front month unless pinContract=true.' },
        pinContract: { type: 'boolean', default: false, description: 'Set true ONLY to backtest an older expired contract for a historical window (e.g. "MNQ JUN26" for March–June data). Default false = always use the latest front-month contract.' },
        interval:   { type: 'string', default: '10', description: 'Bar interval in minutes — must match the strategy timeframe suffix (10M → "10", 5Min → "5", 1Min → "1")' },
        from:       { type: 'string', description: 'Start date YYYY-MM-DD' },
        to:         { type: 'string', description: 'End date YYYY-MM-DD' },
        commissionTemplate: { type: 'string',
                      description: 'Commission template name. Empty → first template in the SA dropdown.' },
        ...EXECUTION_PROPS,
        params: {
          type: 'object',
          description:
            'Strategy property values to set before running. Each key is the exact NinjaScript ' +
            'property name (use nt_backtest_get_params to find names); each value is a number, ' +
            'boolean, or string. ' +
            'Example: { "EmaPeriod": 48, "RsiPeriod": 23, "EnableShorts": false, "AtrSlMult": 3.5 }',
          additionalProperties: true,
        },
      },
    },
  },
  {
    name: 'nt_backtest_status',
    description:
      'Poll whether a backtest is currently running in the NT8 Strategy Analyzer. ' +
      'Returns { running, strategy, elapsedSeconds, startedUtc }. ' +
      'When running=false, the backtest is complete — read results with nt_backtest_pnl.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'nt_backtest_get_params',
    description:
      'Read all current strategy parameter values from the NT8 Strategy Analyzer. ' +
      'Only returns [NinjaScriptProperty]-tagged properties — the same ones visible in the SA properties panel. ' +
      'Call this before nt_backtest_run to see exact property names and current values. ' +
      'Returns { strategy, paramCount, params: { propertyName: { type, value } }, error }. ' +
      'Requires the SA to be open with a strategy loaded.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'nt_optimizer_run',
    description:
      'Open the NT8 Strategy Analyzer Optimization tab, set strategy/instrument/dates and optimization ' +
      'method, then auto-click the Optimize button. ' +
      'Returns { opened, optimizeTabFound, paramsSet, runClicked, vmProperties, next }. ' +
      'IncludeCommission is always enabled; commissionTemplate empty → first template in the SA dropdown. ' +
      'Check runStarted (NOT runClicked) in the response: runStarted=true means the optimization is ' +
      'verifiably running (runEvidence shows the signal). runStarted=false means config was applied but ' +
      'the run must be started manually in NT8. ' +
      'When done, read results with nt_optimizer_results, then nt_optimizer_confirm_best. ' +
      'The response "settings" block reads back the optimizer class + its settings, fitness and execution realism.',
    inputSchema: {
      type: 'object',
      required: ['strategy'],
      properties: {
        strategy:   { type: 'string', description: 'Strategy class name, e.g. "DualTrend_MNQ_10M"' },
        instrument: { type: 'string', description: 'LEAVE EMPTY (recommended) — the current front-month contract is selected automatically, e.g. "MNQ SEP26". Expired contracts are auto-rolled to the front month unless pinContract=true.' },
        pinContract: { type: 'boolean', default: false, description: 'Set true ONLY to run on an older expired contract for a historical window.' },
        interval:   { type: 'string', default: '10', description: 'Bar interval in minutes' },
        from:       { type: 'string', description: 'Start date YYYY-MM-DD' },
        to:         { type: 'string', description: 'End date YYYY-MM-DD' },
        ...OPTIMIZER_PROPS,
        ...EXECUTION_PROPS,
        commissionTemplate: { type: 'string',
                      description: 'Commission template name. Empty → first template in the SA dropdown (returned in config.commissionTemplate for verification).' },
        params:     {
          type: 'object',
          description: 'Optimization parameter ranges. Each key is the exact NinjaScript property name. ' +
            'If min==max the value is locked (not swept). ' +
            'Example: { "SmaPeriod": {"min":20,"max":100,"step":10}, "EnableShorts": {"min":0,"max":0,"step":1} }',
          additionalProperties: {
            type: 'object',
            properties: {
              min:  { type: 'number' },
              max:  { type: 'number' },
              step: { type: 'number' },
            },
            required: ['min', 'max', 'step'],
          },
        },
      },
    },
  },
  {
    name: 'nt_optimizer_results',
    description:
      'Read optimization results from the NT8 Strategy Analyzer results DataGrid via WPF visual-tree reflection. ' +
      'Call after nt_optimizer_run completes. ' +
      'Returns { count, optimizerRunning, runInProgress, stale, meta (incl. meta.execution = slippage/fill the run ' +
      'entry recorded), results: [ { paramsMap, TotalNetProfit, ProfitFactor, MaxDrawdown, SharpeRatio, ' +
      'RecoveryFactor, metrics: { SortinoRatio, AverageWinningTrade, AverageLosingTrade, RatioAvgWinAvgLoss, ' +
      'MaxConsecLosers, RSquared, UlcerIndex, ProfitPerMonth, Commission, TotalSlippage, … } } ] }. ' +
      'Multi-Objective: rows are EVERY evaluated combo — compute the Pareto frontier yourself. ' +
      'If runInProgress/optimizerRunning=true the run is still going — call again after waiting.',
    inputSchema: { type: 'object', properties: { ...RESULTS_PROPS } },
  },
  {
    name: 'nt_optimizer_confirm_best',
    description:
      'Re-run the best row of the newest optimization (by rankBy, default TotalNetProfit) as a single Backtest with ' +
      'its FULL paramsMap, same instrument/dates/interval and execution settings; waits for it, checks it reconciles ' +
      '(trades equal, net within $1), archives the strategy CSV to ninja-trade/optimizer_best/ and appends ' +
      'ninja-trade/optimizer_ledger.csv. Raw-net ranking is a quick look only — the /nt-optimize skill picks plateau ' +
      'finalists instead.',
    inputSchema: {
      type: 'object',
      properties: {
        rankBy: { type: 'string', default: 'TotalNetProfit', description: 'Row field or metrics field to rank by, e.g. SharpeRatio, RecoveryFactor, SortinoRatio' },
        minTrades: { type: 'number', default: 1, description: 'Ignore rows with fewer trades' },
        slippage: { type: 'number', description: 'Override slippage ticks (default = what the sweep entry recorded)' },
        orderFillResolution: { type: 'string', enum: ['Standard', 'High'] },
        commissionTemplate: { type: 'string' },
        interval: { type: 'string', description: 'Override interval (default parsed from the sweep data series)' },
        waitSeconds: { type: 'number', default: 600 },
      },
    },
  },
  {
    name: 'nt_backtest_results',
    description:
      'NT8\'s own performance numbers for the newest Strategy Analyzer Backtest (no strategy CSV needed): ' +
      'TotalNetProfit, ProfitFactor, MaxDrawdown, SharpeRatio, RecoveryFactor, metrics {SortinoRatio, avg win/loss, ' +
      'RatioAvgWinAvgLoss, MaxConsecLosers, Commission, TotalSlippage, …} and meta.execution (slippage / fill type the ' +
      'run used). stale=true → the newest entry predates the last nt_backtest_run: your run has not posted yet.',
    inputSchema: { type: 'object', properties: { ...RESULTS_PROPS } },
  },
  {
    name: 'nt_dismiss_popups',
    description:
      'Close NinjaTrader message-box popups (e.g. "You must have at least two optimization fitnesses selected") that a ' +
      'failed automated run left open, and return their text. Popups block further Strategy Analyzer automation.',
    inputSchema: { type: 'object', properties: {} },
  },

  {
    name: 'nt_walk_forward_run',
    description:
      'Open the NT8 Strategy Analyzer Walk Forward Optimization tab, set strategy/instrument/dates and WF params, ' +
      'then auto-click Run. ' +
      'NT8 walk forward is DAY-based: optimizationDays sets the in-sample window (template OptimizationPeriod), ' +
      'testDays sets the out-of-sample window (template TestPeriod) — confirm via the WFDAYS marker in vmProperties. ' +
      'Set anchored=true for Anchored WFO (native BacktestType=WalkForwardAnchored — the in-sample start date ' +
      'stays fixed at "from" while the out-of-sample window rolls forward). ' +
      'inSamplePct/periods are legacy no-ops on stock NT8 — prefer optimizationDays/testDays. ' +
      'Accepts the same "params" optimization ranges as nt_optimizer_run. ' +
      'IncludeCommission is always enabled; commissionTemplate empty → first template in the SA dropdown. ' +
      'Check runStarted (NOT runClicked): runStarted=false means config was applied but the run must be ' +
      'started manually in NT8. ' +
      'When done, read results with nt_walk_forward_results.',
    inputSchema: {
      type: 'object',
      required: ['strategy'],
      properties: {
        strategy:    { type: 'string', description: 'Strategy class name, e.g. "DualTrend_MNQ_10M"' },
        instrument:  { type: 'string', description: 'LEAVE EMPTY (recommended) — the current front-month contract is selected automatically, e.g. "MNQ SEP26". Expired contracts are auto-rolled to the front month unless pinContract=true.' },
        pinContract: { type: 'boolean', default: false, description: 'Set true ONLY to run on an older expired contract for a historical window.' },
        interval:    { type: 'string', default: '10', description: 'Bar interval in minutes' },
        from:        { type: 'string', description: 'Start date YYYY-MM-DD' },
        to:          { type: 'string', description: 'End date YYYY-MM-DD' },
        ...OPTIMIZER_PROPS,
        ...EXECUTION_PROPS,
        anchored:    { type: 'boolean', default: false, description: 'true → Anchored WFO (BacktestType=WalkForwardAnchored): in-sample start fixed at "from", OOS rolls forward' },
        optimizationDays: { type: 'number', description: 'In-sample window in days (template OptimizationPeriod)' },
        testDays:    { type: 'number', description: 'Out-of-sample window in days (template TestPeriod)' },
        inSamplePct: { type: 'number', description: 'Legacy — no-op on stock NT8; use optimizationDays/testDays' },
        periods:     { type: 'number', description: 'Legacy — no-op on stock NT8; use optimizationDays/testDays' },
        commissionTemplate: { type: 'string',
                      description: 'Commission template name. Empty → first template in the SA dropdown (returned in config.commissionTemplate).' },
        params: {
          type: 'object',
          description: 'Optimization parameter ranges, same shape as nt_optimizer_run. ' +
            'If min==max the value is locked (not swept). ' +
            'Example: { "SmaPeriod": {"min":20,"max":100,"step":10} }',
          additionalProperties: {
            type: 'object',
            properties: {
              min:  { type: 'number' },
              max:  { type: 'number' },
              step: { type: 'number' },
            },
            required: ['min', 'max', 'step'],
          },
        },
      },
    },
  },
  {
    name: 'nt_optimizer_inspect',
    description:
      'Read-only diagnostic of the NT8 Strategy Analyzer optimization state — no Run click. ' +
      'Dumps the selected tab\'s properties (names/types/values), the BacktestType enum values ' +
      '(reveals which optimization modes exist natively), StrategyTemplate commission/WFO/optimizer ' +
      'properties, the commission template names in dropdown (alphabetical) order, all ViewModel/tab ' +
      'ICommand names (with CanExecute state), and every button in the SA window (content, name, ' +
      'automation name, tooltip, enabled/visible) — use these to diagnose auto-run click failures. ' +
      'Pass backtestType (e.g. "WalkForward", "Optimization") to switch the SA mode first so ' +
      'mode-specific properties become visible. ' +
      'Use before optimizer/WFO runs to verify configuration mapping and commission template selection. ' +
      'extra.optimizers lists Optimizer classes with default settings (DefaultOptimizer, GeneticOptimizer, ' +
      'StrategyGenerator = AI Generate), extra.fitnesses the OptimizationFitness classes, extra.fillTypes the FillType ' +
      'classes; templateProperties include Slippage / OrderFillResolution* / IsFillLimitOnTouch / Calculate.',
    inputSchema: {
      type: 'object',
      properties: {
        backtestType: {
          type: 'string',
          description: 'Optional SA mode to switch to before dumping, e.g. "Optimization", "WalkForward", "MultiObjective"',
        },
      },
    },
  },
  {
    name: 'nt_walk_forward_results',
    description:
      'Read Walk Forward Optimization results from the NT8 Strategy Analyzer DataGrid. ' +
      'Returns per-period IS and OOS metrics. ' +
      'Call after nt_walk_forward_run completes. ' +
      'Returns { count, walkForwardRunning, runInProgress, meta, results: [ per OOS period: from/to, paramsMap of the ' +
      'combination chosen on the preceding optimization window, metrics ] }; warning is set when the newest entry is ' +
      'not a walk-forward run. If walkForwardRunning/runInProgress=true call again after waiting.',
    inputSchema: { type: 'object', properties: { ...RESULTS_PROPS } },
  },
  {
    name: 'nt_multi_objective_run',
    description:
      'Open the NT8 Strategy Analyzer Multi-Objective Optimization tab, set strategy/instrument/dates, ' +
      'then auto-click Optimize. ' +
      'Pass objectives (>= 2 OptimizationFitness names, e.g. ["MaxNetProfit","MinDrawDown"]) and params ranges like ' +
      'nt_optimizer_run. NT8 allows only the Default (Exhaustive) optimizer here. Check runStarted and ' +
      'settings.objectives (read back). When done, nt_optimizer_results returns every evaluated combo — compute the ' +
      'Pareto frontier on the chosen objectives yourself. Fewer than 2 objectives → NT8 shows a popup and does not ' +
      'run (close it with nt_dismiss_popups).',
    inputSchema: {
      type: 'object',
      required: ['strategy'],
      properties: {
        strategy:   { type: 'string', description: 'Strategy class name, e.g. "DualTrend_MNQ_10M"' },
        instrument: { type: 'string', description: 'LEAVE EMPTY (recommended) — the current front-month contract is selected automatically, e.g. "MNQ SEP26". Expired contracts are auto-rolled to the front month unless pinContract=true.' },
        pinContract: { type: 'boolean', default: false, description: 'Set true ONLY to run on an older expired contract for a historical window.' },
        interval:   { type: 'string', default: '10', description: 'Bar interval in minutes' },
        from:       { type: 'string', description: 'Start date YYYY-MM-DD' },
        to:         { type: 'string', description: 'End date YYYY-MM-DD' },
        objectives: { type: 'array', items: { type: 'string' }, minItems: 2,
                      description: 'OptimizationFitness class names, e.g. ["MaxNetProfit","MinDrawDown","MaxSharpeRatio"]' },
        commissionTemplate: { type: 'string' },
        ...EXECUTION_PROPS,
        params: {
          type: 'object',
          description: 'Optimization parameter ranges, same shape as nt_optimizer_run (min==max locks a value).',
          additionalProperties: {
            type: 'object',
            properties: { min: { type: 'number' }, max: { type: 'number' }, step: { type: 'number' } },
            required: ['min', 'max', 'step'],
          },
        },
      },
    },
  },

  // ── NinjaScript ──
  {
    name: 'nt_indicator_values',
    description: 'Read the current value of an indicator applied to an open NinjaTrader chart. The chart must be open and the indicator must be applied to it.',
    inputSchema: {
      type: 'object',
      required: ['symbol', 'indicatorName'],
      properties: {
        symbol:        { type: 'string', description: 'Instrument shown in the chart, e.g. "MNQ 06-26"' },
        indicatorName: { type: 'string', description: 'Exact indicator name as shown in the chart' },
      },
    },
  },
  {
    name: 'nt_chart_state',
    description: 'List all currently open NinjaTrader chart windows with their instrument and timeframe.',
    inputSchema: { type: 'object', properties: {} },
  },

  // ── Trading-specific (new) ──
  {
    name: 'nt_markov_regime',
    description:
      'Read the most recent Markov regime classification for MNQ or MES. ' +
      'Data is written daily by MarkovPublisher.cs to a local CSV file — NT8 does not need to be running. ' +
      'Returns: Date, Regime (Bull/Bear/Sideways), Signal, BullProb, BearProb, SidewaysProb, IsReady.',
    inputSchema: {
      type: 'object',
      properties: {
        instrument: {
          type: 'string',
          enum: ['MNQ', 'MES'],
          default: 'MNQ',
          description: 'Which instrument to read regime for',
        },
      },
    },
  },
  {
    name: 'nt_backtest_pnl',
    description:
      'Read trade-by-trade results from a strategy backtest CSV log. Call after nt_backtest_status ' +
      'reports running:false. Pass the strategy class name + ".csv", e.g. ' +
      '"DualTrend_MNQ_10M.csv" — the account suffix (_Backtest, _DEMO, _<acct>) is resolved ' +
      'automatically to the NEWEST matching file; the response reports csvFile and csvModified ' +
      'so you can verify freshness. ' +
      'Returns the last N trades, a summary (total trades, net PnL, win rate — TRADE rows only), ' +
      'and the PARAMS snapshot row (the exact parameter values that produced these results). ' +
      'NOTE: the CSV is overwritten on every backtest run — copy it elsewhere before running again ' +
      'if you need to keep results. ' +
      'Default CSV dir: /mnt/c/Claude_Trader/ninja-trade — override with BACKTEST_CSV_DIR env var.',
    inputSchema: {
      type: 'object',
      required: ['filename'],
      properties: {
        filename: {
          type: 'string',
          description:
            'CSV filename (not full path), e.g. "ATRTrendRSIConfluence_MNQ_MayOptimized.csv"',
        },
        lastN: {
          type: 'number',
          default: 20,
          description: 'Number of most recent trades to return (summary covers all trades)',
        },
      },
    },
  },
  {
    name: 'nt_daily_snapshot',
    description:
      'Single call that returns account balance + open positions + Markov regime for both MNQ and MES. ' +
      'Use this for a quick "how am I doing today?" overview. ' +
      'Partial failures (e.g. NT8 offline) are returned as { error: message } rather than throwing.',
    inputSchema: {
      type: 'object',
      properties: {
        accountId: {
          type: 'string',
          description: 'Account name (optional — defaults to first account)',
        },
      },
    },
  },
];

// ── Start ─────────────────────────────────────────────────────────────────────
const transport = new StdioServerTransport();
await server.connect(transport);
process.stderr.write('NinjaTrader MCP Server v2.5.0 ready\n');
