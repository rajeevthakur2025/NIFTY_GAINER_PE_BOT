import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildMStockDataDownloadRequest,
  validateMStockDataDownloadInput
} from '../src/utils/mstockDataDownloader.ts';

const latestDate = '2026-12-15';

describe('MStock data downloader request validation', () => {
  it('accepts a supported intraday interval and rejects arbitrary endpoint values', () => {
    assert.equal(validateMStockDataDownloadInput({
      operation: 'intraday', exchange: 'NSE', instrumentToken: '3045', interval: 'FIVE_MINUTE'
    }, latestDate), null);
    assert.match(String(validateMStockDataDownloadInput({
      operation: 'intraday', exchange: 'NSE', instrumentToken: '3045', interval: 'CUSTOM'
    }, latestDate)), /supported candle interval/);
    assert.match(String(validateMStockDataDownloadInput({
      operation: 'orders', exchange: 'NSE', instrumentToken: '3045'
    }, latestDate)), /supported MStock data endpoint/);
  });

  it('validates historical date order, future dates, and bounded request size', () => {
    const historical = { operation: 'historical', exchange: 'NSE', instrumentToken: '3045', interval: 'ONE_MINUTE' };
    assert.equal(validateMStockDataDownloadInput({ ...historical, fromDate: '2026-12-01', toDate: latestDate }, latestDate), null);
    assert.match(String(validateMStockDataDownloadInput({ ...historical, fromDate: '2026-12-02', toDate: '2026-12-01' }, latestDate)), /start date/);
    assert.match(String(validateMStockDataDownloadInput({ ...historical, fromDate: '2026-12-15', toDate: '2026-12-16' }, latestDate)), /on or before/);
    assert.match(String(validateMStockDataDownloadInput({ ...historical, fromDate: '2026-10-31', toDate: '2026-12-01' }, latestDate)), /31 calendar days/);
    assert.match(String(validateMStockDataDownloadInput({ ...historical, interval: 'ONE_DAY', fromDate: '2025-12-14', toDate: latestDate }, latestDate)), /366 calendar days/);
  });

  it('requires an allowed exchange, MStock token, and quote mode', () => {
    assert.match(String(validateMStockDataDownloadInput({
      operation: 'quote', exchange: 'BSE', instrumentToken: '3045', quoteMode: 'LTP'
    }, latestDate)), /Choose NSE or NFO/);
    assert.match(String(validateMStockDataDownloadInput({
      operation: 'quote', exchange: 'NSE', instrumentToken: '1;orders', quoteMode: 'LTP'
    }, latestDate)), /valid instrument/);
    assert.match(String(validateMStockDataDownloadInput({
      operation: 'quote', exchange: 'NSE', instrumentToken: '3045', quoteMode: 'FULL'
    }, latestDate)), /LTP or OHLC/);
  });
});

describe('MStock Type B data downloader request builder', () => {
  it('uses the numeric exchange code for intraday candles', () => {
    assert.deepEqual(buildMStockDataDownloadRequest({
      operation: 'intraday', exchange: 'NSE', instrumentToken: '3045', interval: 'ONE_MINUTE'
    }), {
      method: 'POST',
      path: '/openapi/typeb/instruments/intraday',
      parameters: { exchange: '1', symboltoken: '3045', interval: 'ONE_MINUTE' }
    });
  });

  it('uses a named exchange and date/time bounds for historical candles', () => {
    assert.deepEqual(buildMStockDataDownloadRequest({
      operation: 'historical', exchange: 'NFO', instrumentToken: '12345', interval: 'FIVE_MINUTE',
      fromDate: '2026-12-01', toDate: '2026-12-02'
    }), {
      method: 'POST',
      path: '/openapi/typeb/instruments/historical',
      parameters: {
        exchange: 'NFO', symboltoken: '12345', interval: 'FIVE_MINUTE',
        fromdate: '2026-12-01 09:15', todate: '2026-12-02 15:30'
      }
    });
  });

  it('builds a read-only LTP or OHLC quote request for the selected exchange', () => {
    assert.deepEqual(buildMStockDataDownloadRequest({
      operation: 'quote', exchange: 'NSE', instrumentToken: '3045', quoteMode: 'OHLC'
    }), {
      method: 'POST',
      path: '/openapi/typeb/instruments/quote',
      parameters: { mode: 'OHLC', exchangeTokens: { NSE: ['3045'] } }
    });
  });
});