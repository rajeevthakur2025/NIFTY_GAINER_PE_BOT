import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  normalizeFnoPocProviderChangePct,
  rankFnoPocMarketMovers,
  type MStockMarketMover
} from '../src/utils/mstockMarketMovers.ts';

const eligible = [
  { symbol: 'ABC', token: '101' },
  { symbol: 'XYZ', token: '202' }
];

function mover(symbol: string, securityId: string, changePct: number, exchange = 'NSE'): MStockMarketMover {
  return {
    symbol,
    companyName: `${symbol} Limited`,
    exchange,
    securityId,
    ltp: 100,
    change: 0,
    changePct,
    volume: 0,
    series: 'EQ',
    isin: ''
  };
}

describe('F&O POC provider mover ranking', () => {
  it('converts provider percentage tenths into displayed percentages', () => {
    assert.equal(normalizeFnoPocProviderChangePct(33), 3.3);
    assert.equal(normalizeFnoPocProviderChangePct(-24), -2.4);
    assert.equal(normalizeFnoPocProviderChangePct(null), null);
    assert.equal(normalizeFnoPocProviderChangePct('not-a-number'), null);
  });

  it('filters to Security Master F&O instruments and ranks gainers by normalized change', () => {
    const result = rankFnoPocMarketMovers([
      mover('XYZ', '202', 31),
      mover('ABC', '101', 33),
      mover('NOTFNO', '999', 99),
      mover('WRONGEX', '101', 60, 'BSE'),
      mover('ABC', '101', -15)
    ], eligible, 'G');

    assert.equal(result.matchedFnoCount, 2);
    assert.deepEqual(result.ranked.map(row => [row.rank, row.symbol, row.changePct]), [
      [1, 'ABC', 3.3],
      [2, 'XYZ', 3.1]
    ]);
  });

  it('ranks losers by the most negative normalized percentage first', () => {
    const result = rankFnoPocMarketMovers([
      mover('ABC', '101', -21),
      mover('XYZ', '202', -35)
    ], eligible, 'L');

    assert.deepEqual(result.ranked.map(row => [row.rank, row.symbol, row.changePct]), [
      [1, 'XYZ', -3.5],
      [2, 'ABC', -2.1]
    ]);
  });
});