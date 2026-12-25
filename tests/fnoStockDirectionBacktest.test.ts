import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluateFnoStockDirectionBacktestDay } from '../src/utils/fnoStockDirectionBacktest.ts';
import type { FnoHistoricalCandle } from '../src/utils/fnoOpeningBreakBacktest.ts';
import type { FnoScripRecord } from '../src/utils/fnoOpeningBreakStrategy.ts';

const marketDate = '2026-12-18';
const instruments: FnoScripRecord[] = [
  { token: '1001', symbol: 'AAA-EQ', name: 'AAA', expiry: '', strike: 0, lotSize: 1, instrumentType: 'EQ', exchange: 'NSE' },
  { token: '2001', symbol: 'AAA31DEC26100PE', name: 'AAA', expiry: '31Dec2026', strike: 100, lotSize: 10, instrumentType: 'OPTSTK', exchange: 'NFO' }
];

function candle(time: string, close: number): FnoHistoricalCandle {
  return { time: `${marketDate} ${time}:00`, open: close, high: close + 0.1, low: close - 0.1, close };
}

function minuteCandles(overrides: Record<string, number> = {}, missingTimes: string[] = []): FnoHistoricalCandle[] {
  const missing = new Set(missingTimes);
  return Array.from({ length: 17 }, (_, index) => {
    const time = `09:${String(15 + index).padStart(2, '0')}`;
    return missing.has(time) ? null : candle(time, overrides[time] ?? 98.5);
  }).filter((item): item is FnoHistoricalCandle => item !== null);
}

function evaluate(spotCandles: FnoHistoricalCandle[]) {
  return evaluateFnoStockDirectionBacktestDay({
    marketDate,
    scanStartTime: '09:16',
    scanEndTime: '09:25',
    instruments,
    dailyClosesByToken: { '1001': [{ date: '2026-12-17', close: 100 }] },
    openingCandlesByToken: { '1001': [candle('09:15', 98.5)] },
    scanCandlesByToken: { '1001': [candle('09:15', 98.5)] },
    spotCandlesByToken: { '1001': spotCandles }
  });
}

describe('F&O stock-only historical validation', () => {
  it('tests whether the top loser closes lower 15 minutes after its first below-open signal', () => {
    const result = evaluate(minuteCandles({ '09:16': 97.9, '09:31': 96.8 }));

    assert.equal(result.status, 'FOLLOW_THROUGH');
    if (result.status !== 'FOLLOW_THROUGH') return;
    assert.equal(result.result.symbol, 'AAA');
    assert.equal(result.result.rank, 1);
    assert.equal(result.result.signalTime, '09:16');
    assert.equal(result.result.signalClose, 97.9);
    assert.equal(result.result.outcomeTime, '09:31');
    assert.equal(result.result.outcomeClose, 96.8);
    assert.equal(result.result.followThroughPct, -1.12);
  });

  it('reports when the stock does not close lower over the following 15 minutes', () => {
    const result = evaluate(minuteCandles({ '09:16': 97.9, '09:31': 98.1 }));

    assert.equal(result.status, 'NO_FOLLOW_THROUGH');
    if (result.status === 'NO_FOLLOW_THROUGH') assert.ok(result.result.followThroughPct > 0);
  });

  it('marks a missing candle in the 15-minute outcome window untestable', () => {
    const result = evaluate(minuteCandles({ '09:16': 97.9 }, ['09:24']));

    assert.equal(result.status, 'UNTESTABLE');
    if (result.status === 'UNTESTABLE') assert.match(result.reason, /gap.*15-minute outcome/i);
  });

  it('requires complete scan-window candles before reporting no signal', () => {
    const result = evaluate(minuteCandles({}, ['09:20']));

    assert.equal(result.status, 'UNTESTABLE');
    if (result.status === 'UNTESTABLE') assert.match(result.reason, /full scan window/i);
  });

  it('fails closed when the exact previous-weekday close is missing', () => {
    const result = evaluateFnoStockDirectionBacktestDay({
      marketDate,
      scanStartTime: '09:16',
      scanEndTime: '09:25',
      instruments,
      dailyClosesByToken: { '1001': [{ date: '2026-12-16', close: 100 }] },
      openingCandlesByToken: { '1001': [candle('09:15', 98.5)] },
      scanCandlesByToken: { '1001': [candle('09:15', 98.5)] },
      spotCandlesByToken: { '1001': minuteCandles({ '09:16': 97.9, '09:31': 96.8 }) }
    });

    assert.equal(result.status, 'UNTESTABLE');
    if (result.status === 'UNTESTABLE') assert.match(result.omittedSymbols[0], /exact previous-weekday.*older closes are not substituted/);
  });
});