import axios from 'axios';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import 'dotenv/config';

const BASE_URL = process.env.NINJATRADER_LOCAL_URL || 'http://localhost:7890';
export const CSV_DIR = process.env.BACKTEST_CSV_DIR || '/mnt/c/Claude_Trader/ninja-trade';

// ── HTTP helper ───────────────────────────────────────────────────────────────
async function request(method, path, data = null) {
  try {
    const res = await axios({
      method,
      url: `${BASE_URL}${path}`,
      data,
      headers: { 'Content-Type': 'application/json' },
      timeout: 10000,
    });
    return res.data;
  } catch (err) {
    const ntOffline = ['ECONNREFUSED', 'ETIMEDOUT', 'ECONNRESET', 'ENOTFOUND'];
    const msg = ntOffline.includes(err.code)
      ? 'NT8 not reachable — ensure NinjaTrader 8 is running with the NinjaTraderHttpServer AddOn active'
      : err.response?.data?.error ?? err.message;
    throw new Error(msg);
  }
}

// ── Health ────────────────────────────────────────────────────────────────────
export const healthCheck = () => request('GET', '/api/health');

// ── Accounts ──────────────────────────────────────────────────────────────────
export const getAccounts = () => request('GET', '/api/accounts');

export async function getAccountBalance(accountId) {
  let id = accountId;
  if (!id) {
    const accounts = await getAccounts();
    id = Array.isArray(accounts) ? accounts[0]?.name : null;
    if (!id) throw new Error('No accounts found in NinjaTrader');
  }
  return request('GET', `/api/account/${encodeURIComponent(id)}/balance`);
}

// ── Positions ─────────────────────────────────────────────────────────────────
export function getPositions(accountId) {
  const qs = accountId ? `?accountId=${encodeURIComponent(accountId)}` : '';
  return request('GET', `/api/positions${qs}`);
}

export function getPosition(accountId, instrument) {
  const params = new URLSearchParams();
  if (accountId) params.set('accountId', accountId);
  if (instrument) params.set('instrument', instrument);
  return request('GET', `/api/position?${params}`);
}

// ── Orders ────────────────────────────────────────────────────────────────────
export function getOrders(accountId, status) {
  const params = new URLSearchParams();
  if (accountId) params.set('accountId', accountId);
  if (status) params.set('status', status);
  const qs = params.toString();
  return request('GET', `/api/orders${qs ? `?${qs}` : ''}`);
}

export const placeOrder      = (d) => request('POST', '/api/order/place', d);
export const modifyOrder     = (d) => request('POST', '/api/order/modify', d);
export const cancelOrder     = (d) => request('POST', '/api/order/cancel', d);
export const cancelAllOrders = (d) => request('POST', '/api/order/cancelall', d);

// ── Market data ───────────────────────────────────────────────────────────────
export const getQuote = (sym) =>
  request('GET', `/api/quote/${encodeURIComponent(sym)}`);

export const getHistoricalBars = (sym, interval = '1', bars = 100) =>
  request('GET', `/api/bars/${encodeURIComponent(sym)}?interval=${interval}&bars=${bars}`);

export const getMarketDepth = (sym) =>
  request('GET', `/api/depth/${encodeURIComponent(sym)}`);

export const searchInstruments = (q) =>
  request('GET', `/api/instruments/search?q=${encodeURIComponent(q)}`);

// ── NinjaScript ───────────────────────────────────────────────────────────────
export const getIndicatorValues = (sym, name) =>
  request('GET', `/api/indicator/${encodeURIComponent(sym)}/${encodeURIComponent(name)}`);

export const getChartState = () => request('GET', '/api/chart/state');

// ── CSV readers ───────────────────────────────────────────────────────────────

/**
 * Read the most recent Markov regime row for one instrument.
 * @param {'MNQ'|'MES'} instrument
 * @param {string} [csvDir] - override CSV_DIR (used in tests)
 */
export function readMarkovCsv(instrument = 'MNQ', csvDir = CSV_DIR) {
  const file = join(csvDir, `markov_regime_${instrument.toUpperCase()}.csv`);
  if (!existsSync(file)) {
    return { regime: 'unknown', note: `CSV not found: ${file}` };
  }
  try {
    const lines = readFileSync(file, 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) return { regime: 'unknown', note: 'CSV has no data rows' };
    const headers = lines[0].split(',').map((h) => h.trim());
    // Most recent row = last non-empty line
    const row = lines[lines.length - 1].split(',').map((v) => v.trim());
    return Object.fromEntries(headers.map((h, i) => [h, row[i] ?? '']));
  } catch (err) {
    return { regime: 'unknown', note: err.message };
  }
}

/**
 * Read the last N trades from a strategy backtest CSV log.
 * @param {string} filename  - filename only (e.g. 'ATRTrendRSIConfluence_MNQ_MayOptimized.csv')
 * @param {number} [lastN=20]
 * @param {string} [csvDir]  - override CSV_DIR (used in tests)
 */
export function readBacktestCsv(filename, lastN = 20, csvDir = CSV_DIR) {
  const file = join(csvDir, filename);
  if (!existsSync(file)) {
    return { trades: [], summary: null, note: `CSV not found: ${file}` };
  }
  try {
    const lines = readFileSync(file, 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) return { trades: [], summary: null, note: 'CSV has no data rows' };

    const headers = lines[0].split(',').map((h) => h.trim());
    const rows = lines.slice(1).map((l) => {
      const vals = l.split(',').map((v) => v.trim());
      return Object.fromEntries(headers.map((h, i) => [h, vals[i] ?? '']));
    });

    // Summary — find PnL column by common name patterns
    const pnlKey = headers.find((h) => /^(pnl|profit|net|NetPnL|PnL)$/i.test(h));
    let netPnl = null;
    let wins = 0;
    let losses = 0;
    if (pnlKey) {
      const pnls = rows.map((r) => parseFloat(r[pnlKey])).filter((n) => !isNaN(n));
      netPnl = +pnls.reduce((a, b) => a + b, 0).toFixed(2);
      wins = pnls.filter((n) => n > 0).length;
      losses = pnls.filter((n) => n <= 0).length;
    }

    return {
      trades: rows.slice(-lastN),
      summary: {
        total: rows.length,
        netPnl,
        wins,
        losses,
        winRate: wins + losses > 0 ? +((wins / (wins + losses)) * 100).toFixed(1) : null,
      },
    };
  } catch (err) {
    return { trades: [], summary: null, note: err.message };
  }
}

// ── Daily snapshot ────────────────────────────────────────────────────────────

/**
 * Fan-out: account balance + positions + Markov regime for MNQ and MES.
 * Never throws — failed sub-calls return { error: message }.
 * @param {string} [accountId]
 */
export async function getDailySnapshot(accountId) {
  const [balance, positions, markovMnq, markovMes] = await Promise.allSettled([
    getAccountBalance(accountId),
    getPositions(accountId),
    Promise.resolve(readMarkovCsv('MNQ')),
    Promise.resolve(readMarkovCsv('MES')),
  ]);

  const unwrap = (r) =>
    r.status === 'fulfilled' ? r.value : { error: r.reason?.message ?? 'unknown error' };

  return {
    balance: unwrap(balance),
    positions: unwrap(positions),
    markov: {
      MNQ: unwrap(markovMnq),
      MES: unwrap(markovMes),
    },
  };
}
