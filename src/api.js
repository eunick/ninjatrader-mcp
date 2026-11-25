import axios from 'axios';
import { readFileSync, existsSync, copyFileSync, readdirSync, statSync } from 'fs';
import { join, basename, dirname } from 'path';
import { fileURLToPath } from 'url';
import { config as dotenvConfig } from 'dotenv';

// Load .env from the directory of this script, regardless of process.cwd()
dotenvConfig({ path: join(dirname(fileURLToPath(import.meta.url)), '..', '.env') });

// NINJATRADER_LOCAL_URL=auto (or unset) -> http://<WSL default gateway>:7890, read fresh from /proc/net/route
// at startup. In WSL NAT mode the Windows host IP changes on every reboot, so a hardcoded IP goes stale.
function wslGatewayUrl(port = 7890) {
  try {
    for (const line of readFileSync('/proc/net/route', 'utf8').split('\n').slice(1)) {
      const f = line.trim().split(/\s+/);
      if (f.length > 2 && f[1] === '00000000') {
        const h = f[2];
        const ip = [6, 4, 2, 0].map(i => parseInt(h.substr(i, 2), 16)).join('.');
        return `http://${ip}:${port}`;
      }
    }
  } catch { /* not Linux/WSL */ }
  return `http://localhost:${port}`;
}
const _envUrl = (process.env.NINJATRADER_LOCAL_URL || '').trim();
export const BASE_URL = (!_envUrl || _envUrl.toLowerCase() === 'auto') ? wslGatewayUrl() : _envUrl;
export const CSV_DIR = process.env.BACKTEST_CSV_DIR || '/mnt/c/Claude_Trader/ninja-trade';

// ── NinjaScript deploy paths ──────────────────────────────────────────────────
const NINJASCRIPTS_SRC = process.env.NINJASCRIPTS_SRC ||
  '/home/eunick/ninja/ninja-scripts/ninjascripts';
const NT8_STRATEGIES_DIR = process.env.NT8_STRATEGIES_DIR ||
  '/mnt/c/Users/dcalu/OneDrive/Documents/NinjaTrader 8/bin/Custom/Strategies';

// ── HTTP helper ───────────────────────────────────────────────────────────────
async function request(method, path, data = null, timeoutMs = 10000) {
  try {
    const res = await axios({
      method,
      url: `${BASE_URL}${path}`,
      data,
      headers: { 'Content-Type': 'application/json' },
      timeout: timeoutMs,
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
  if (!accountId) {
    return request('GET', '/api/accounts/balances');
  }
  return request('GET', `/api/account/${encodeURIComponent(accountId)}/balance`);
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

// ── NinjaScript deploy ────────────────────────────────────────────────────────

/**
 * Copy a .cs file from the ninjascripts source dir to NT8 Strategies folder.
 * Both paths are accessible from WSL2 via the /mnt/c/ filesystem.
 */
export function copyStrategy(filename, srcDir = NINJASCRIPTS_SRC, destDir = NT8_STRATEGIES_DIR) {
  const name = basename(filename); // strip any directory prefix
  const src  = join(srcDir, name);
  const dest = join(destDir, name);
  if (!existsSync(src)) throw new Error(`Source file not found: ${src}`);
  copyFileSync(src, dest);
  return { success: true, filename: name, src, dest };
}

/**
 * Trigger NT8 NinjaScript compilation via the AddOn HTTP server.
 * NT8 compiles asynchronously — waitSeconds gives it time to finish.
 */
export const compileNinjaScript = (waitSeconds = 8) =>
  request('POST', '/api/ninjascript/compile', { waitSeconds }, (waitSeconds + 15) * 1000);

/**
 * Trigger NT8's built-in NinjaScript compiler via the NinjaScript Editor window (F5).
 * Auto-opens the editor if not already open. Detects completion via error.csv / DLL timestamp.
 */
export const compileNinjaScriptInternal = (waitSeconds = 90) =>
  request('POST', '/api/ninjascript/compile_internal', { waitSeconds }, (waitSeconds + 20) * 1000);

/**
 * Read compile errors from the NT8 error.csv written after a failed compile.
 * @param {string} [path] - override error.csv path (optional)
 */
export function getCompileErrors(path) {
  const qs = path ? `?path=${encodeURIComponent(path)}` : '';
  return request('GET', `/api/ninjascript/errors${qs}`);
}

/**
 * Open NT8 Strategy Analyzer, set strategy/instrument/dates, and auto-click Run.
 * Returns { opened, paramsSet, runClicked, vmProperties, config, next }
 * - runClicked=true means the backtest was started automatically.
 * - vmProperties lists the SA ViewModel fields (for debugging if runClicked=false).
 */
// 30s client timeout — the first run after the SA opens can exceed the default 10s,
// and a client-side timeout makes callers wrongly conclude the run failed.
export const runBacktest = (args) => request('POST', '/api/backtest/run', { ...args, timeout: 15000 }, 30000);

/**
 * Poll whether a backtest is currently running in the Strategy Analyzer.
 * Returns { running, strategy, elapsedSeconds, startedUtc }
 */
export const getBacktestStatus = () => request('GET', '/api/backtest/status');

/**
 * Read all [NinjaScriptProperty] values from the SA's current strategy template.
 * Call before nt_backtest_run to discover exact property names and current values.
 * Returns { strategy, paramCount, params: { name: { type, value } } }
 */
export const getBacktestParams = () => request('GET', '/api/backtest/params');

/**
 * Open the SA Optimization tab, set params, and auto-click Optimize.
 * args: { strategy, instrument, interval, from, to, method }
 * method: "Exhaustive" (default) | "Genetic"
 * Returns { opened, optimizeTabFound, paramsSet, runClicked, vmProperties, config, next }
 */
export const runOptimizer = (args) => request('POST', '/api/optimizer/run', args, 30000);

/**
 * Read optimizer results from the SA results DataGrid via WPF visual-tree reflection.
 * Call after runOptimizer completes (poll until optimizerRunning=false).
 * Returns { count, optimizerRunning, results: [ { param1, param2, ..., NetProfit, ... } ] }
 */
export const getOptimizerResults = () => request('GET', '/api/optimizer/results');

/**
 * Open the SA Walk Forward Optimization tab, set strategy/instrument/dates/WF params, click Run.
 * args: { strategy, instrument, interval, from, to, method, inSamplePct, periods }
 * inSamplePct: % of data used for in-sample (default 70)
 * periods: number of walk-forward segments (default 4)
 */
export const runWalkForward = (args) => request('POST', '/api/optimizer/walk_forward', args, 20000);

/**
 * Read Walk Forward results from the SA DataGrid.
 * Looks for IS/OOS/period columns first; falls back to profit/trade columns.
 */
export const getWalkForwardResults = () => request('GET', '/api/optimizer/walk_forward_results');

/**
 * Read-only diagnostic dump of the SA optimization state — tab properties,
 * BacktestType modes, commission templates, StrategyTemplate WFO/commission props.
 * @param {string} [backtestType] - optionally switch SA mode first (e.g. "WalkForward")
 */
export const inspectOptimizer = (backtestType) =>
  request(
    'GET',
    `/api/optimizer/inspect${backtestType ? `?backtestType=${encodeURIComponent(backtestType)}` : ''}`,
    null,
    20000,
  );

/**
 * Open the SA Multi-Objective Optimization tab, set strategy/instrument/dates, click Optimize.
 * args: { strategy, instrument, interval, from, to, method }
 * Fitness criteria are configured in the SA UI before calling this.
 */
export const runMultiObjective = (args) => request('POST', '/api/optimizer/multi_objective', args, 20000);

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
  // Since 2026-07-10 strategy CSVs carry an account suffix (<Strategy>_<Account>.csv,
  // e.g. _Backtest, _DEMO, _1307349). An exact-name match may be a STALE pre-suffix
  // file — always resolve to the NEWEST file matching <base>.csv or <base>_*.csv.
  const base = filename.replace(/\.csv$/i, '');
  let resolved = filename;
  try {
    const candidates = readdirSync(csvDir)
      .filter((f) => f === `${base}.csv` || (f.startsWith(`${base}_`) && f.endsWith('.csv')))
      .map((f) => ({ f, mtime: statSync(join(csvDir, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    if (candidates.length > 0) resolved = candidates[0].f;
  } catch { /* dir unreadable — fall through to exact-name behavior */ }

  const file = join(csvDir, resolved);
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
    const allRows = lines.slice(1).map((l) => {
      const vals = l.split(',').map((v) => v.trim());
      return Object.fromEntries(headers.map((h, i) => [h, vals[i] ?? '']));
    });

    // Strategy CSVs start with a PARAMS metadata row — only Type=TRADE rows are trades.
    const hasType = headers.includes('Type');
    const rows = hasType ? allRows.filter((r) => r.Type === 'TRADE') : allRows;
    const paramsRow = hasType ? allRows.find((r) => r.Type === 'PARAMS') ?? null : null;

    // Summary — find PnL column by common name patterns
    const pnlKey = headers.find((h) => /^(pnl|profit|net|NetPnL|PnL|PnL_Currency)$/i.test(h));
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
      csvFile: resolved,
      csvModified: new Date(statSync(file).mtimeMs).toISOString(),
      trades: rows.slice(-lastN),
      summary: {
        total: rows.length,
        netPnl,
        wins,
        losses,
        winRate: wins + losses > 0 ? +((wins / (wins + losses)) * 100).toFixed(1) : null,
      },
      // PARAMS snapshot — the parameter values that produced these results (2nd CSV column)
      params: paramsRow ? paramsRow[headers[1]] ?? null : null,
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
