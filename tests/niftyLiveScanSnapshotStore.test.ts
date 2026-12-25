import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createNiftyLiveScanSnapshotStore, type NiftyLiveScanResult } from '../src/server/niftyLiveScanSnapshotStore.ts';
import type { LiveTradeScanDiagnostic } from '../src/utils/liveTradeExplainer.ts';

function makeScan(marketDate = '2026-12-21'): NiftyLiveScanResult {
  return {
    ok: true,
    marketDate,
    dataReceivedAt: `${marketDate}T03:47:00.000Z`,
    isLiveMStockData: true,
    dataNotice: 'Verified current-session MStock scan.',
    readOnlyMode: true,
    totalScanned: 1,
    ranked: [{
      rank: 1,
      symbol: 'RELIANCE',
      instrumentToken: '2885',
      marketDate,
      lastCandleTime: `${marketDate} 09:16:00`,
      lastCandleTimestamp: Date.parse(`${marketDate}T03:46:00.000Z`),
      prevCloseDate: '2026-12-18',
      open: 100,
      high: 102,
      low: 99,
      prevClose: 98,
      ltp: 101,
      gapPct: 2.04,
      intradayChangePct: 1,
      dataSource: 'MSTOCK_INTRADAY'
    }],
    diagnostics: [{
      symbol: 'RELIANCE',
      status: 'ranked',
      reason: null,
      rank: 1,
      instrumentToken: '2885',
      marketDate,
      previousCloseDate: '2026-12-18',
      previousClose: 98,
      sessionOpen: 100,
      sessionOpenSource: 'INTRADAY_09:15_CANDLE',
      openingCandleSource: 'INTRADAY_09:15_CANDLE',
      gapPct: 2.04,
      intradayChangePct: 1,
      openingCandle: {
        time: `${marketDate} 09:15:00`,
        timestamp: Date.parse(`${marketDate}T03:45:00.000Z`),
        open: 100,
        high: 101,
        low: 99,
        close: 100,
        volume: 1000
      },
      lastCandle: {
        time: `${marketDate} 09:16:00`,
        timestamp: Date.parse(`${marketDate}T03:46:00.000Z`),
        open: 100,
        high: 102,
        low: 99,
        close: 101,
        volume: 2000
      },
      candles: [{
        time: `${marketDate} 09:15:00`,
        timestamp: Date.parse(`${marketDate}T03:45:00.000Z`),
        open: 100,
        high: 101,
        low: 99,
        close: 100,
        volume: 1000
      }]
    } as LiveTradeScanDiagnostic]
  };
}

async function withStore<T>(test: (directory: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(path.join(process.cwd(), 'data', 'nifty-live-scan-test-'));
  try {
    return await test(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe('NIFTY live scan snapshot store', () => {
  it('persists ranked data and fetched diagnostic candles across store instances', async () => {
    await withStore(async directory => {
      const store = createNiftyLiveScanSnapshotStore(directory, () => new Date('2026-12-21T04:00:00.000Z'));
      const saved = await store.save(makeScan());
      const reloadedStore = createNiftyLiveScanSnapshotStore(directory);
      const snapshot = await reloadedStore.load(saved.id);

      assert.equal(saved.rankedCount, 1);
      assert.equal(saved.diagnosticCount, 1);
      assert.deepEqual((await reloadedStore.list()).map(item => item.id), [saved.id]);
      assert.equal(snapshot?.ranked[0].symbol, 'RELIANCE');
      assert.equal(snapshot?.diagnostics[0].candles[0].close, 100);
    });
  });

  it('rejects invalid scan inputs and expires old sessions', async () => {
    await withStore(async directory => {
      const store = createNiftyLiveScanSnapshotStore(directory, () => new Date('2026-12-21T04:00:00.000Z'));
      await assert.rejects(store.save({ ...makeScan(), marketDate: '../invalid' }), /invalid and was not archived/i);
      const old = await store.save(makeScan('2026-11-20'));
      assert.equal(await store.load(old.id), undefined);
      assert.deepEqual(await store.list(), []);
      assert.equal(await store.load('../invalid'), undefined);
    });
  });
});