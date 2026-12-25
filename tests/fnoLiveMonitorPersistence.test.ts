import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FNO_AUTO_PAPER_STORAGE_KEY,
  FNO_MONITORING_DATE_STORAGE_KEY,
  FNO_MONITORING_STORAGE_KEY,
  FNO_PAPER_TRADES_STORAGE_KEY,
  FNO_SCAN_END_TIME_STORAGE_KEY,
  FNO_SCAN_WINDOW_MODE_STORAGE_KEY,
  FNO_SCAN_START_TIME_STORAGE_KEY,
  FNO_STOP_LOSS_PCT_STORAGE_KEY,
  FNO_SCAN_STORAGE_KEY,
  readFnoAutoPaper,
  readFnoScanEndTime,
  readFnoScanWindowMode,
  readFnoScanStartTime,
  readFnoStopLossPct,
  readFnoMonitoring,
  readFnoPaperTrades,
  readFnoScan
} from '../src/utils/fnoLiveMonitorPersistence.ts';

function createStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: (key: string) => values.get(key) ?? null };
}

describe('F&O Live Monitor persistence hydration', () => {
  it('hydrates paper trades and only restores a scan from the current market date', () => {
    const trades = [{ id: 'fno-paper-1', status: 'OPEN_PAPER' }];
    const scan = { marketDate: '2026-12-22', scanStartTime: '09:16', scanEndTime: '15:30', ranked: [{ symbol: 'ABC' }] };
    const storage = createStorage({
      [FNO_PAPER_TRADES_STORAGE_KEY]: JSON.stringify(trades),
      [FNO_SCAN_STORAGE_KEY]: JSON.stringify(scan)
    });
    assert.deepEqual(readFnoPaperTrades(storage), trades);
    assert.deepEqual(readFnoScan('2026-12-22', storage), scan);
    assert.deepEqual(readFnoScan('2026-12-22', storage, '09:16', '15:30'), scan);
    assert.equal(readFnoScan('2026-12-22', storage, '09:30', '15:30'), null);
    assert.equal(readFnoScan('2026-12-21', storage), null);
    assert.equal(readFnoScan('2026-12-22', createStorage({ [FNO_SCAN_STORAGE_KEY]: JSON.stringify({ marketDate: '2026-12-22', ranked: [] }) })), null);
    assert.deepEqual(readFnoPaperTrades(createStorage({ [FNO_PAPER_TRADES_STORAGE_KEY]: '{' })), []);
  });

  it('restores monitoring only for its saved market date and validates independent scan times', () => {
    const storage = createStorage({
      [FNO_MONITORING_STORAGE_KEY]: 'true',
      [FNO_MONITORING_DATE_STORAGE_KEY]: '2026-12-22',
      [FNO_AUTO_PAPER_STORAGE_KEY]: 'false',
      [FNO_SCAN_START_TIME_STORAGE_KEY]: '09:15',
      [FNO_SCAN_END_TIME_STORAGE_KEY]: '09:45',
      [FNO_SCAN_WINDOW_MODE_STORAGE_KEY]: 'PRESET_30',
      [FNO_STOP_LOSS_PCT_STORAGE_KEY]: '25'
    });
    assert.equal(readFnoMonitoring(storage, '2026-12-22'), true);
    assert.equal(readFnoMonitoring(storage, '2026-12-21'), false);
    assert.equal(readFnoAutoPaper(storage), false);
    assert.equal(readFnoScanStartTime(storage), '09:15');
    assert.equal(readFnoScanEndTime(storage), '09:45');
    assert.equal(readFnoScanWindowMode(storage), 'PRESET_30');
    assert.equal(readFnoStopLossPct(storage), 25);
    assert.equal(readFnoScanStartTime(createStorage({ [FNO_SCAN_START_TIME_STORAGE_KEY]: '09:14' })), '09:15');
    assert.equal(readFnoScanEndTime(createStorage({ [FNO_SCAN_END_TIME_STORAGE_KEY]: '09:15' })), '09:30');
    assert.equal(readFnoScanWindowMode(createStorage({}), '09:15', '09:30'), 'PRESET_15');
    assert.equal(readFnoScanWindowMode(createStorage({}), '10:00', '10:30'), 'CUSTOM');
    assert.equal(readFnoStopLossPct(createStorage({ [FNO_STOP_LOSS_PCT_STORAGE_KEY]: '100' })), 20);
  });
});