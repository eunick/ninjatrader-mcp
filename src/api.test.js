// src/api.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync, rmSync } from 'fs';
import { join } from 'path';
import { readMarkovCsv, readBacktestCsv, buildRunBody, DEFAULT_SLIPPAGE_TICKS } from './api.js';
import { currentFrontMonth, normalizeInstrument } from './instrument.js';

const TMP = '/tmp/nt-mcp-test';
mkdirSync(TMP, { recursive: true });

// ── readMarkovCsv ─────────────────────────────────────────────────────────────

test('readMarkovCsv: missing file returns regime=unknown with note', () => {
  const result = readMarkovCsv('MNQ', '/tmp/nonexistent-dir-xyzzy');
  assert.equal(result.regime, 'unknown');
  assert.match(result.note, /CSV not found/);
});

test('readMarkovCsv: empty CSV (header only) returns regime=unknown', () => {
  writeFileSync(join(TMP, 'markov_regime_MNQ.csv'), 'Date,Regime,Signal,BullProb,BearProb,SidewaysProb,IsReady\n');
  const result = readMarkovCsv('MNQ', TMP);
  assert.equal(result.regime, 'unknown');
});

test('readMarkovCsv: returns most recent row as object', () => {
  writeFileSync(
    join(TMP, 'markov_regime_MES.csv'),
    [
      'Date,Regime,Signal,BullProb,BearProb,SidewaysProb,IsReady',
      '2026-05-22,Sideways,0.50,0.30,0.20,0.50,True',
      '2026-05-23,Bull,0.85,0.80,0.05,0.15,True',
    ].join('\n'),
  );
  const result = readMarkovCsv('MES', TMP);
  assert.equal(result.Regime, 'Bull');
  assert.equal(result.Date, '2026-05-23');
  assert.equal(result.Signal, '0.85');
  assert.equal(result.IsReady, 'True');
});

test('readMarkovCsv: instrument name is uppercased', () => {
  const result = readMarkovCsv('mes', TMP); // lowercase input
  assert.equal(result.Regime, 'Bull');      // same file as above
});

// ── readBacktestCsv ───────────────────────────────────────────────────────────

test('readBacktestCsv: missing file returns empty trades with note', () => {
  const result = readBacktestCsv('nonexistent.csv', 20, TMP);
  assert.deepEqual(result.trades, []);
  assert.equal(result.summary, null);
  assert.match(result.note, /CSV not found/);
});

test('readBacktestCsv: parses trades and computes summary', () => {
  writeFileSync(
    join(TMP, 'test_strategy.csv'),
    [
      'EntryTime,ExitTime,Direction,PnL,ExitType',
      '2026-05-20 09:35,2026-05-20 09:50,Long,120.00,TP',
      '2026-05-20 10:10,2026-05-20 10:25,Long,-80.00,SL',
      '2026-05-20 11:00,2026-05-20 11:15,Short,60.00,TP',
    ].join('\n'),
  );
  const result = readBacktestCsv('test_strategy.csv', 20, TMP);
  assert.equal(result.trades.length, 3);
  assert.equal(result.summary.total, 3);
  assert.equal(result.summary.netPnl, 100.00);
  assert.equal(result.summary.wins, 2);
  assert.equal(result.summary.losses, 1);
  assert.equal(result.summary.winRate, 66.7);
});

test('readBacktestCsv: lastN limits returned trades', () => {
  // file has 3 rows (from previous test), request only last 2
  const result = readBacktestCsv('test_strategy.csv', 2, TMP);
  assert.equal(result.trades.length, 2);
  assert.equal(result.summary.total, 3); // summary covers ALL rows
  assert.equal(result.trades[0].Direction, 'Long');  // second row
  assert.equal(result.trades[1].Direction, 'Short'); // third row
});

test('readBacktestCsv: no PnL column → netPnl is null', () => {
  writeFileSync(
    join(TMP, 'no_pnl.csv'),
    ['EntryTime,ExitTime,Direction', '2026-05-20 09:35,2026-05-20 09:50,Long'].join('\n'),
  );
  const result = readBacktestCsv('no_pnl.csv', 20, TMP);
  assert.equal(result.summary.netPnl, null);
  assert.equal(result.summary.winRate, null);
});

test('readBacktestCsv: PARAMS row is excluded from trades and summary, returned as params', () => {
  writeFileSync(
    join(TMP, 'with_params.csv'),
    [
      'Type,Date,Time,Direction,Entry,Exit,PnL,ExitReason',
      'PARAMS,Spike=80 Trail=120,2026-07-05 00:43,,,,,',
      'TRADE,2026-06-15,09:36,LONG,30632.25,30776.00,145.60,EClose',
      'TRADE,2026-06-16,09:48,LONG,30829.50,30805.25,-134.90,Stop loss',
    ].join('\n'),
  );
  const result = readBacktestCsv('with_params.csv', 20, TMP);
  assert.equal(result.summary.total, 2);          // not 3 — PARAMS row excluded
  assert.equal(result.trades.length, 2);
  assert.equal(result.summary.wins, 1);
  assert.equal(result.summary.losses, 1);
  assert.equal(result.summary.netPnl, 10.7);
  assert.equal(result.params, 'Spike=80 Trail=120');
});

// ── currentFrontMonth / normalizeInstrument ───────────────────────────────────

test('currentFrontMonth: rolls JUN→SEP on 2026-06-12 (7 days before 3rd-Friday expiry)', () => {
  assert.equal(currentFrontMonth(new Date('2026-06-11T12:00:00')), 'JUN26');
  assert.equal(currentFrontMonth(new Date('2026-06-12T12:00:00')), 'SEP26');
  assert.equal(currentFrontMonth(new Date('2026-07-05T12:00:00')), 'SEP26');
  assert.equal(currentFrontMonth(new Date('2026-12-20T12:00:00')), 'MAR27');
});

const NOW = new Date('2026-07-05T12:00:00'); // front month = SEP26

test('normalizeInstrument: derives root + front month from strategy name', () => {
  const r = normalizeInstrument({ strategy: 'OpenSpike_Rev_MNQ_1Min' }, NOW);
  assert.equal(r.instrument, 'MNQ SEP26');
});

test('normalizeInstrument: bare root gets front month appended', () => {
  assert.equal(normalizeInstrument({ instrument: 'mnq' }, NOW).instrument, 'MNQ SEP26');
  assert.equal(normalizeInstrument({ instrument: 'MES' }, NOW).instrument, 'MES SEP26');
});

test('normalizeInstrument: NT8 numeric style is converted', () => {
  assert.equal(normalizeInstrument({ instrument: 'MNQ 09-26' }, NOW).instrument, 'MNQ SEP26');
});

test('normalizeInstrument: expired contract auto-rolls to front month', () => {
  assert.equal(normalizeInstrument({ instrument: 'MNQ JUN26' }, NOW).instrument, 'MNQ SEP26');
});

test('normalizeInstrument: pinContract=true keeps an expired contract', () => {
  const r = normalizeInstrument({ instrument: 'MNQ JUN26', pinContract: true }, NOW);
  assert.equal(r.instrument, 'MNQ JUN26');
  assert.ok(!('pinContract' in r)); // consumed, not forwarded to NT8
});

test('normalizeInstrument: current and future contracts pass through', () => {
  assert.equal(normalizeInstrument({ instrument: 'MNQ SEP26' }, NOW).instrument, 'MNQ SEP26');
  assert.equal(normalizeInstrument({ instrument: 'MNQ DEC26' }, NOW).instrument, 'MNQ DEC26');
});

test('normalizeInstrument: underivable strategy name throws a clear error', () => {
  assert.throws(() => normalizeInstrument({ strategy: 'SomeStrategy' }, NOW), /_MNQ_ or _MES_/);
});

// ── buildRunBody (v2.5.0 run-settings plumbing) ──────────────────────────────

test('buildRunBody: slippage defaults to 1 tick and lands in execution, not params', () => {
  const b = buildRunBody({ strategy: 'S', params: { Slippage: 9 } }, 'Backtest');
  assert.equal(DEFAULT_SLIPPAGE_TICKS, 1);
  assert.deepEqual(b.execution, { slippage: 1 });
  assert.deepEqual(b.params, { Slippage: 9 }); // a strategy property of the same name is untouched
  assert.ok(!('optimizer' in b));
});

test('buildRunBody: explicit slippage 0 is kept (legacy comparability)', () => {
  assert.equal(buildRunBody({ strategy: 'S', slippage: 0 }, 'Backtest').execution.slippage, 0);
});

test('buildRunBody: fill settings go to execution', () => {
  const b = buildRunBody({ strategy: 'S', orderFillResolution: 'High', fillResolutionType: 'Minute',
    fillResolutionValue: 1, fillLimitOnTouch: false }, 'Backtest');
  assert.deepEqual(b.execution, { slippage: 1, orderFillResolution: 'High', fillResolutionType: 'Minute',
    fillResolutionValue: 1, fillLimitOnTouch: false });
});

test('buildRunBody: optimizer type/fitness/settings/objectives nest under optimizer', () => {
  const b = buildRunBody({ strategy: 'S', method: 'Genetic', fitness: 'MaxSharpeRatio',
    optimizerSettings: { Generations: 3 }, objectives: ['MaxNetProfit', 'MinDrawDown'] }, 'Optimize');
  assert.deepEqual(b.optimizer, { type: 'Genetic', fitness: 'MaxSharpeRatio', settings: { Generations: 3 },
    objectives: ['MaxNetProfit', 'MinDrawDown'] });
  assert.ok(!('method' in b) && !('fitness' in b));
});

test('buildRunBody: Backtest mode never sends an optimizer block', () => {
  assert.ok(!('optimizer' in buildRunBody({ strategy: 'S', method: 'Genetic' }, 'Backtest')));
});

// Cleanup
test.after(() => {
  rmSync(TMP, { recursive: true, force: true });
});
