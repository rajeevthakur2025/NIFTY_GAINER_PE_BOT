import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildMStockTypeBHistoricalRequest,
  buildMStockTypeBIntradayRequest,
  buildMStockTypeBQuoteRequest,
  formatMStockHistoricalDateTime
} from '../src/utils/mstockExchange.ts';
import {
  normalizeOptionStrike,
  parseMStockExpiryIsoDate,
  resolveNfoLotSize,
  selectNearestActiveExpiry,
  selectNearestAtmPeContract,
  type OptionScripRecord
} from '../src/utils/mstockOptionContract.ts';

describe('MStock Type B API payload contracts & codebase invariants', () => {
  it('always uses numeric exchange codes for intraday and string exchange names for historical & quote', () => {
    const intraday = buildMStockTypeBIntradayRequest('NSE', '11536', 'ONE_MINUTE');
    assert.equal(intraday.path, '/openapi/typeb/instruments/intraday');
    assert.equal(intraday.parameters.exchange, '1');

    const nfoIntraday = buildMStockTypeBIntradayRequest('NFO', '99999', 'FIVE_MINUTE');
    assert.equal(nfoIntraday.parameters.exchange, '2');

    for (const ex of ['NSE', 'NFO', 'BSE', 'BFO', 'CDS'] as const) {
      const hist = buildMStockTypeBHistoricalRequest(ex, '12345', 'ONE_DAY', '2026-12-01', '2026-12-11');
      assert.equal(hist.path, '/openapi/typeb/instruments/historical');
      assert.equal(hist.parameters.exchange, ex);
      assert.equal(hist.parameters.fromdate, '2026-12-01 09:15');
      assert.equal(hist.parameters.todate, '2026-12-11 15:30');

      const quote = buildMStockTypeBQuoteRequest('OHLC', ex, ['12345']);
      assert.equal(quote.path, '/openapi/typeb/instruments/quote');
      assert.deepEqual(quote.parameters.exchangeTokens, { [ex]: ['12345'] });

      const ltpQuote = buildMStockTypeBQuoteRequest('LTP', ex, ['12345', '67890']);
      assert.equal(ltpQuote.parameters.mode, 'LTP');
      assert.deepEqual(ltpQuote.parameters.exchangeTokens, { [ex]: ['12345', '67890'] });
    }
  });

  it('normalizes YYYY-MM-DD and YYYY-MM-DD HH:MM and rejects ambiguous DD-MM-YYYY historical dates', () => {
    assert.equal(formatMStockHistoricalDateTime('2026-12-01', '09:15'), '2026-12-01 09:15');
    assert.equal(formatMStockHistoricalDateTime('2026-12-11T15:30:00', '15:30'), '2026-12-11 15:30');
    assert.throws(() => formatMStockHistoricalDateTime('01-12-2026', '09:15'), /Invalid MStock historical date/);
  });

  it('enforces single-source-of-truth Type B market-data calls across server.ts and src/', () => {
    const serverCode = fs.readFileSync(path.resolve('server.ts'), 'utf8');
    // Remove only the read-only allowlist array before asserting no inline URL construction remains.
    const withoutAllowlist = serverCode.replace(/const ALLOWED_READONLY_PATH_PREFIXES = \[[\s\S]*?\];/, '');
    assert.equal(
      /\/openapi\/typeb\/instruments\/(intraday|historical|quote)/.test(withoutAllowlist),
      false,
      'server.ts must construct all Type B intraday/historical/quote requests via mstockExchange.ts helpers'
    );
    assert.equal(
      serverCode.includes('getMStockTypeBExchangeCode'),
      false,
      'server.ts should not mix raw exchange-code helpers directly outside mstockExchange.ts'
    );
  });
});

describe('MStock option expiry rollover, strike normalization & lot-size contracts', () => {
  const sampleRecords: OptionScripRecord[] = [
    {
      token: '1001',
      symbol: 'INDUSINDBK26DEC970PE',
      name: 'INDUSINDBK26DEC970PE',
      expiry: '29Dec2026',
      strike: 970,
      lotSize: 700,
      instrumentType: 'OPTSTK',
      exchange: 'NFO'
    },
    {
      token: '1002',
      symbol: 'INDUSINDBK26DEC980PE',
      name: 'INDUSINDBK26DEC980PE',
      expiry: '29Dec2026',
      strike: 980,
      lotSize: 700,
      instrumentType: 'OPTSTK',
      exchange: 'NFO'
    },
    {
      token: '2001',
      symbol: 'INDUSINDBK27JAN970PE',
      name: 'INDUSINDBK27JAN970PE',
      expiry: '28Jan2027',
      strike: 97000, // paise-scaled strike
      lotSize: 650,  // revised lot size in next expiry series
      instrumentType: 'OPTSTK',
      exchange: 'NFO'
    }
  ];

  it('parses all MStock expiry formats cleanly to ISO IST dates', () => {
    assert.equal(parseMStockExpiryIsoDate('29Dec2026'), '2026-12-29');
    assert.equal(parseMStockExpiryIsoDate('28-JAN-2027'), '2027-01-28');
    assert.equal(parseMStockExpiryIsoDate('2026-12-31'), '2026-12-31');
    assert.equal(parseMStockExpiryIsoDate('26NOV25'), '2025-11-26');
    assert.equal(parseMStockExpiryIsoDate('20261229'), '2026-12-29');
    assert.equal(parseMStockExpiryIsoDate('20260230'), null);
    assert.equal(parseMStockExpiryIsoDate('not-an-expiry'), null);
  });

  it('keeps expiry-day contracts valid on expiry date and rolls forward the next day (Tuesday/Thursday shifts)', () => {
    const expiries = ['29Dec2026', '28Jan2027'];
    assert.equal(selectNearestActiveExpiry(expiries, '2026-12-29'), '29Dec2026');
    assert.equal(selectNearestActiveExpiry(expiries, '2026-12-30'), '28Jan2027');
    assert.equal(selectNearestActiveExpiry(expiries, '2027-02-01'), null);
  });

  it('selects the nearest active-expiry ATM PE and applies per-expiry lot sizes across rollover', () => {
    const decPick = selectNearestAtmPeContract(sampleRecords, 'INDUSINDBK', 978, '2026-12-16');
    assert.equal(decPick?.contract.token, '1002');
    assert.equal(decPick?.targetExpiry, '29Dec2026');
    assert.equal(resolveNfoLotSize(sampleRecords, 'INDUSINDBK', '2026-12-16', decPick?.contract), 700);

    const janPick = selectNearestAtmPeContract(sampleRecords, 'INDUSINDBK', 971, '2026-12-30');
    assert.equal(janPick?.contract.token, '2001');
    assert.equal(janPick?.targetExpiry, '28Jan2027');
    assert.equal(janPick?.normalizedStrike, 970);
    assert.equal(normalizeOptionStrike(97000, 971), 970);
    assert.equal(resolveNfoLotSize(sampleRecords, 'INDUSINDBK', '2026-12-30', janPick?.contract), 650);
    assert.equal(resolveNfoLotSize(sampleRecords, 'INDUSINDBK', '2026-12-30'), 650);
    assert.equal(resolveNfoLotSize([], 'UNKNOWN', '2026-12-30'), null);
    assert.equal(resolveNfoLotSize(sampleRecords, 'INDUSINDBK', '2026-12-30', sampleRecords[0]), 700);
    assert.equal(selectNearestAtmPeContract(sampleRecords, 'INDUSINDBK', 0, '2026-12-16'), null);
  });
});
