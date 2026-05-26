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
    const msg =
      err.code === 'ECONNREFUSED'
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

// ── CSV readers (added in Task 3) ─────────────────────────────────────────────
// readMarkovCsv, readBacktestCsv, getDailySnapshot
