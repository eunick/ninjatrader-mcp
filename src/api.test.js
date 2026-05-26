// src/api.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync, rmSync } from 'fs';
import { join } from 'path';
import { readMarkovCsv, readBacktestCsv } from './api.js';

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

// Cleanup
test.after(() => {
  rmSync(TMP, { recursive: true, force: true });
});
