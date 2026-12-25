import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findExactFnoPreviousClose,
  getExpectedFnoPreviousWeekdayDate,
  mapFnoBhavcopyClosesToTokens,
  resolveFnoPreviousClose,
  selectFnoPreviousClose
} from '../src/utils/fnoPreviousClose.ts';

function candle(date: string, close: number): unknown[] {
  return [`${date} 15:30:00`, close, close, close, close, 0];
}

test('F&O previous close date is the previous weekday', () => {
  assert.equal(getExpectedFnoPreviousWeekdayDate('2026-12-22'), '2026-12-21');
  assert.equal(getExpectedFnoPreviousWeekdayDate('2026-12-21'), '2026-12-18');
  assert.equal(getExpectedFnoPreviousWeekdayDate('not-a-date'), null);
});

test('F&O previous close selection rejects an older date and accepts only the expected session', () => {
  const rows = [candle('2026-12-18', 100), candle('2026-12-21', 110)];

  assert.deepEqual(findExactFnoPreviousClose(rows, '2026-12-21'), { date: '2026-12-21', close: 110 });
  assert.equal(findExactFnoPreviousClose(rows, '2026-12-21').date, '2026-12-21');
  assert.equal(findExactFnoPreviousClose([candle('2026-12-18', 100)], '2026-12-21'), null);
  assert.equal(findExactFnoPreviousClose([candle('2026-12-21', 0)], '2026-12-21'), null);
});

test('F&O previous close selection prefers Bhavcopy and rejects stale cached closes', () => {
  assert.deepEqual(
    selectFnoPreviousClose('2026-12-21', 110, { date: '2026-12-21', close: 100 }),
    { previousClose: { date: '2026-12-21', close: 110 }, source: 'BHAVCOPY' }
  );
  assert.deepEqual(
    selectFnoPreviousClose('2026-12-21', null, { date: '2026-12-21', close: 100 }),
    { previousClose: { date: '2026-12-21', close: 100 }, source: 'MSTOCK' }
  );
  assert.equal(selectFnoPreviousClose('2026-12-21', 0, { date: '2026-12-18', close: 100 }), null);
});

test('F&O backtest maps exact-date Bhavcopy closes to archived equity tokens', () => {
  const closesByToken = mapFnoBhavcopyClosesToTokens('2026-12-21', new Map([
    ['TCS', '1001'],
    ['INFY', '1002']
  ]), [
    { symbol: ' tcs ', close: 4123.45 },
    { symbol: 'UNKNOWN', close: 100 },
    { symbol: 'INFY', close: 0 }
  ]);

  assert.deepEqual(closesByToken, { '1001': [{ date: '2026-12-21', close: 4123.45 }] });
});

test('F&O previous close retries the exact date when the range response only has stale candles', async () => {
  const calls: Array<[string, string]> = [];
  const result = await resolveFnoPreviousClose('2026-12-22', async (fromDate, toDate) => {
    calls.push([fromDate, toDate]);
    return {
      rows: fromDate === toDate
        ? [candle('2026-12-21', 110)]
        : [candle('2026-12-18', 100)]
    };
  });

  assert.deepEqual(calls, [
    ['2026-12-12', '2026-12-22'],
    ['2026-12-21', '2026-12-21']
  ]);
  assert.deepEqual(result, {
    expectedDate: '2026-12-21',
    previousClose: { date: '2026-12-21', close: 110 }
  });
});

test('F&O previous close fails closed when the exact-date retry also lacks the expected candle', async () => {
  const result = await resolveFnoPreviousClose('2026-12-22', async () => ({
    rows: [candle('2026-12-18', 100)]
  }));

  assert.equal(result.previousClose, null);
  assert.match(result.error || '', /Exact previous-session close for 2026-12-21 is unavailable/);
  assert.match(result.error || '', /older closes will not be used/);
});