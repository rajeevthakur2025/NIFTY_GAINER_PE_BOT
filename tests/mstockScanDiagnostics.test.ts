import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  getMStockScanCandleRows,
  getMStockProviderFailure,
  summarizeMStockScanFailures
} from '../src/utils/mstockScanDiagnostics.ts';
import { getMStockTypeBHistoricalExchangeName } from '../src/utils/mstockExchange.ts';

describe('MStock Live Monitor scan diagnostics', () => {
  it('handles transport failures, provider success, and alternate candle payloads', () => {
    assert.equal(getMStockProviderFailure(null, 'Daily history'), 'Daily history request failed or timed out.');
    assert.equal(getMStockProviderFailure({ status: 200, ok: true, data: { status: true } }, 'Daily history'), null);
    assert.equal(getMStockProviderFailure({ status: 200, ok: false, data: {} }, 'Daily history'), 'Daily history request rejected (HTTP 200).');
    assert.deepEqual(getMStockScanCandleRows({ status: 200, ok: true, data: { data: [] } }), []);
    assert.equal(getMStockScanCandleRows({ status: 200, ok: true, data: null }), null);
  });
  it('uses the historical endpoint exchange name rather than the intraday code', () => {
    assert.equal(getMStockTypeBHistoricalExchangeName('nse'), 'NSE');
    assert.throws(() => getMStockTypeBHistoricalExchangeName('UNKNOWN'), /Unsupported MStock Type B exchange/);
  });

  it('surfaces provider status, error code, and message without credentials', () => {
    const failure = getMStockProviderFailure({
      status: 400,
      ok: false,
      data: {
        status: false,
        errorcode: 'IA400',
        message: 'Security Id not found in exchange contract file.'
      }
    }, 'MStock previous-close history');

    assert.equal(
      failure,
      'MStock previous-close history request rejected (HTTP 400, IA400): Security Id not found in exchange contract file.'
    );
  });

  it('distinguishes a successful response with no candle rows', () => {
    assert.equal(getMStockScanCandleRows({ status: 200, ok: true, data: { status: true, data: { candles: null } } }), null);
    assert.deepEqual(getMStockScanCandleRows({ status: 200, ok: true, data: { status: true, data: { candles: [['2026-12-16 09:15', 1, 2, 1, 2, 10]] } } }), [
      ['2026-12-16 09:15', 1, 2, 1, 2, 10]
    ]);
  });

  it('groups per-symbol omissions into a concise diagnostic', () => {
    assert.deepEqual(summarizeMStockScanFailures([
      'RELIANCE: MStock returned no candle rows (HTTP 200).',
      'TCS: MStock returned no candle rows (HTTP 200).',
      'INFY: previous close rejected (IA400).'
    ]), [
      'MStock returned no candle rows (HTTP 200). (2 symbols)',
      'previous close rejected (IA400). (1 symbol)'
    ]);
    assert.deepEqual(summarizeMStockScanFailures(['no prefix', 'no prefix', 'other'], 1), ['no prefix (2 symbols)']);
    assert.deepEqual(summarizeMStockScanFailures([], 3), []);
  });
});