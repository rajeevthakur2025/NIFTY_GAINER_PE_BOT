import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createBreakoutLiveScanStore, type BreakoutLiveScanSaveInput } from '../src/server/breakoutLiveScanStore.ts';
import type { LiveBreakoutScanItem } from '../src/breakout/types.ts';

const marketDate = '2026-12-21';

function makeInput(candleTimes: string[], lastCandleTimestamp: number): BreakoutLiveScanSaveInput {
  return {
    marketDate,
    timestamp: '09:17:00',
    isLiveMStockData: true,
    dataNotice: 'Verified current-date candles.',
    dataReceivedAt: '2026-12-21T03:47:00.000Z',
    totalScanned: 1,
    candidates: [{ symbol: 'RELIANCE' } as LiveBreakoutScanItem],
    symbols: [{
      symbol: 'RELIANCE',
      token: '2885',
      lastCandleTimestamp,
      hasFullPrefix: true,
      ohlcQuote: { open: 100, high: 102, low: 99 },
      receivedAt: '2026-12-21T03:47:00.000Z'
    }],
    candlesBySymbol: {
      RELIANCE: candleTimes.map((time, index) => ({
        time,
        timestamp: Date.parse(`2026-12-21T${time}Z`),
        open: 100 + index,
        high: 101 + index,
        low: 99 + index,
        close: 100.5 + index,
        volume: 1_000 + index
      }))
    }
  };
}

async function withScanStore<T>(test: (directory: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(path.join(process.cwd(), 'data', 'breakout-live-scan-test-'));
  try {
    return await test(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe('breakout live scan archive store', () => {
  it('saves scan results and deduplicates minute candles while loading each scan at its original cutoff', async () => {
    await withScanStore(async directory => {
      let tick = Date.parse('2026-12-21T03:47:00.000Z');
      const store = createBreakoutLiveScanStore(directory, () => new Date(tick += 60_000));
      const first = await store.save(makeInput(['03:15:00', '03:16:00'], Date.parse('2026-12-21T03:16:00Z')));
      const secondInput = makeInput(['03:15:00', '03:16:00', '03:17:00'], Date.parse('2026-12-21T03:17:00Z'));
      secondInput.candlesBySymbol.RELIANCE[1].close = 98;
      const second = await store.save(secondInput);

      assert.equal(first.candidateCount, 1);
      assert.equal(second.candleSymbolCount, 1);
      assert.deepEqual((await store.list()).map(snapshot => snapshot.id), [second.id, first.id]);
      const firstLoaded = await store.load(first.id);
      const secondLoaded = await store.load(second.id);
      assert.equal(firstLoaded?.candlesBySymbol.RELIANCE.length, 2);
      assert.equal(firstLoaded?.candlesBySymbol.RELIANCE[1].close, 101.5);
      assert.equal(secondLoaded?.candlesBySymbol.RELIANCE.length, 3);
      assert.equal(secondLoaded?.candlesBySymbol.RELIANCE[1].close, 98);

      const dateFiles = await readdir(path.join(directory, marketDate));
      const candleLines = (await readFile(path.join(directory, marketDate, 'candles.jsonl'), 'utf8')).trim().split(/\r?\n/);
      assert.equal(dateFiles.filter(file => file.endsWith('.json')).length, 2);
      assert.equal(candleLines.length, 4);

      const reloadedStore = createBreakoutLiveScanStore(directory);
      assert.equal((await reloadedStore.load(second.id))?.candlesBySymbol.RELIANCE.length, 3);
      assert.equal((await reloadedStore.load(first.id))?.candlesBySymbol.RELIANCE[1].close, 101.5);
    });
  });

  it('rejects malformed scan data and unsafe snapshot identifiers', async () => {
    await withScanStore(async directory => {
      const store = createBreakoutLiveScanStore(directory);
      await assert.rejects(store.save({ ...makeInput(['03:15:00'], Date.parse('2026-12-21T03:15:00Z')), marketDate: '../bad' }), /invalid and was not archived/i);
      assert.equal(await store.load('../outside'), undefined);
      assert.deepEqual(await store.list(), []);
    });
  });

  it('expires snapshots older than the retention window when history is accessed', async () => {
    await withScanStore(async directory => {
      const store = createBreakoutLiveScanStore(directory, () => new Date('2026-12-21T04:00:00.000Z'));
      const oldInput = makeInput(['03:15:00'], Date.parse('2026-11-20T03:15:00Z'));
      oldInput.marketDate = '2026-11-20';
      const oldSnapshot = await store.save(oldInput);

      assert.equal(await store.load(oldSnapshot.id), undefined);
      assert.deepEqual(await store.list(), []);
    });
  });
});