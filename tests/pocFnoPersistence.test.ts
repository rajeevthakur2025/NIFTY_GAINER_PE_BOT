import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePersistedPocState } from '../src/hooks/usePocFnoScanner.ts';
import { getPocFnoUnpersistedPaperTrades } from '../src/utils/pocFnoScanner.ts';

test('POC F&O state hydration reports empty, malformed, invalid, and restored storage safely', () => {
  assert.equal(parsePersistedPocState(null).storageStatus, 'EMPTY');
  assert.equal(parsePersistedPocState('{bad-json').storageStatus, 'READ_FAILED');
  assert.equal(parsePersistedPocState('[]').storageStatus, 'INVALID_FORMAT');

  const restored = parsePersistedPocState(JSON.stringify({
    mode: 'DB OHLC + MStock LTP',
    scanStartTime: '09:15',
    scanEndTime: '09:45',
    scanDate: '2026-12-23',
    scanState: 'ACTIVE',
    scan: { scanId: 'scan-1', topLosers: [{ symbol: 'TCS', rank: 1 }] },
    entriesStopped: false,
    paperTradingEnabled: true,
    paperTrades: [{ id: 'scan-1:TCS', scanId: 'scan-1', marketDate: '2026-12-23', symbol: 'TCS', status: 'OPEN' }]
  }));

  assert.equal(restored.storageStatus, 'RESTORED');
  assert.equal(restored.mode, 'DB OHLC + MStock LTP');
  assert.equal(restored.scanState, 'ACTIVE');
  assert.equal(restored.paperTrades[0].symbol, 'TCS');
  assert.equal('paperTradingEnabled' in restored, false);
  assert.match(restored.recoveryNotice || '', /Recovered scan scan-1/);
});

test('POC F&O hydration identifies an interrupted ranking capture and preserves paper history', () => {
  const restored = parsePersistedPocState(JSON.stringify({
    scanDate: '2026-12-23',
    scanState: 'CAPTURING',
    paperTrades: [{ id: 'scan-1:TCS', scanId: 'scan-1', marketDate: '2026-12-23', symbol: 'TCS', status: 'OPEN' }]
  }));

  assert.equal(restored.scanState, 'FAILED');
  assert.match(restored.recoveryNotice || '', /reloaded while the ranking snapshot was being captured/i);
  assert.equal(restored.paperTrades[0].symbol, 'TCS');
});

test('POC F&O hydration reports an unavailable active snapshot rather than showing a fresh scan', () => {
  const restored = parsePersistedPocState(JSON.stringify({
    scanDate: '2026-12-23',
    scanState: 'ACTIVE',
    scan: null,
    paperTrades: []
  }));

  assert.equal(restored.scanState, 'FAILED');
  assert.match(restored.recoveryNotice || '', /snapshot ID is unavailable/i);
});

test('POC F&O persistence identifies only client-side positions not yet confirmed saved', () => {
  const trades = [{ id: 'existing', symbol: 'ABC' }, { id: 'new', symbol: 'TCS' }];
  assert.deepEqual(getPocFnoUnpersistedPaperTrades(trades, new Set(['existing'])), [trades[1]]);
  assert.deepEqual(getPocFnoUnpersistedPaperTrades(trades, new Set(['existing', 'new'])), []);
});