import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import * as api from './api.js';

// ── MCP Server ────────────────────────────────────────────────────────────────
const server = new Server(
  { name: 'ninjatrader-mcp', version: '2.0.0' },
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

    // Trading-specific (new)
    case 'nt_markov_regime':     return api.readMarkovCsv(a.instrument ?? 'MNQ');
    case 'nt_backtest_pnl':      return api.readBacktestCsv(a.filename, a.lastN ?? 20);
    case 'nt_daily_snapshot':    return api.getDailySnapshot(a.accountId);

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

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
        symbol:   { type: 'string', description: 'e.g. "MNQ", "MES"' },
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
      'Read trade-by-trade results from a strategy backtest CSV log. ' +
      'Returns the last N trades and a summary (total trades, net PnL, win rate). ' +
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
process.stderr.write('NinjaTrader MCP Server v2.0.0 ready\n');
