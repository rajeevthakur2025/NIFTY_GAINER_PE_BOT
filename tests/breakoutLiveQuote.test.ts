import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  getIstDateString,
  isValidMStockEquityQuote,
  formatMStockProviderError,
  isFreshMStockCandle,
  isFreshMStockCandleSeries,
  LIVE_CANDLE_MAX_AGE_MS,
  mergeMStockSessionCandles,
  needsSessionPrefixBackfill,
  validateMStockIntradayCandles
} from '../src/breakout/liveQuote.ts';

const validHdfcQuote = {
  exchange: 'NSE',
  tradingSymbol: 'HDFCBANK-EQ',
  symbolToken: '1333',
  ltp: 879,
  open: 880,
  high: 885,
  low: 875,
  close: 878
};

describe('Breakout Scanner MStock quote validation', () => {
  it('accepts a positive, internally consistent quote for the requested token and symbol', () => {
    assert.equal(isValidMStockEquityQuote(validHdfcQuote, '1333', 'HDFCBANK'), true);
  });

  it('rejects quotes returned for a different instrument token or trading symbol', () => {
    assert.equal(isValidMStockEquityQuote(validHdfcQuote, '9999', 'HDFCBANK'), false);
    assert.equal(
      isValidMStockEquityQuote({ ...validHdfcQuote, tradingSymbol: 'SBIN-EQ' }, '1333', 'HDFCBANK'),
      false
    );
    assert.equal(isValidMStockEquityQuote({ ...validHdfcQuote, exchange: 'BSE' }, '1333', 'HDFCBANK'), false);
    assert.equal(isValidMStockEquityQuote({ ...validHdfcQuote, tradingSymbol: '' }, '1333', 'HDFCBANK'), false);
  });

  it('rejects missing prices and inconsistent OHLC ranges', () => {
    assert.equal(isValidMStockEquityQuote({ ...validHdfcQuote, ltp: 0 }, '1333', 'HDFCBANK'), false);
    assert.equal(isValidMStockEquityQuote({ ...validHdfcQuote, high: 878 }, '1333', 'HDFCBANK'), false);
    assert.equal(isValidMStockEquityQuote(null, '1333', 'HDFCBANK'), false);
    assert.equal(isValidMStockEquityQuote(validHdfcQuote, '', 'HDFCBANK'), false);
    assert.equal(isValidMStockEquityQuote({ ...validHdfcQuote, low: 881 }, '1333', 'HDFCBANK'), false);
  });
});

describe('MStock provider error display', () => {
  it('preserves the provider error code and message for the scanner notice', () => {
    assert.equal(
      formatMStockProviderError({
        status: false,
        message: 'Invalid exchange type. Valid exchange allowed are 1-NSE, 2-NFO, 3-CDS, 4-BSE and 5-BFO',
        errorcode: 'IA400',
        data: null
      }),
      'IA400: Invalid exchange type. Valid exchange allowed are 1-NSE, 2-NFO, 3-CDS, 4-BSE and 5-BFO'
    );
  });

  it('ignores absent error details and bounds provider text', () => {
    assert.equal(formatMStockProviderError({ status: false, data: null }), null);
    assert.equal(formatMStockProviderError({ message: 'Broker error\ncontinued' }), 'Broker error continued');
    assert.equal(formatMStockProviderError({ message: 'x'.repeat(500) })?.length, 400);
  });
});

describe('Breakout Scanner MStock intraday date validation', () => {
  const now = Date.parse('2026-12-15T05:36:30.000Z');
  const todayCandles = [
    ['2026-12-15 09:15', 100, 102, 99, 101, 1000],
    ['2026-12-15 09:16', 101, 103, 100, 102, 1200],
    ['2026-12-15 11:06', 102, 104, 101, 103, 1500]
  ];

  it('accepts candles stamped with the requested IST market date and a recent timestamp', () => {
    const result = validateMStockIntradayCandles(todayCandles, '2026-12-15', now);
    assert.equal(result.error, null);
    assert.equal(result.candles.length, 3);
    assert.equal(result.lastCandle?.time, '11:06:00');
    assert.equal(result.lastCandle?.close, 103);
  });

  it('rejects prior-date-only data and refuses stale latest candles', () => {
    const priorDate = validateMStockIntradayCandles(
      [['2026-12-14 11:06', 102, 104, 101, 103, 1500]],
      '2026-12-15',
      now
    );
    assert.match(priorDate.error || '', /dated 2026-12-15/);

    const stale = validateMStockIntradayCandles(
      [['2026-12-15 10:00', 102, 104, 101, 103, 1500]],
      '2026-12-15',
      now
    );
    assert.match(stale.error || '', /older than/);
  });

  it('rejects future, malformed, out-of-session, and inconsistent candles', () => {
    const result = validateMStockIntradayCandles([
      ['2026-12-15 11:07', 102, 104, 101, 103, 1500],
      ['2026-12-15 09:14', 102, 104, 101, 103, 1500],
      ['2026-12-15 11:06', 102, 100, 101, 103, 1500],
      ['not-a-time', 102, 104, 101, 103, 1500]
    ], '2026-12-15', now);
    assert.equal(result.error, 'No valid MStock candles dated 2026-12-15 were returned.');
    assert.equal(result.candles.length, 0);
  });

  it('derives the trading date using IST rather than the server local timezone', () => {
    assert.equal(getIstDateString(Date.parse('2026-12-14T18:31:00.000Z')), '2026-12-15');
    assert.equal(
      validateMStockIntradayCandles(
        [['2026-12-15T05:36:00Z', 102, 104, 101, 103, 1500]],
        '2026-12-15',
        now
      ).lastCandle?.time,
      '11:06:00'
    );
    assert.equal(LIVE_CANDLE_MAX_AGE_MS, 120_000);
  });

  it('fails closed on missing, future, wrong-date, and expired display timestamps', () => {
    assert.equal(isFreshMStockCandle('2026-12-15', now - 120_000, now), true);
    assert.equal(isFreshMStockCandle('2026-12-15', now - 120_001, now), false);
    assert.equal(isFreshMStockCandle('2026-12-15', undefined, now), false);
    assert.equal(isFreshMStockCandle('2026-12-15', now + 1, now), false);
    assert.equal(isFreshMStockCandle('2026-12-14', now, now), false);
  });

  it('accepts old candles within today history when only the latest candle is fresh', () => {
    const result = isFreshMStockCandleSeries([
      { time: '2026-12-15 09:15:00', timestamp: Date.parse('2026-12-15T03:45:00Z') },
      { time: '2026-12-15 11:06:00', timestamp: now - 30_000 }
    ], now);
    assert.equal(result, true);
    assert.equal(isFreshMStockCandleSeries([
      { time: '2026-12-15 09:15:00', timestamp: Date.parse('2026-12-15T03:45:00Z') },
      { time: '2026-12-15 11:04:00', timestamp: now - 121_000 }
    ], now), false);
    assert.equal(isFreshMStockCandleSeries([], now), false);
    assert.equal(isFreshMStockCandleSeries([null as any], now), false);
    assert.equal(isFreshMStockCandleSeries([
      { time: '2026-12-14 09:15:00', timestamp: now - 30_000 }
    ], now), false);
  });

  it('merges full-session historical prefix candles with rolling intraday candles without duplicates', () => {
    const t0 = Date.parse('2026-12-15T03:45:00.000Z'); // 09:15 IST
    const t1 = Date.parse('2026-12-15T04:15:00.000Z'); // 09:45 IST
    const t2 = Date.parse('2026-12-15T04:16:00.000Z'); // 09:46 IST
    const prefix = [
      { time: '09:15:00', timestamp: t0, open: 100, high: 102, low: 99, close: 101, volume: 1000 },
      { time: '09:45:00', timestamp: t1, open: 101, high: 103, low: 100, close: 102, volume: 500 }
    ];
    const live = [
      { time: '09:45:00', timestamp: t1, open: 101, high: 103.5, low: 100, close: 102.5, volume: 650 },
      { time: '09:46:00', timestamp: t2, open: 102.5, high: 104, low: 102, close: 103, volume: 700 }
    ];
    assert.equal(needsSessionPrefixBackfill(live, undefined), true);
    const merged = mergeMStockSessionCandles(prefix, live);
    assert.equal(merged.length, 3);
    assert.equal(merged[0].time, '09:15:00');
    assert.equal(merged[1].close, 102.5);
    assert.equal(needsSessionPrefixBackfill(live, merged), false);
  });
});