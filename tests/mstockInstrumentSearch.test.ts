import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  filterMStockInstrumentMasterSearch,
  filterMStockStructuredOptionSearch,
  filterMStockStockOptionContracts,
  parseMStockStructuredOptionSearch,
  paginateMStockInstruments,
  resolveMStockOptionUnderlying
} from '../src/utils/mstockInstrumentSearch.ts';
import type { OptionScripRecord } from '../src/utils/mstockOptionContract.ts';

const records: OptionScripRecord[] = [
  { token: '900', symbol: 'TCS-EQ', name: 'TCS', expiry: '', strike: 0, lotSize: 1, instrumentType: 'EQ', exchange: 'NSE' },
  { token: '901', symbol: 'INFY-EQ', name: 'INFY', expiry: '', strike: 0, lotSize: 1, instrumentType: 'EQ', exchange: 'NSE' },
  { token: '1', symbol: 'TCS26DEC5000PE', name: 'TCS26DEC5000PE', expiry: '29Dec2026', strike: 5000, lotSize: 100, instrumentType: 'OPTSTK', exchange: 'NFO' },
  { token: '2', symbol: 'TCS26DEC15000CE', name: 'TCS26DEC15000CE', expiry: '29Dec2026', strike: 15000, lotSize: 100, instrumentType: 'OPTSTK', exchange: 'NFO' },
  { token: '3', symbol: 'TCS26DEC4999PE', name: 'TCS26DEC4999PE', expiry: '29Dec2026', strike: 4999, lotSize: 100, instrumentType: 'OPTSTK', exchange: 'NFO' },
  { token: '4', symbol: 'TCS26DEC15001CE', name: 'TCS26DEC15001CE', expiry: '29Dec2026', strike: 15001, lotSize: 100, instrumentType: 'OPTSTK', exchange: 'NFO' },
  { token: '5', symbol: 'TCS27JAN10000CE', name: 'TCS27JAN10000CE', expiry: '28Jan2027', strike: 10000, lotSize: 100, instrumentType: 'OPTSTK', exchange: 'NFO' },
  { token: '6', symbol: 'INFY26DEC5000PE', name: 'INFY26DEC5000PE', expiry: '29Dec2026', strike: 5000, lotSize: 100, instrumentType: 'OPTSTK', exchange: 'NFO' }
];

describe('MStock instrument search filtering and pagination', () => {
  it('resolves a stock option to its NSE equity and filters to current expiry and inclusive 50%-150% strikes', () => {
    const matchingContracts = records.filter(record => record.exchange === 'NFO' && record.symbol.startsWith('TCS'));
    const resolution = resolveMStockOptionUnderlying(records, matchingContracts);
    assert.equal(resolution.status, 'resolved');
    if (resolution.status !== 'resolved') return;
    assert.equal(resolution.underlying.token, '900');

    const result = filterMStockStockOptionContracts(
      records,
      matchingContracts,
      resolution.underlyingSymbol,
      resolution.contractAlias,
      100,
      '2026-12-21'
    );
    assert.equal(result.filter.expiryDate, '2026-12-29');
    assert.equal(result.filter.minStrike, 50);
    assert.equal(result.filter.maxStrike, 150);
    assert.deepEqual(result.contracts.map(contract => contract.token), ['1', '2']);
  });

  it('selects the next active expiry after the current series expires', () => {
    const matchingContracts = records.filter(record => record.exchange === 'NFO' && record.symbol.startsWith('TCS'));
    const result = filterMStockStockOptionContracts(records, matchingContracts, 'TCS', 'TCS', 100, '2026-12-30');
    assert.equal(result.filter.expiryDate, '2027-01-28');
    assert.deepEqual(result.contracts.map(contract => contract.token), ['5']);
  });

  it('searches NFO contracts by underlying and exact strike regardless of expiry/strike term order', () => {
    for (const query of ['TCS 5000', 'TCS*DEC*5000', 'TCS*5000*DEC']) {
      const parsed = parseMStockStructuredOptionSearch(records, query);
      assert.ok(parsed, query);
      assert.equal(parsed.underlying.symbol, 'TCS-EQ');
      assert.equal(parsed.strike, 5000);

      const nearestExpiry = filterMStockStockOptionContracts(
        records,
        parsed.contracts,
        'TCS',
        'TCS',
        10_000,
        '2026-12-21'
      );
      const matching = filterMStockStructuredOptionSearch(
        nearestExpiry.contracts,
        parsed.strike,
        10_000,
        parsed.otherTerms
      );
      assert.deepEqual(matching.map(contract => contract.token), ['1']);
    }
  });

  it('searches the full current master without nearest-expiry or spot-range filtering', () => {
    const masterRecords: OptionScripRecord[] = [
      ...records,
      { token: '7001', symbol: 'APOLLOHOSP26DEC9200CE', name: 'APOLLO HOSPITALS 9200 CE', expiry: '29Dec2026', strike: 9200, lotSize: 125, instrumentType: 'OPTSTK', exchange: 'NFO' },
      { token: '7002', symbol: 'APOLLOHOSP27JAN9200PE', name: 'APOLLO HOSPITALS 9200 PE', expiry: '28Jan2027', strike: 9200, lotSize: 125, instrumentType: 'OPTSTK', exchange: 'NFO' },
      { token: '7003', symbol: 'APOLLOHOSP27JAN15000CE', name: 'APOLLO HOSPITALS 15000 CE', expiry: '28Jan2027', strike: 15000, lotSize: 125, instrumentType: 'OPTSTK', exchange: 'NFO' }
    ];

    const matches = filterMStockInstrumentMasterSearch(masterRecords, 'NFO', 'APOLLO 9200');
    assert.deepEqual(matches.map(record => record.token), ['7001', '7002']);
    assert.deepEqual(filterMStockInstrumentMasterSearch(masterRecords, 'NFO', 'APOLLO*JAN*9200').map(record => record.token), ['7002']);
    assert.deepEqual(filterMStockInstrumentMasterSearch(masterRecords, 'NSE', 'APOLLO 9200'), []);
  });

  it('requires a single identifiable stock for range-filtered stock-option results', () => {
    const matchingContracts = records.filter(record => record.exchange === 'NFO' && /(?:CE|PE)$/.test(record.symbol));
    assert.equal(resolveMStockOptionUnderlying(records, matchingContracts).status, 'ambiguous');
  });

  it('paginates all results and clamps a request beyond the last page', () => {
    const items = Array.from({ length: 26 }, (_, index) => index + 1);
    const firstPage = paginateMStockInstruments(items, 1);
    assert.equal(firstPage.totalPages, 2);
    assert.equal(firstPage.instruments.length, 25);
    const lastPage = paginateMStockInstruments(items, 99);
    assert.equal(lastPage.page, 2);
    assert.deepEqual(lastPage.instruments, [26]);
  });
});