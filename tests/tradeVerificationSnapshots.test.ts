import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createTradeVerificationSnapshotStore } from '../src/server/tradeVerificationSnapshotStore.ts';
import { MAX_TRADE_VERIFICATION_SNAPSHOTS } from '../src/utils/tradeVerificationSnapshots.ts';

function makeAuditResult() {
  return {
    ok: true,
    marketDate: '2026-12-18',
    dataSource: 'MSTOCK_TYPEB_HISTORICAL',
    requestedAt: '2026-12-18T10:00:00.000Z',
    totalSymbols: 1,
    signalCount: 1,
    selectedRanks: [1],
    openingDropThresholdPct: 0.2,
    rows: [{ symbol: 'RELIANCE', candles: [{ time: '2026-12-18 09:15:00', open: 100, close: 99 }] }]
  };
}

async function withSnapshotStore<T>(test: (directory: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(path.join(process.cwd(), 'data', 'trade-verification-snapshot-test-'));
  try {
    return await test(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe('trade verification snapshot file store', () => {
  it('saves full audit data locally and loads it without a browser database', async () => {
    await withSnapshotStore(async directory => {
      const store = createTradeVerificationSnapshotStore(directory);
      const saved = await store.save(makeAuditResult());

      assert.match(saved.id, /^[0-9a-f-]{36}$/i);
      assert.equal(saved.result.rows[0].symbol, 'RELIANCE');
      assert.deepEqual(await store.load(saved.id), saved);
      assert.deepEqual(await store.list(), [{
        id: saved.id,
        marketDate: saved.marketDate,
        requestedAt: saved.requestedAt,
        savedAt: saved.savedAt,
        dataSource: saved.dataSource,
        totalSymbols: saved.totalSymbols,
        signalCount: saved.signalCount,
        selectedRanks: saved.selectedRanks,
        openingDropThresholdPct: saved.openingDropThresholdPct
      }]);
      assert.deepEqual((await readdir(directory)).filter(name => name.endsWith('.json')), [`${saved.id}.json`]);
    });
  });

  it('retains only the newest 20 files and rejects unsafe or missing identifiers', async () => {
    await withSnapshotStore(async directory => {
      let tick = 0;
      const store = createTradeVerificationSnapshotStore(directory, () => new Date(Date.UTC(2026, 0, 1) + tick++));
      const saved = [];
      for (let index = 0; index < MAX_TRADE_VERIFICATION_SNAPSHOTS + 3; index += 1) {
        saved.push(await store.save(makeAuditResult()));
      }

      const snapshots = await store.list();
      assert.equal(snapshots.length, MAX_TRADE_VERIFICATION_SNAPSHOTS);
      assert.equal(snapshots[0].id, saved.at(-1)?.id);
      assert.equal(snapshots.at(-1)?.id, saved[3].id);
      assert.equal((await readdir(directory)).filter(name => name.endsWith('.json')).length, MAX_TRADE_VERIFICATION_SNAPSHOTS);
      assert.equal(await store.load('../outside'), undefined);
      assert.equal(await store.load('00000000-0000-4000-8000-000000000000'), undefined);
    });
  });

  it('does not save malformed audit payloads', async () => {
    await withSnapshotStore(async directory => {
      const store = createTradeVerificationSnapshotStore(directory);

      await assert.rejects(store.save({ ...makeAuditResult(), ok: false }), /invalid result/);
      assert.deepEqual(await store.list(), []);
    });
  });
});