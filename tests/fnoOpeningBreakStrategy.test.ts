import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  compareFnoLiveChanges,
  compareFnoOpeningGaps,
  FNO_MARKET_CLOSE_TIME,
  FNO_SCAN_WINDOW_PRESETS,
  getFnoAfterClosePaperExit,
  getFnoLiveEntryEndTime,
  getLastFnoRegularSessionPeCandle,
  getFnoStockSymbolsFromScripMaster,
  getFnoScanSnapshotCandleTime,
  hasFnoOpeningBreak,
  isValidFnoLiveScanWindow,
  isValidFnoScanWindowMode,
  isValidFnoScanWindow,
  rankFnoLiveChangeLosers,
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

  it('shows every valid comparison while assigning loser ranks only to negative gaps', () => {
    assert.deepEqual(compareFnoOpeningGaps([
      { symbol: 'GAINER', open: 105, prevClose: 100 },
      { symbol: 'LOSER_B', open: 96, prevClose: 100 },
      { symbol: 'LOSER_A', open: 90, prevClose: 100 },
      { symbol: 'FLAT', open: 100, prevClose: 100 },
      { symbol: 'INVALID', open: 0, prevClose: 100 }
    ]), [
      { symbol: 'LOSER_A', open: 90, prevClose: 100, gapPct: -10, loserRank: 1 },
      { symbol: 'LOSER_B', open: 96, prevClose: 100, gapPct: -4, loserRank: 2 },
      { symbol: 'FLAT', open: 100, prevClose: 100, gapPct: 0, loserRank: null },
      { symbol: 'GAINER', open: 105, prevClose: 100, gapPct: 5, loserRank: null }
    ]);
  });

  it('ranks the captured live price change against previous close and keeps gainer comparisons visible', () => {
    const candidates = [
      { symbol: 'GAINER', price: 105, prevClose: 100 },
      { symbol: 'LOSER_B', price: 96, prevClose: 100 },
      { symbol: 'LOSER_A', price: 90, prevClose: 100 },
      { symbol: 'INVALID', price: 0, prevClose: 100 }
    ];
    assert.deepEqual(rankFnoLiveChangeLosers(candidates), [
      { rank: 1, symbol: 'LOSER_A', price: 90, prevClose: 100, changePct: -10 },
      { rank: 2, symbol: 'LOSER_B', price: 96, prevClose: 100, changePct: -4 }
    ]);
    assert.deepEqual(compareFnoLiveChanges(candidates), [
      { symbol: 'LOSER_A', price: 90, prevClose: 100, changePct: -10, loserRank: 1 },
      { symbol: 'LOSER_B', price: 96, prevClose: 100, changePct: -4, loserRank: 2 },
      { symbol: 'GAINER', price: 105, prevClose: 100, changePct: 5, loserRank: null }
    ]);
  });

  it('validates selectable paper windows separately from the live market-close cutoff', () => {
    assert.equal(isValidFnoScanWindow('09:15', '09:30'), true);
    assert.equal(isValidFnoScanWindow('09:15', '09:45'), true);
    assert.equal(isValidFnoScanWindow('09:16', '15:30'), true);
    assert.equal(isValidFnoScanWindow('14:45', '16:00'), true);
    assert.equal(isValidFnoScanWindow('14:45', '23:59'), true);
    assert.equal(isValidFnoScanWindow('15:30', '16:00'), false);
    assert.equal(isValidFnoScanWindow('09:15', '09:15'), false);
    assert.equal(isValidFnoScanWindow('14:45', '24:00'), false);
    assert.equal(isValidFnoScanWindow('bad', '15:30'), false);
    assert.equal(isValidFnoLiveScanWindow('14:45', '15:30'), true);
    assert.equal(isValidFnoLiveScanWindow('14:45', '16:00'), false);
    assert.equal(getFnoLiveEntryEndTime('14:45', '16:00'), FNO_MARKET_CLOSE_TIME);
    assert.equal(getFnoLiveEntryEndTime('14:45', '15:00'), '15:00');
    assert.deepEqual(FNO_SCAN_WINDOW_PRESETS.map(preset => [preset.start, preset.end]), [
      ['09:15', '09:30'], ['09:15', '09:45']
    ]);
    assert.equal(isValidFnoScanWindowMode('PRESET_15', '09:15', '09:30'), true);
    assert.equal(isValidFnoScanWindowMode('PRESET_15', '09:16', '09:30'), false);
    assert.equal(isValidFnoScanWindowMode('CUSTOM', '10:00', '10:30'), true);
    assert.equal(isValidFnoScanWindowMode('unknown', '10:00', '10:30'), false);
    assert.equal(getFnoScanSnapshotCandleTime('09:16'), '09:15');
    assert.equal(getFnoScanSnapshotCandleTime('09:15'), '09:14');
    assert.equal(getFnoScanSnapshotCandleTime('10:00'), '09:59');
  });

  it('selects only the latest valid PE candle from the current regular session for a delayed paper exit', () => {
    const candles = [
      { time: '2026-12-22 15:29:00', timestamp: 2000, close: 12 },
      { time: '2026-12-22 15:28:00', timestamp: 1000, close: 13 },
      { time: '2026-12-22 15:30:00', timestamp: 3000, close: 14 },
      { time: '2026-12-22 15:29:00', timestamp: 4000, close: 0 },
      { time: '2026-12-21 15:29:00', timestamp: 5000, close: 15 }
    ];
    assert.deepEqual(getLastFnoRegularSessionPeCandle(candles, '2026-12-22'), candles[0]);
    assert.equal(getLastFnoRegularSessionPeCandle([], '2026-12-22'), null);
  });

  it('only closes a delayed paper position after its selected end with a valid pre-close candle mark', () => {
    const input = {
      paperEndAtMs: 2000,
      now: 1999,
      marketCloseAtMs: 1000,
      lastMarketPrice: 25,
      lastMarketPriceAsOfMs: 900
    };
    assert.equal(getFnoAfterClosePaperExit(input), null);
    assert.equal(getFnoAfterClosePaperExit({ ...input, now: 2000, lastMarketPriceAsOfMs: 1100 }), null);
    assert.deepEqual(getFnoAfterClosePaperExit({ ...input, now: 2000 }), {
      exitAtMs: 2000,
      exitPrice: 25,
      exitPriceAsOfMs: 900
    });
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

  it('does not use a break candle that completed before the configured scan start', () => {
    const candles = [
      { time: '2026-12-19 09:15:00', timestamp: Date.parse('2026-12-19T03:45:00Z'), close: 99 },
      { time: '2026-12-19 09:16:00', timestamp: Date.parse('2026-12-19T03:46:00Z'), close: 99.5 }
    ];
    const now = Date.parse('2026-12-19T03:47:00Z');
    assert.equal(hasFnoOpeningBreak(100, candles.slice(0, 1), '2026-12-19', now, '09:16'), false);
    assert.equal(hasFnoOpeningBreak(100, candles, '2026-12-19', now, '09:16'), true);
  });
});