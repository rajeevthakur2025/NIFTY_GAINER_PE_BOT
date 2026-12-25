import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildMStockMarketMoversAuthorizationHeader,
  buildMStockMarketMoversRequest,
  encodeMStockMarketMoversBody,
  getMStockMarketMoverIndices,
  normalizeMStockMarketMoversResponse,
  rankFnoMarketMoversForUniverse
} from '../src/utils/mstockMarketMovers.ts';

describe('MStock market movers request and response contracts', () => {
  it('exposes all documented NSE and BSE index codes while excluding unavailable BSE entries', () => {
    const nseIndices = getMStockMarketMoverIndices('NSE');
    const bseIndices = getMStockMarketMoverIndices('BSE');

    assert.equal(nseIndices.length, 64);
    assert.equal(bseIndices.length, 57);
    assert.deepEqual(nseIndices.find(index => index.code === 8), { code: 8, name: 'NIFTY 50' });
    assert.deepEqual(bseIndices.find(index => index.code === 5), { code: 5, name: 'SENSEX' });
    assert.equal(bseIndices.some(index => index.code === 63), false);
  });

  it('builds documented NSE and BSE gainers/losers requests', () => {
    const nseRequest = buildMStockMarketMoversRequest('NSE', 8, 'G');
    assert.deepEqual(nseRequest, {
      method: 'POST',
      path: '/openapi/typea/losergainer',
      body: { Exchange: 1, SecurityIdCode: 8, segment: 1, TypeFlag: 'G' }
    });
    assert.deepEqual(buildMStockMarketMoversRequest('BSE', '5', 'L'), {
      method: 'POST',
      path: '/openapi/typea/losergainer',
      body: { Exchange: 4, SecurityIdCode: 5, segment: 2, TypeFlag: 'L' }
    });
    assert.deepEqual(buildMStockMarketMoversRequest('NSE', 0, 'L').body, {
      Exchange: 1, SecurityIdCode: 0, segment: 1, TypeFlag: 'L'
    });
    assert.equal(buildMStockMarketMoversAuthorizationHeader('api-key', 'access-token'), 'token api-key:access-token');
    assert.equal(encodeMStockMarketMoversBody(nseRequest.body), 'Exchange=1&SecurityIdCode=8&segment=1&TypeFlag=G');
  });

  it('rejects unsupported exchanges, index codes, and directions', () => {
    assert.throws(() => buildMStockMarketMoversRequest('NFO', 8, 'G'), /Unsupported market movers exchange/);
    assert.throws(() => buildMStockMarketMoversRequest('BSE', 63, 'G'), /Unsupported BSE market movers index/);
    assert.throws(() => buildMStockMarketMoversRequest('NSE', 8, 'R'), /Unsupported market movers direction/);
  });

  it('normalizes provider market-mover records and skips rows without a symbol', () => {
    const movers = normalizeMStockMarketMoversResponse({
      status: true,
      message: 'SUCCESS',
      data: [
        {
          exchange: 'NSE',
          security_id: 5258,
          ltp: 732.2,
          per_change: 6.19,
          change: 42.7,
          volume: 6227379,
          symbol_name: 'INDUSIND BANK LIMITED',
          symbol: 'INDUSINDBK',
          series: 'EQ',
          isin: 'INE095A01012'
        },
        { security_id: 123, ltp: 99 }
      ]
    });

    assert.deepEqual(movers, [{
      symbol: 'INDUSINDBK',
      companyName: 'INDUSIND BANK LIMITED',
      exchange: 'NSE',
      securityId: '5258',
      ltp: 732.2,
      change: 42.7,
      changePct: 6.19,
      volume: 6227379,
      series: 'EQ',
      isin: 'INE095A01012'
    }]);
  });

  it('preserves missing numerical fields as null and surfaces provider errors', () => {
    const movers = normalizeMStockMarketMoversResponse({
      status: true,
      data: [{ symbol: 'ABC', security_id: 1, ltp: 'not-a-number', per_change: null }]
    });
    assert.equal(movers[0].ltp, null);
    assert.equal(movers[0].changePct, null);
    assert.throws(() => normalizeMStockMarketMoversResponse({
      status: false,
      message: 'Invalid request. Please try again.',
      errorcode: 'IA401'
    }), /Invalid request.*IA401/);
    assert.throws(() => normalizeMStockMarketMoversResponse({ status: true, data: {} }), /invalid market movers response/);
  });

  it('ranks returned NSE losers mapped to active F&O instruments and reports invalid eligible rows', () => {
    const movers = normalizeMStockMarketMoversResponse({
      status: true,
      data: [
        { exchange: 'NSE', security_id: '200', symbol: 'PROVIDER-ALIAS', ltp: 98, per_change: -1.25 },
        { security_id: 'not-a-token', symbol: 'AAA', ltp: 95, per_change: -5 },
        { exchange: 'NSE', security_id: '300', symbol: 'CCC', ltp: 82, per_change: null },
        { exchange: 'BSE', security_id: '100', symbol: 'AAA', ltp: 90, per_change: -10 },
        { exchange: 'NSE', security_id: '404', symbol: 'NOT_FNO', ltp: 90, per_change: -9 }
      ]
    });

    const ranking = rankFnoMarketMoversForUniverse(movers, [
      { symbol: 'AAA', token: '100' },
      { symbol: 'BBB', token: '200' },
      { symbol: 'CCC', token: '300' }
    ]);

    assert.deepEqual(ranking.ranked, [
      { rank: 1, symbol: 'AAA', instrumentToken: '100', securityId: 'not-a-token', scanPrice: 95, changePct: -5 },
      { rank: 2, symbol: 'BBB', instrumentToken: '200', securityId: '200', scanPrice: 98, changePct: -1.25 }
    ]);
    assert.equal(ranking.matchedFnoCount, 3);
    assert.deepEqual(ranking.invalidEligibleSymbols, ['CCC']);
  });
});