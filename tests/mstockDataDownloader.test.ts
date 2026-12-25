import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildMStockDataDownloadRequest,
  createMStockRequestPacer,
  findMStockIndexInstrument,
  getMStockRequestPacingIntervalMs,
  getMStockBulkPersistenceStatus,
  getMStockBulkPersistenceTable,
  getMStockRateLimitDelayMs,
  normalizeMStockBulkPersistenceResponse,
  retryMStockRateLimitedRequest,
  getDownloaderIntradayMaxAgeMs,
  MAX_MSTOCK_MULTI_HISTORICAL_CONTRACTS,
  MSTOCK_INDEX_BASKETS,
  MSTOCK_INDEX_INSTRUMENTS,
  normalizeMStockBulkCandleRow,
  validateMStockBulkIndexDownloadInput,
  validateMStockDataDownloadInput,
  toggleMStockInstrumentSelection
} from '../src/utils/mstockDataDownloader.ts';

const latestDate = '2026-12-15';

describe('MStock multi-contract selection', () => {
  it('toggles contracts by exchange and token and enforces the selection limit', () => {
    const contracts = Array.from({ length: MAX_MSTOCK_MULTI_HISTORICAL_CONTRACTS + 1 }, (_, index) => ({
      token: String(index + 1),
      exchange: 'NFO'
    }));
    let selected = toggleMStockInstrumentSelection([], contracts[0]);
    selected = toggleMStockInstrumentSelection(selected, contracts[1]);
    assert.deepEqual(selected, contracts.slice(0, 2));
    selected = toggleMStockInstrumentSelection(selected, { ...contracts[0] });
    assert.deepEqual(selected, [contracts[1]]);

    selected = contracts.slice(0, MAX_MSTOCK_MULTI_HISTORICAL_CONTRACTS);
    assert.equal(toggleMStockInstrumentSelection(selected, contracts[MAX_MSTOCK_MULTI_HISTORICAL_CONTRACTS]), selected);
  });
});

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
    assert.equal(validateMStockDataDownloadInput({
      operation: 'quote', exchange: 'NSE', instrumentToken: '3045', quoteMode: 'LTP'
    }, latestDate), null);
    assert.equal(validateMStockDataDownloadInput({
      operation: 'quote', exchange: 'NFO', instrumentToken: '3045', quoteMode: 'OHLC'
    }, latestDate), null);
    assert.match(String(validateMStockDataDownloadInput(null, latestDate)), /request is required/);
    assert.match(String(validateMStockDataDownloadInput({
      operation: 'historical', exchange: 'NSE', instrumentToken: '3045', interval: 'ONE_MINUTE',
      fromDate: '2026-02-30', toDate: latestDate
    }, latestDate)), /valid historical/);
  });
});

describe('MStock bulk index downloader', () => {
  it('uses the published per-second data and quote API request limits', () => {
    assert.equal(getMStockRequestPacingIntervalMs('/openapi/typeb/instruments/historical'), 1000);
    assert.equal(getMStockRequestPacingIntervalMs('/openapi/typea/instruments/intraday/NSE/3045/minute'), 1000);
    assert.equal(getMStockRequestPacingIntervalMs('/openapi/typeb/instruments/quote'), 50);
    assert.equal(getMStockRequestPacingIntervalMs('/openapi/typea/instruments/quote/ohlc'), 50);
    assert.equal(getMStockRequestPacingIntervalMs('/openapi/typeb/orders'), 0);
    assert.equal(getMStockRequestPacingIntervalMs('/openapi/typeb/getoptionchainmaster'), 1000);
    assert.equal(getMStockRequestPacingIntervalMs(''), 0);
  });

  it('paces concurrent requests at least the configured interval apart', async () => {
    let now = 1000;
    const waits: number[] = [];
    const pace = createMStockRequestPacer(1000, async delayMs => {
      waits.push(delayMs);
      now += delayMs;
    }, () => now);

    await Promise.all([pace(), pace(), pace()]);
    assert.deepEqual(waits, [1000, 1000]);

    now += 1500;
    await pace();
    assert.deepEqual(waits, [1000, 1000]);

    const immediatePace = createMStockRequestPacer(0, async () => {});
    await Promise.all([immediatePace(), immediatePace()]);
  });

  it('retries rate-limited requests using Retry-After and returns the successful response', async () => {
    let calls = 0;
    const waits: number[] = [];
    const response = await retryMStockRateLimitedRequest(async () => {
      calls += 1;
      return calls < 3
        ? { status: 429, retryAfter: '2' }
        : { status: 200, retryAfter: undefined };
    }, async delayMs => { waits.push(delayMs); });

    assert.equal(calls, 3);
    assert.deepEqual(waits, [2000, 2000]);
    assert.equal(response.status, 200);
  });

  it('uses bounded exponential backoff when Retry-After is absent or invalid', () => {
    assert.equal(getMStockRateLimitDelayMs(undefined, 0), 1000);
    assert.equal(getMStockRateLimitDelayMs('not-a-delay', 1), 2000);
    assert.equal(getMStockRateLimitDelayMs('120', 0), 120000);
    assert.equal(
      getMStockRateLimitDelayMs('Wed, 21 Oct 2015 07:28:00 GMT', 0, Date.parse('Wed, 21 Oct 2015 07:27:55 GMT')),
      5000
    );
  });

  it('stops retrying after the configured limit instead of looping forever', async () => {
    let calls = 0;
    const waits: number[] = [];
    const response = await retryMStockRateLimitedRequest(async () => {
      calls += 1;
      return { status: 429, retryAfter: undefined };
    }, async delayMs => { waits.push(delayMs); }, 2);

    assert.equal(calls, 3);
    assert.deepEqual(waits, [1000, 2000]);
    assert.equal(response.status, 429);
  });

  it('does not retry responses other than HTTP 429', async () => {
    let calls = 0;
    const waits: number[] = [];
    const response = await retryMStockRateLimitedRequest(async () => {
      calls += 1;
      return { status: 503, retryAfter: '2' };
    }, async delayMs => { waits.push(delayMs); });

    assert.equal(calls, 1);
    assert.deepEqual(waits, []);
    assert.equal(response.status, 503);
  });

  it('routes daily OHLC persistence separately from minute candle data', () => {
    assert.equal(getMStockBulkPersistenceTable('ONE_DAY'), 'RAW_MSTOCK_OHLC');
    assert.equal(getMStockBulkPersistenceTable('ONE_MINUTE'), 'RAW_MSTOCK_CANDLES');
  });

  it('only considers fully verified writes with no errors a successful bulk persistence', () => {
    assert.equal(getMStockBulkPersistenceStatus(46, 46, 0), 'SUCCESS');
    assert.equal(getMStockBulkPersistenceStatus(46, 0, 0), 'FAILED');
    assert.equal(getMStockBulkPersistenceStatus(46, 20, 1), 'PARTIAL');
    assert.equal(getMStockBulkPersistenceStatus(0, 0, 0), 'FAILED');
  });

  it('rejects success responses with zero verified rows or the wrong destination table', () => {
    const failedResponse = { ok: false, targetTable: 'RAW_MSTOCK_OHLC', rowsWritten: 0, error: 'Import failed.' };
    assert.equal(normalizeMStockBulkPersistenceResponse(failedResponse, 'RAW_MSTOCK_OHLC'), failedResponse);
    assert.deepEqual(normalizeMStockBulkPersistenceResponse({
      ok: true, targetTable: 'RAW_MSTOCK_OHLC', rowsWritten: 14
    }, 'RAW_MSTOCK_OHLC'), {
      ok: true, targetTable: 'RAW_MSTOCK_OHLC', rowsWritten: 14
    });
    assert.deepEqual(normalizeMStockBulkPersistenceResponse({
      ok: true, targetTable: 'RAW_MSTOCK_OHLC', rowsWritten: 0
    }, 'RAW_MSTOCK_OHLC'), {
      ok: false,
      targetTable: 'RAW_MSTOCK_OHLC',
      rowsWritten: 0,
      error: 'The server reported success but confirmed 0 rows in RAW_MSTOCK_OHLC.'
    });
    assert.deepEqual(normalizeMStockBulkPersistenceResponse({
      ok: true, targetTable: 'RAW_MSTOCK_CANDLES', rowsWritten: 14
    }, 'RAW_MSTOCK_OHLC'), {
      ok: false,
      targetTable: 'RAW_MSTOCK_CANDLES',
      rowsWritten: 14,
      error: 'The server reported success but confirmed 14 rows for RAW_MSTOCK_CANDLES; expected RAW_MSTOCK_OHLC.'
    });
  });

  it('defines distinct constituent lists for NIFTY50 (50), BANKNIFTY (12), and SENSEX (30)', () => {
    assert.equal(new Set(MSTOCK_INDEX_BASKETS.NIFTY50.symbols).size, 50);
    assert.equal(new Set(MSTOCK_INDEX_BASKETS.BANKNIFTY.symbols).size, 12);
    assert.equal(new Set(MSTOCK_INDEX_BASKETS.SENSEX.symbols).size, 30);
    assert.ok(MSTOCK_INDEX_BASKETS.BANKNIFTY.symbols.includes('HDFCBANK'));
    assert.ok(MSTOCK_INDEX_BASKETS.SENSEX.symbols.includes('ETERNAL'));
  });

  it('validates index selection, intraday/historical modes, and 31-day date caps', () => {
    assert.equal(validateMStockBulkIndexDownloadInput({
      indexKey: 'NIFTY50', operation: 'intraday'
    }, latestDate), null);
    assert.equal(validateMStockBulkIndexDownloadInput({
      indexKey: 'BANKNIFTY', operation: 'historical', fromDate: '2026-12-01', toDate: latestDate
    }, latestDate), null);
    assert.equal(validateMStockBulkIndexDownloadInput({
      indexKey: 'SENSEX', operation: 'historical', fromDate: '2026-12-10', toDate: latestDate
    }, latestDate), null);
    assert.match(String(validateMStockBulkIndexDownloadInput({
      indexKey: 'FINNIFTY', operation: 'intraday'
    }, latestDate)), /NIFTY50, BANKNIFTY, or SENSEX/);
    assert.match(String(validateMStockBulkIndexDownloadInput({
      indexKey: 'NIFTY50', operation: 'historical', fromDate: '2026-11-01', toDate: latestDate
    }, latestDate)), /31 calendar days/);
    assert.match(String(validateMStockBulkIndexDownloadInput({
      indexKey: 'SENSEX', operation: 'historical', fromDate: '2026-12-15', toDate: '2026-12-16'
    }, latestDate)), /on or before/);
  });

  it('allows daily OHLC history up to 366 days while retaining the minute-history limit', () => {
    assert.equal(validateMStockBulkIndexDownloadInput({
      indexKey: 'NIFTY50', operation: 'historical', interval: 'ONE_DAY',
      fromDate: '2025-12-15', toDate: latestDate
    }, latestDate), null);
    assert.match(String(validateMStockBulkIndexDownloadInput({
      indexKey: 'NIFTY50', operation: 'historical', interval: 'ONE_DAY',
      fromDate: '2025-12-14', toDate: latestDate
    }, latestDate)), /366 calendar days/);
    assert.match(String(validateMStockBulkIndexDownloadInput({
      indexKey: 'NIFTY50', operation: 'historical', interval: 'ONE_MINUTE',
      fromDate: '2026-11-01', toDate: latestDate
    }, latestDate)), /31 calendar days/);
  });

  it('projects daily provider candles to date and OHLC fields only', () => {
    assert.deepEqual(normalizeMStockBulkCandleRow(
      ['2026-12-01', 100, 110, 90, 105, 2500, 12], 'ONE_DAY'
    ), ['2026-12-01', 100, 110, 90, 105]);
    assert.deepEqual(normalizeMStockBulkCandleRow({
      timestamp: '2026-12-01', open: 100, high: 110, low: 90, close: 105, volume: 2500
    }, 'ONE_DAY'), ['2026-12-01', 100, 110, 90, 105]);
    const minuteCandle = ['2026-12-01 09:15', 100, 110, 90, 105, 2500];
    assert.equal(normalizeMStockBulkCandleRow(minuteCandle, 'ONE_MINUTE'), minuteCandle);
    const sparseCandle = { time: '2026-12-01', open: 100, high: 110, low: 90, close: 105 };
    assert.deepEqual(normalizeMStockBulkCandleRow(sparseCandle, 'ONE_DAY'), ['2026-12-01', 100, 110, 90, 105]);
    assert.equal(normalizeMStockBulkCandleRow(null, 'ONE_DAY'), null);
  });

  it('enforces 120s freshness during market hours and permits today finalized close after 15:32 IST', () => {
    const liveMarketTs = Date.parse('2026-12-16T11:15:00+05:30');
    const postCloseTs = Date.parse('2026-12-16T23:00:00+05:30');
    assert.equal(getDownloaderIntradayMaxAgeMs(liveMarketTs), 120_000);
    assert.equal(getDownloaderIntradayMaxAgeMs(postCloseTs), 9 * 60 * 60 * 1000);
  });
});

describe('MStock cash index instrument lookup', () => {
  const scripMasterRecords = [
    { token: '256265', symbol: 'NIFTY 50', name: 'NIFTY 50', expiry: '', strike: 0, lotSize: 1, instrumentType: 'EQ', exchange: 'NSE' },
    { token: '260105', symbol: 'NIFTY BANK', name: 'NIFTY BANK', expiry: '', strike: 0, lotSize: 1, instrumentType: 'EQ', exchange: 'NSE' },
    { token: '26000', symbol: 'NIFTY', name: 'NIFTY FUTURE', expiry: '30Dec2026', strike: 0, lotSize: 25, instrumentType: 'FUTIDX', exchange: 'NFO' }
  ];

  it('resolves supported index aliases to current NSE cash records, not derivatives', () => {
    assert.equal(findMStockIndexInstrument(scripMasterRecords, 'NIFTY50')?.token, '256265');
    assert.equal(findMStockIndexInstrument(scripMasterRecords, 'BANKNIFTY')?.token, '260105');
    assert.equal(findMStockIndexInstrument(scripMasterRecords, 'NIFTY50')?.exchange, 'NSE');
  });

  it('does not resolve unknown or derivative-only index entries', () => {
    assert.equal(findMStockIndexInstrument(scripMasterRecords.slice(2), 'NIFTY50'), null);
    assert.equal(findMStockIndexInstrument(scripMasterRecords, 'SENSEX'), null);
  });

  it('provides labels for the quick-select index presets', () => {
    assert.equal(MSTOCK_INDEX_INSTRUMENTS.NIFTY50.label, 'NIFTY 50');
    assert.equal(MSTOCK_INDEX_INSTRUMENTS.BANKNIFTY.label, 'NIFTY BANK');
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
    assert.deepEqual(buildMStockDataDownloadRequest({
      operation: 'quote', exchange: 'NFO', instrumentToken: '12345', quoteMode: 'LTP'
    }).parameters, { mode: 'LTP', exchangeTokens: { NFO: ['12345'] } });
    assert.throws(() => buildMStockDataDownloadRequest({
      operation: 'quote', exchange: 'NSE', instrumentToken: '3045', quoteMode: 'FULL'
    }), /Unsupported MStock quote mode/);
  });
});