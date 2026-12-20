import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  getFnoStockSymbolsFromScripMaster,
  hasFnoOpeningBreak,
  rankFnoOpeningGapLosers
} from '../src/utils/fnoOpeningBreakStrategy.ts';

describe('F&O opening-gap loser strategy', () => {
  it('builds the universe from active stock PE contracts only', () => {
    const equities = [
      { symbol: 'ABC-EQ', name: 'ABC', token: '1', exchange: 'NSE', instrumentType: 'EQ' },
      { symbol: 'XYZ-EQ', name: 'XYZ', token: '2', exchange: 'NSE', instrumentType: 'EQ' }
    ];
    const contracts = [
      { symbol: 'ABC26DEC100PE', name: 'ABC26DEC100PE', expiry: '29Dec2026', strike: 100, lotSize: 10, instrumentType: 'OPTSTK', exchange: 'NFO', token: '10' },
      { symbol: 'XYZ26DEC100CE', name: 'XYZ26DEC100CE', expiry: '29Dec2026', strike: 100, lotSize: 10, instrumentType: 'OPTSTK', exchange: 'NFO', token: '11' },
      { symbol: 'NIFTY26DEC25000PE', name: 'NIFTY26DEC25000PE', expiry: '29Dec2026', strike: 25000, lotSize: 25, instrumentType: 'OPTIDX', exchange: 'NFO', token: '12' },
      { symbol: 'ABC26NOV100PE', name: 'ABC26NOV100PE', expiry: '27Nov2026', strike: 100, lotSize: 10, instrumentType: 'OPTSTK', exchange: 'NFO', token: '13' }
    ];

    assert.deepEqual(getFnoStockSymbolsFromScripMaster(equities, contracts, '2026-12-19'), ['ABC']);
  });

  it('ranks only negative opening gaps from most negative to least negative', () => {
    assert.deepEqual(rankFnoOpeningGapLosers([
      { symbol: 'GAINER', open: 105, prevClose: 100 },
      { symbol: 'LOSER_B', open: 96, prevClose: 100 },
      { symbol: 'LOSER_A', open: 90, prevClose: 100 },
      { symbol: 'INVALID', open: 0, prevClose: 100 }
    ]), [
      { rank: 1, symbol: 'LOSER_A', open: 90, prevClose: 100, gapPct: -10 },
      { rank: 2, symbol: 'LOSER_B', open: 96, prevClose: 100, gapPct: -4 }
    ]);
    assert.deepEqual(rankFnoOpeningGapLosers([{ symbol: 'FLAT', open: 100, prevClose: 100 }]), []);
  });

  it('requires a completed post-open one-minute close below the opening price', () => {
    const candles = [
      { time: '2026-12-19 09:15:00', timestamp: Date.parse('2026-12-19T03:45:00Z'), close: 99 },
      { time: '2026-12-19 09:16:00', timestamp: Date.parse('2026-12-19T03:46:00Z'), close: 99.5, low: 98 },
      { time: '2026-12-19 09:17:00', timestamp: Date.parse('2026-12-19T03:47:00Z'), close: 99.8, low: 98 }
    ];

    assert.equal(hasFnoOpeningBreak(100, candles, '2026-12-19', Date.parse('2026-12-19T03:46:59Z')), false);
    assert.equal(hasFnoOpeningBreak(100, candles, '2026-12-19', Date.parse('2026-12-19T03:47:00Z')), true);
    assert.equal(hasFnoOpeningBreak(100, [{ ...candles[1], close: 100.1 }], '2026-12-19', Date.parse('2026-12-19T03:47:00Z')), false);
    assert.equal(hasFnoOpeningBreak(0, candles, '2026-12-19', Date.parse('2026-12-19T03:47:00Z')), false);
  });
});