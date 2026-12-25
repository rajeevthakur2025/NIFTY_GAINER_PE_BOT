import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { API_TESTER_ENDPOINTS } from '../src/utils/apiTester.ts';
import { readJsonApiResponse } from '../src/utils/apiResponse.ts';
import {
  MOCK_MSTOCK_DAILY_HISTORY_RESPONSE,
  MOCK_MSTOCK_INTRADAY_RESPONSE
} from './mockApiData.ts';
import { createMockApiFetch } from './helpers/mockApiFetch.ts';
import { buildPreviousCloseByCandleDate, getMStockCandleRows } from '../src/utils/mstockPreviousClose.ts';

describe('shared mock API fixtures', () => {
  const mockFetch = createMockApiFetch();

  for (const endpoint of API_TESTER_ENDPOINTS) {
    it(`returns a JSON fixture for ${endpoint.path}`, async () => {
      const method = endpoint.methods[0];
      const response = await mockFetch(endpoint.exampleUrl, { method });
      const body = await readJsonApiResponse<Record<string, unknown>>(response, endpoint.label);

      assert.equal(body.ok, true);
    });
  }

  it('returns a clear 404 for paths without a mock fixture', async () => {
    const response = await mockFetch('/api/not-configured');
    const body = await readJsonApiResponse<{ ok: boolean; error: string }>(response, 'Mock endpoint');

    assert.equal(response.status, 404);
    assert.equal(body.ok, false);
    assert.match(body.error, /No mock response configured/);
  });

  it('provides MStock candle data that produces deterministic previous-close results', () => {
    const intradayRows = getMStockCandleRows(MOCK_MSTOCK_INTRADAY_RESPONSE);
    const dailyRows = getMStockCandleRows(MOCK_MSTOCK_DAILY_HISTORY_RESPONSE);

    assert.equal(intradayRows.length, 1);
    assert.deepEqual(buildPreviousCloseByCandleDate(
      intradayRows,
      dailyRows,
      Date.parse('2026-12-16T12:00:00+05:30')
    ), {
      '2026-12-16': { date: '2026-12-15', close: 111 }
    });
  });

  it('provides fixtures for both F&O POC ranking modes', async () => {
    const providerResponse = await mockFetch('/api/mstock/fno-poc/mstock-provided');
    const providerData = await readJsonApiResponse<Record<string, any>>(providerResponse, 'F&O POC MStock Provided');
    assert.equal(providerData.mode, 'MStock Provided');
    assert.equal(providerData.gainers.ranked[0].changePct, 3.3);

    const localResponse = await mockFetch('/api/mstock/fno-poc/db-ltp');
    const localData = await readJsonApiResponse<Record<string, any>>(localResponse, 'F&O POC DB OHLC + MStock LTP');
    assert.equal(localData.mode, 'DB OHLC + MStock LTP');
    assert.equal(localData.previousCloseDate, '2026-12-15');
    assert.equal(localData.losers.ranked[0].changePct, -5);
    assert.match(localData.unavailable[0].reason, /no older close was used/);
  });
});