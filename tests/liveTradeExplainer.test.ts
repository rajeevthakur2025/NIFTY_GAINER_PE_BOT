import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluateLiveTradeDiagnostic, type LiveTradeScanDiagnostic } from '../src/utils/liveTradeExplainer.ts';

const now = Date.parse('2026-12-18T05:00:30.000Z');
const marketDate = '2026-12-18';

function makeDiagnostic(overrides: Partial<LiveTradeScanDiagnostic> = {}): LiveTradeScanDiagnostic {
  return {
    symbol: 'RELIANCE',
    status: 'ranked',
    reason: null,
    rank: 1,
    instrumentToken: '2885',
    marketDate,
    previousCloseDate: '2026-12-17',
    previousClose: 100,
    sessionOpen: 101,
    sessionOpenSource: 'INTRADAY_09:15_CANDLE',
    openingCandleSource: 'INTRADAY_09:15_CANDLE',
    gapPct: 1,
    intradayChangePct: 0.5,
    openingCandle: {
      time: `${marketDate} 09:15:00`,
      timestamp: now - 60_000,
      open: 100,
      high: 100.2,
      low: 99.8,
      close: 99.9,
      volume: 1200
    },
    candles: [{
      time: `${marketDate} 09:15:00`,
      timestamp: now - 60_000,
      open: 100,
      high: 100.2,
      low: 99.8,
      close: 99.9,
      volume: 1200
    }],
    lastCandle: {
      time: `${marketDate} 10:00:00`,
      timestamp: now - 30_000,
      open: 100,
      high: 101,
      low: 99.8,
      close: 100.5,
      volume: 900
    },
    ...overrides
  };
}

describe('Live Monitor trade explainer', () => {
  it('passes equity gates only when fresh target-rank data and the 09:15 drop threshold pass', () => {
    const result = evaluateLiveTradeDiagnostic(makeDiagnostic(), [1, 2], 0.2, marketDate, now);

    assert.equal(result.isFresh, true);
    assert.equal(result.rankSelected, true);
    assert.ok(Math.abs((result.openingDropPct || 0) - 0.2) < 0.000001);
    assert.equal(result.openingDropPassed, true);
    assert.equal(result.equitySignalPassed, true);
    assert.match(result.reasons.at(-1) || '', /PE contract\/candle/);
  });

  it('explains when a ranked symbol is outside the configured target ranks', () => {
    const result = evaluateLiveTradeDiagnostic(makeDiagnostic({ rank: 3 }), [1, 2], 0.2, marketDate, now);

    assert.equal(result.equitySignalPassed, false);
    assert.ok(result.reasons.some(reason => reason.includes('Rank #3 is not in the configured target ranks')));
  });

  it('does not infer an opening-drop pass from a quote-open fallback without a 09:15 candle', () => {
    const result = evaluateLiveTradeDiagnostic(makeDiagnostic({
      sessionOpenSource: 'MSTOCK_OHLC_QUOTE',
      openingCandle: null
    }), [1], 0.2, marketDate, now);

    assert.equal(result.openingDropPct, null);
    assert.equal(result.openingDropPassed, false);
    assert.ok(result.reasons.some(reason => reason.includes('session-open quote alone cannot verify')));
  });

  it('rejects an opening candle stamped for another session date', () => {
    const result = evaluateLiveTradeDiagnostic(makeDiagnostic({
      openingCandle: {
        ...makeDiagnostic().openingCandle!,
        time: '2026-12-17 09:15:00'
      }
    }), [1], 0.2, marketDate, now);

    assert.equal(result.openingDropPct, null);
    assert.equal(result.openingDropPassed, false);
    assert.ok(result.reasons.some(reason => reason.includes('date-matched 09:15')));
  });

  it('reports stale and unavailable data as blocked rather than treating it as a rejection by the strategy', () => {
    const stale = evaluateLiveTradeDiagnostic(makeDiagnostic({
      lastCandle: { ...makeDiagnostic().lastCandle!, timestamp: now - 120_001 }
    }), [1], 0.2, marketDate, now);
    const unavailable = evaluateLiveTradeDiagnostic(makeDiagnostic({
      status: 'unavailable',
      reason: 'MStock returned HTTP 429.',
      rank: null,
      lastCandle: null,
      openingCandle: null
    }), [1], 0.2, marketDate, now);

    assert.equal(stale.isFresh, false);
    assert.equal(stale.equitySignalPassed, false);
    assert.ok(stale.reasons.some(reason => reason.includes('120-second freshness window')));
    assert.ok(unavailable.reasons.some(reason => reason === 'MStock returned HTTP 429.'));
  });
});