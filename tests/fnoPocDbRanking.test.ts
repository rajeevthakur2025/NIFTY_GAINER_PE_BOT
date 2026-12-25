import assert from 'node:assert/strict';
import test from 'node:test';
import { rankFnoPocDbMovers } from '../src/utils/fnoPocDbRanking.ts';

const eligible = [
  { symbol: 'TCS', token: '101' },
  { symbol: 'INFY', token: '202' },
  { symbol: 'RELIANCE', token: '303' }
];

test('F&O POC DB ranking calculates gainers and losers from exact closes and current LTPs', () => {
  const result = rankFnoPocDbMovers(
    eligible,
    [
      { symbol: 'TCS', close: 100 },
      { symbol: 'INFY', close: 200 },
      { symbol: 'RELIANCE', close: 300 }
    ],
    [
      { token: '101', ltp: 110 },
      { token: '202', ltp: 180 },
      { token: '303', ltp: 300 }
    ],
    '2026-12-22'
  );

  assert.deepEqual(result.gainers.map(row => [row.rank, row.symbol, row.change, row.changePct]), [
    [1, 'TCS', 10, 10]
  ]);
  assert.deepEqual(result.losers.map(row => [row.rank, row.symbol, row.change, row.changePct]), [
    [1, 'INFY', -20, -10]
  ]);
  assert.equal(result.availableCount, 3);
  assert.equal(result.missingCloseCount, 0);
  assert.equal(result.missingQuoteCount, 0);
});

test('F&O POC DB ranking excludes missing exact closes and quotes with per-stock reasons', () => {
  const result = rankFnoPocDbMovers(
    eligible,
    [{ symbol: 'TCS', close: 100 }, { symbol: 'INFY', close: 200 }],
    [{ token: '101', ltp: 110 }, { token: '303', ltp: 300 }],
    '2026-12-22',
    new Map([['INFY', 'MStock quote batch failed.']])
  );

  assert.deepEqual(result.gainers.map(row => row.symbol), ['TCS']);
  assert.equal(result.availableCount, 1);
  assert.equal(result.missingCloseCount, 1);
  assert.equal(result.missingQuoteCount, 1);
  assert.deepEqual(result.unavailable.map(row => [row.symbol, row.reason]), [
    ['INFY', 'MStock quote batch failed.'],
    ['RELIANCE', 'Exact NSE_EQ/EQ Bhavcopy close for 2026-12-22 is unavailable; no older close was used.']
  ]);
});

test('F&O POC DB ranking does not include zero-change stocks in either movers list', () => {
  const result = rankFnoPocDbMovers(
    [{ symbol: 'TCS', token: '101' }],
    [{ symbol: 'TCS', close: 100 }],
    [{ token: '101', ltp: 100 }],
    '2026-12-22'
  );

  assert.equal(result.availableCount, 1);
  assert.deepEqual(result.gainers, []);
  assert.deepEqual(result.losers, []);
});