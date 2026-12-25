import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  rankFnoOpeningBreakBacktestUniverse,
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

describe('F&O historical universe ranking', () => {

  it('ranks by the configured scan snapshot rather than by the 09:15 opening gap', () => {
    const secondStock: FnoScripRecord[] = [
      { token: '1002', symbol: 'BBB-EQ', name: 'BBB', expiry: '', strike: 0, lotSize: 1, instrumentType: 'EQ', exchange: 'NSE' },
      { token: '2002', symbol: 'BBB31DEC26100PE', name: 'BBB', expiry: '31Dec2026', strike: 100, lotSize: 10, instrumentType: 'OPTSTK', exchange: 'NFO' }
    ];
    const result = rankFnoOpeningBreakBacktestUniverse({
      marketDate,
      scanStartTime: '09:16',
      instruments: [...instruments, ...secondStock],
      dailyClosesByToken: {
        '1001': [{ date: '2026-12-17', close: 100 }],
        '1002': [{ date: '2026-12-17', close: 100 }]
      },
      openingCandlesByToken: {
        '1001': [candle('09:15', 80, 81, 79, 80)],
        '1002': [candle('09:15', 99, 100, 98, 99)]
      },
      scanCandlesByToken: {
        '1001': [candle('09:15', 80, 95, 79, 95)],
        '1002': [candle('09:15', 99, 100, 89, 90)]
      }
    });
    assert.equal(result.status, 'RANKED');
    if (result.status === 'RANKED') {
      assert.equal(result.topLoser.symbol, 'BBB');
      assert.equal(result.topLoser.changePct, -10);
      assert.equal(result.topLoser.openingPrice, 99);
    }
  });

  it('fails closed when any F&O stock is missing its exact opening or prior close data', () => {
    const result = rankFnoOpeningBreakBacktestUniverse({
      marketDate,
      scanStartTime: '09:16',
      instruments: [
        ...instruments,
        { token: '1002', symbol: 'BBB-EQ', name: 'BBB', expiry: '', strike: 0, lotSize: 1, instrumentType: 'EQ', exchange: 'NSE' },
        { token: '2002', symbol: 'BBB31DEC26100PE', name: 'BBB', expiry: '31Dec2026', strike: 100, lotSize: 10, instrumentType: 'OPTSTK', exchange: 'NFO' }
      ],
      dailyClosesByToken: { '1001': [{ date: '2026-12-17', close: 100 }] },
      openingCandlesByToken: { '1001': [candle('09:15', 98, 99, 97, 98)] },
      scanCandlesByToken: { '1001': [candle('09:15', 98, 99, 97, 98)] },
    });
    assert.equal(result.status, 'UNTESTABLE');
    if (result.status === 'UNTESTABLE') assert.match(result.reason, /ranking is incomplete/);
  });

  it('does not substitute an older close when the immediately preceding weekday candle is missing', () => {
    const monday = '2026-12-21';
    const mondayCandle = (time: string): FnoHistoricalCandle => ({ time: `${monday} ${time}:00`, open: 98, high: 99, low: 97, close: 98 });
    const result = rankFnoOpeningBreakBacktestUniverse({
      marketDate: monday,
      scanStartTime: '09:16',
      instruments,
      dailyClosesByToken: { '1001': [{ date: '2026-12-17', close: 100 }] },
      openingCandlesByToken: { '1001': [mondayCandle('09:15')] },
      scanCandlesByToken: { '1001': [mondayCandle('09:15')] }
    });
    assert.equal(result.status, 'UNTESTABLE');
    if (result.status === 'UNTESTABLE') assert.match(result.omittedSymbols[0], /exact previous-weekday \(2026-12-18\).*older closes are not substituted/);
  });

});