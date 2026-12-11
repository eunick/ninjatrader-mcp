import axios from 'axios';
import { readFileSync, existsSync, copyFileSync, readdirSync, statSync, mkdirSync, appendFileSync } from 'fs';
import { join, basename, dirname } from 'path';
import { fileURLToPath } from 'url';
import { config as dotenvConfig } from 'dotenv';

// Load .env from the directory of this script, regardless of process.cwd()
// quiet: dotenv 17 prints a banner to stdout, which is the MCP stdio channel
dotenvConfig({ path: join(dirname(fileURLToPath(import.meta.url)), '..', '.env'), quiet: true });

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
// Auto-detect the LOCAL NT8 Strategies folder: the Windows user name differs per PC (dcalu vs eunick) and
// Documents may or may not be under OneDrive. Override with NT8_STRATEGIES_DIR.
function detectNt8StrategiesDir() {
  const tails = ['OneDrive/Documents/NinjaTrader 8/bin/Custom/Strategies', 'Documents/NinjaTrader 8/bin/Custom/Strategies'];
  try {
    for (const user of readdirSync('/mnt/c/Users')) {
      for (const t of tails) {
        const d = join('/mnt/c/Users', user, t);
        if (existsSync(d)) return d;
      }
    }
  } catch { /* not WSL */ }
  return '/mnt/c/Users/Public/Documents/NinjaTrader 8/bin/Custom/Strategies';
}
export const NT8_STRATEGIES_DIR = process.env.NT8_STRATEGIES_DIR || detectNt8StrategiesDir();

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
export const runBacktest = (args) =>
  request('POST', '/api/backtest/run', { ...buildRunBody(args, 'Backtest'), timeout: 15000 }, 60000);

// ── Run-settings plumbing (v2.5.0) ────────────────────────────────────────────
// MCP args are flat; the AddOn takes nested "execution" / "optimizer" objects so the names can never collide
// with a strategy property inside "params". Slippage defaults to 1 tick (user decision 2026-12-12: the SA
// template default is 0, which makes every NT8 result optimistic vs the 1-tick research cost model).
export const DEFAULT_SLIPPAGE_TICKS = 1;
const EXEC_KEYS = ['orderFillResolution', 'fillResolutionType', 'fillResolutionValue', 'fillLimitOnTouch', 'fillType'];

export function buildRunBody(args = {}, mode = 'Backtest') {
  const {
    slippage, orderFillResolution, fillResolutionType, fillResolutionValue, fillLimitOnTouch, fillType,
    method, fitness, objectives, optimizerSettings, ...rest
  } = args;
  const execution = { slippage: slippage ?? DEFAULT_SLIPPAGE_TICKS };
  const given = { orderFillResolution, fillResolutionType, fillResolutionValue, fillLimitOnTouch, fillType };
  for (const k of EXEC_KEYS) if (given[k] !== undefined) execution[k] = given[k];
  const body = { ...rest, execution };
  if (mode !== 'Backtest') {
    const optimizer = {};
    if (method) optimizer.type = method;
    if (fitness) optimizer.fitness = fitness;
    if (objectives?.length) optimizer.objectives = objectives;
    if (optimizerSettings && Object.keys(optimizerSettings).length) optimizer.settings = optimizerSettings;
    if (Object.keys(optimizer).length) body.optimizer = optimizer;
  }
  return body;
}

const resultsQs = ({ top, compact = true, raw = false } = {}, defTop) =>
  `?top=${top ?? defTop}&compact=${compact ? 1 : 0}${raw ? '&raw=1' : ''}`;

/** SA's own metrics for the newest Backtest entry (stale=true → your run has not posted yet). */
export const getBacktestResults = (opts = {}) =>
  request('GET', `/api/backtest/results${resultsQs(opts, 1)}`, null, 60000);

/** Close NT8 message-box popups left by a failed automated run; returns their text. */
export const dismissPopups = () => request('POST', '/api/debug/dismiss_popups', {}, 20000);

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
export const runOptimizer = (args) => request('POST', '/api/optimizer/run', buildRunBody(args, 'Optimize'), 60000);

/**
 * Read optimizer results from the SA results DataGrid via WPF visual-tree reflection.
 * Call after runOptimizer completes (poll until optimizerRunning=false).
 * Returns { count, optimizerRunning, results: [ { param1, param2, ..., NetProfit, ... } ] }
 */
export const getOptimizerResults = (opts = {}) =>
  request('GET', `/api/optimizer/results${resultsQs(opts, 25)}`, null, 60000);

/**
 * Open the SA Walk Forward Optimization tab, set strategy/instrument/dates/WF params, click Run.
 * args: { strategy, instrument, interval, from, to, method, inSamplePct, periods }
 * inSamplePct: % of data used for in-sample (default 70)
 * periods: number of walk-forward segments (default 4)
 */
export const runWalkForward = (args) =>
  request('POST', '/api/optimizer/walk_forward', buildRunBody(args, 'WalkForward'), 60000);

/**
 * Read Walk Forward results from the SA DataGrid.
 * Looks for IS/OOS/period columns first; falls back to profit/trade columns.
 */
export async function getWalkForwardResults(opts = {}) {
  const r = await request('GET', `/api/optimizer/walk_forward_results${resultsQs(opts, 50)}`, null, 60000);
  const act = r?.meta?.action ?? '';
  if (act && !/walk/i.test(act))
    r.warning = `Newest Strategy Analyzer entry is a ${act} run, not a walk-forward — no WFO has posted yet.`;
  return r;
}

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
export const runMultiObjective = (args) =>
  request('POST', '/api/optimizer/multi_objective', buildRunBody(args, 'MultiObjective'), 60000);

// ── confirm best (v2.5.0) ─────────────────────────────────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Re-run the best optimizer row as a single Backtest with its FULL paramsMap (NT8 carries unpassed values
 * over), the same instrument/dates/interval, and the given execution settings; check it reconciles with the
 * sweep row; archive the strategy CSV; append optimizer_ledger.csv. rankBy: any numeric row field.
 */
export async function confirmBest({ rankBy = 'TotalNetProfit', minTrades = 1, interval, slippage,
  orderFillResolution, commissionTemplate, waitSeconds = 600 } = {}) {
  const r = await getOptimizerResults({ top: 0 });
  if (r.runInProgress || r.optimizerRunning) throw new Error('Optimizer still running — wait, then retry.');
  const meta = r.meta || {};
  if (!/optimi|multi/i.test(meta.action || ''))
    throw new Error(`Newest SA entry is '${meta.action}', not an optimization — nothing to confirm.`);
  const rows = (r.results || []).filter((x) => x.wfSummary !== 'True' && (x.TotalNumTrades ?? 0) >= minTrades);
  if (!rows.length) throw new Error('No optimizer rows meet minTrades.');
  const val = (x) => (typeof x[rankBy] === 'number' ? x[rankBy] : x.metrics?.[rankBy] ?? -Infinity);
  const best = rows.reduce((a, b) => (val(b) > val(a) ? b : a));
  const iv = interval ?? String(meta.dataSeries || '').match(/^(\d+)\s*Minute/i)?.[1] ?? '10';
  const started = Date.now();
  const run = await runBacktest({
    strategy: meta.strategy, instrument: meta.instrument, interval: iv, from: meta.from, to: meta.to,
    params: best.paramsMap, slippage: slippage ?? Number(meta.execution?.slippage ?? DEFAULT_SLIPPAGE_TICKS),
    orderFillResolution: orderFillResolution ?? (meta.execution?.fillType || undefined),
    commissionTemplate: commissionTemplate ?? meta.commissionTemplate,
  });
  if (!run.runStarted) return { error: 'Confirm backtest did not start', run };
  let bt = null;
  for (const deadline = Date.now() + waitSeconds * 1000; Date.now() < deadline;) {
    await sleep(4000);
    const st = await getBacktestStatus().catch(() => ({ running: true }));
    if (st.running) continue;
    bt = await getBacktestResults({ top: 1 }).catch(() => null);
    if (bt && !bt.stale && !bt.runInProgress && bt.results?.length) break;
    bt = null;
  }
  if (!bt) return { error: 'Timed out waiting for the confirm backtest', best };
  const row = bt.results[0];
  const reconciled = row.TotalNumTrades === best.TotalNumTrades
    && Math.abs((row.TotalNetProfit ?? 0) - (best.TotalNetProfit ?? 0)) <= 1;
  // Archive the strategy CSV written by the single backtest (sweeps leave it at the LAST iteration)
  let csvArchive = null;
  try {
    const cands = readdirSync(CSV_DIR)
      .filter((f) => f.startsWith(meta.strategy) && f.endsWith('.csv') && !f.includes('_archive_'))
      .map((f) => ({ f, m: statSync(join(CSV_DIR, f)).mtimeMs }))
      .filter((x) => x.m >= started - 2000)
      .sort((a, b) => b.m - a.m);
    if (cands.length) {
      const outDir = join(CSV_DIR, 'optimizer_best');
      mkdirSync(outDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
      csvArchive = join(outDir, `${meta.strategy}_${stamp}.csv`);
      copyFileSync(join(CSV_DIR, cands[0].f), csvArchive);
    }
  } catch { /* strategy may not write a CSV — NT8 metrics are still authoritative */ }
  const ledger = join(CSV_DIR, 'optimizer_ledger.csv');
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  if (!existsSync(ledger))
    appendFileSync(ledger, 'date,strategy,instrument,interval,from,to,rankBy,slippage,fill,sweepTrades,sweepNet,'
      + 'confirmTrades,confirmNet,confirmPF,confirmMaxDD,reconciled,params,csvArchive\n');
  appendFileSync(ledger, [new Date().toISOString(), meta.strategy, meta.instrument, iv, meta.from, meta.to, rankBy,
    bt.meta?.execution?.slippage, bt.meta?.execution?.fillType, best.TotalNumTrades, best.TotalNetProfit,
    row.TotalNumTrades, row.TotalNetProfit, row.ProfitFactor, row.MaxDrawdown, reconciled,
    JSON.stringify(best.paramsMap), csvArchive].map(q).join(',') + '\n');
  return { reconciled, rankBy, best, confirm: row, confirmMeta: bt.meta, csvArchive, ledger,
    note: reconciled ? 'Backtest reproduces the sweep row.'
      : 'Does NOT reconcile — check execution settings (slippage/fill) match the sweep, and the PARAMS row.' };
}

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
