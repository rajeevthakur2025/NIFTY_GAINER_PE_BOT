import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildPreviousCloseByCandleDate,
  getMStockCandleRows,
  getMStockPreviousCloseLookupRange
} from '../src/utils/mstockPreviousClose.ts';

const now = Date.parse('2026-12-16T12:00:00+05:30');

describe('MStock previous close enrichment', () => {
  it('extracts candle rows from both provider response shapes and ignores malformed payloads', () => {
    const candle = ['2026-12-15 09:15:00', 110, 112, 109, 111, 1000];
    assert.deepEqual(getMStockCandleRows({ data: { candles: [candle] } }), [candle]);
    assert.deepEqual(getMStockCandleRows({ data: [candle] }), [candle]);
    assert.deepEqual(getMStockCandleRows({ data: { candles: 'invalid' } }), []);
    assert.deepEqual(getMStockCandleRows(null), []);
  });
  it('uses the latest earlier daily candle for each candle date, skipping non-trading days', () => {
    const candleRows = [
      ['2026-12-15 09:15:00', 110, 112, 109, 111, 1000],
      ['2026-12-16 09:15:00', 120, 122, 119, 121, 1500]
    ];
    const dailyRows = [
      ['2026-12-11 00:00:00', 98, 101, 97, 99, 5000],
      ['2026-12-12 00:00:00', 99, 102, 98, 100, 6000],
      ['2026-12-15 00:00:00', 110, 112, 109, 111, 7000],
      ['2026-12-16 00:00:00', 120, 122, 119, 121, 8000]
    ];

    assert.deepEqual(buildPreviousCloseByCandleDate(candleRows, dailyRows, now), {
      '2026-12-15': { date: '2026-12-12', close: 100 },
      '2026-12-16': { date: '2026-12-15', close: 111 }
    });
  });

  it('marks previous close unavailable when no valid earlier daily candle exists', () => {
    const candles = [['2026-12-15 09:15:00', 110, 112, 109, 111, 1000]];
    const dailyRows = [
      ['2026-12-15 00:00:00', 110, 112, 109, 111, 7000],
      ['2026-12-14 00:00:00', 110, 108, 111, 109, 7000],
      ['2026-12-16 00:00:00', 120, 122, 119, 121, 8000]
    ];

    assert.deepEqual(buildPreviousCloseByCandleDate(candles, dailyRows, now), { '2026-12-15': null });
  });

  it('excludes future-dated daily candles from the lookup', () => {
    const candles = [['2026-12-15 09:15:00', 110, 112, 109, 111, 1000]];
    const futureDailyRows = [['2026-12-16 00:00:00', 120, 122, 119, 121, 8000]];

    assert.deepEqual(buildPreviousCloseByCandleDate(candles, futureDailyRows, now), { '2026-12-15': null });
  });

  it('requests a bounded prior daily history range for intraday and historical candles', () => {
    assert.deepEqual(getMStockPreviousCloseLookupRange({
      operation: 'intraday', exchange: 'NSE', instrumentToken: '3045', interval: 'ONE_MINUTE'
    }, '2026-12-15'), { fromDate: '2026-11-14', toDate: '2026-12-15' });

    assert.deepEqual(getMStockPreviousCloseLookupRange({
      operation: 'historical', exchange: 'NSE', instrumentToken: '3045', interval: 'ONE_DAY',
      fromDate: '2026-12-01', toDate: '2026-12-15'
    }, '2026-12-15'), { fromDate: '2026-10-31', toDate: '2026-12-01' });

    assert.deepEqual(getMStockPreviousCloseLookupRange({
      operation: 'historical', exchange: 'NSE', instrumentToken: '3045', interval: 'FIVE_MINUTE',
      fromDate: '2026-12-01', toDate: '2026-12-15'
    }, '2026-12-15'), { fromDate: '2026-10-31', toDate: '2026-12-15' });
    assert.equal(getMStockPreviousCloseLookupRange({
      operation: 'quote', exchange: 'NSE', instrumentToken: '3045'
    }, '2026-12-15'), null);
    assert.equal(getMStockPreviousCloseLookupRange({
      operation: 'historical', exchange: 'NSE', instrumentToken: '3045', interval: 'ONE_MINUTE'
    }, '2026-12-15'), null);
  });
});