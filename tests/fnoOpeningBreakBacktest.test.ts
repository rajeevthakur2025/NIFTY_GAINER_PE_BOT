import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  prepareFnoOpeningBreakBacktestDay,
  rankFnoOpeningBreakBacktestUniverse,
  settleFnoOpeningBreakBacktestTrade,
  type FnoHistoricalCandle
} from '../src/utils/fnoOpeningBreakBacktest.ts';
import type { FnoScripRecord } from '../src/utils/fnoOpeningBreakStrategy.ts';

const marketDate = '2026-12-18';
const instruments: FnoScripRecord[] = [
  { token: '1001', symbol: 'AAA-EQ', name: 'AAA', expiry: '', strike: 0, lotSize: 1, instrumentType: 'EQ', exchange: 'NSE' },
  { token: '2001', symbol: 'AAA31DEC26100PE', name: 'AAA', expiry: '31Dec2026', strike: 100, lotSize: 10, instrumentType: 'OPTSTK', exchange: 'NFO' }
];

const candle = (time: string, open: number, high: number, low: number, close: number): FnoHistoricalCandle => ({
  time: `${marketDate} ${time}:00`, open, high, low, close
});

function prepareDay(spotCandles: FnoHistoricalCandle[] = [
  candle('09:15', 98, 99, 97, 98.5),
  candle('09:16', 98.5, 98.6, 97.7, 97.9)
]) {
  return prepareFnoOpeningBreakBacktestDay({
    marketDate,
    instruments,
    dailyClosesByToken: { '1001': [{ date: '2026-12-17', close: 100 }] },
    openingCandlesByToken: { '1001': [candle('09:15', 98, 99, 97, 98.5)] },
    spotCandlesByToken: { '1001': spotCandles },
    hardExitTime: '09:25'
  });
}

describe('F&O opening-break historical backtest', () => {
  it('uses the full archived universe, confirms a completed close break, then selects the date-matched ATM PE', () => {
    const result = prepareDay();
    assert.equal(result.status, 'SIGNAL');
    if (result.status !== 'SIGNAL') return;
    assert.equal(result.signal.symbol, 'AAA');
    assert.equal(result.signal.rank, 1);
    assert.equal(result.signal.previousCloseDate, '2026-12-17');
    assert.equal(result.signal.signalTime, '09:16');
    assert.equal(result.signal.entryTime, '09:17');
    assert.equal(result.signal.contract.token, '2001');
  });

  it('fails closed when any F&O stock is missing its exact opening or prior close data', () => {
    const result = prepareFnoOpeningBreakBacktestDay({
      marketDate,
      instruments: [
        ...instruments,
        { token: '1002', symbol: 'BBB-EQ', name: 'BBB', expiry: '', strike: 0, lotSize: 1, instrumentType: 'EQ', exchange: 'NSE' },
        { token: '2002', symbol: 'BBB31DEC26100PE', name: 'BBB', expiry: '31Dec2026', strike: 100, lotSize: 10, instrumentType: 'OPTSTK', exchange: 'NFO' }
      ],
      dailyClosesByToken: { '1001': [{ date: '2026-12-17', close: 100 }] },
      openingCandlesByToken: { '1001': [candle('09:15', 98, 99, 97, 98)] },
      spotCandlesByToken: { '1001': [candle('09:15', 98, 99, 97, 98), candle('09:16', 97.9, 98, 97, 97.5)] },
      hardExitTime: '09:25'
    });
    assert.equal(result.status, 'UNTESTABLE');
    if (result.status === 'UNTESTABLE') assert.match(result.reason, /ranking is incomplete/);
  });

  it('does not substitute an older close when the immediately preceding weekday candle is missing', () => {
    const monday = '2026-12-21';
    const mondayCandle = (time: string): FnoHistoricalCandle => ({ time: `${monday} ${time}:00`, open: 98, high: 99, low: 97, close: 98 });
    const result = rankFnoOpeningBreakBacktestUniverse({
      marketDate: monday,
      instruments,
      dailyClosesByToken: { '1001': [{ date: '2026-12-17', close: 100 }] },
      openingCandlesByToken: { '1001': [mondayCandle('09:15')] }
    });
    assert.equal(result.status, 'UNTESTABLE');
    if (result.status === 'UNTESTABLE') assert.match(result.omittedSymbols[0], /exact previous-weekday \(2026-12-18\).*older closes are not substituted/);
  });

  it('records the 10% premium target at its threshold and multiplies P&L by one lot', () => {
    const prepared = prepareDay();
    assert.equal(prepared.status, 'SIGNAL');
    if (prepared.status !== 'SIGNAL') return;
    const settled = settleFnoOpeningBreakBacktestTrade({
      signal: prepared.signal,
      optionCandles: [candle('09:17', 10, 10.8, 9.9, 10.5), candle('09:18', 10.5, 11.2, 10.4, 11)],
      holdMinutes: 5,
      hardExitTime: '09:25'
    });
    assert.equal(settled.status, 'TRADE');
    if (settled.status !== 'TRADE') return;
    assert.equal(settled.trade.exitReason, 'PROFIT_TARGET');
    assert.equal(settled.trade.exitPrice, 11);
    assert.equal(settled.trade.pnl, 10);
    assert.equal(settled.trade.returnPct, 10);
  });

  it('uses the last complete PE close at the configured hold deadline when the target is not reached', () => {
    const prepared = prepareDay();
    assert.equal(prepared.status, 'SIGNAL');
    if (prepared.status !== 'SIGNAL') return;
    const settled = settleFnoOpeningBreakBacktestTrade({
      signal: prepared.signal,
      optionCandles: [
        candle('09:17', 10, 10.5, 9.8, 10.2),
        candle('09:18', 10.2, 10.6, 10, 10.3),
        candle('09:19', 10.3, 10.7, 10.1, 10.4),
        candle('09:20', 10.4, 10.8, 10.2, 10.5),
        candle('09:21', 10.5, 10.9, 10.3, 10.6)
      ],
      holdMinutes: 5,
      hardExitTime: '09:25'
    });
    assert.equal(settled.status, 'TRADE');
    if (settled.status !== 'TRADE') return;
    assert.equal(settled.trade.exitReason, 'TIME_LIMIT');
    assert.equal(settled.trade.exitTime, '09:22');
    assert.equal(settled.trade.exitPrice, 10.6);
    assert.equal(settled.trade.pnl, 6);
  });

  it('does not verify a PE target when option candle history has a gap', () => {
    const prepared = prepareDay();
    assert.equal(prepared.status, 'SIGNAL');
    if (prepared.status !== 'SIGNAL') return;
    const settled = settleFnoOpeningBreakBacktestTrade({
      signal: prepared.signal,
      optionCandles: [candle('09:17', 10, 10.5, 9.8, 10.2), candle('09:19', 10.3, 11.5, 10.1, 11)],
      holdMinutes: 5,
      hardExitTime: '09:25'
    });
    assert.equal(settled.status, 'UNTESTABLE');
  });
});