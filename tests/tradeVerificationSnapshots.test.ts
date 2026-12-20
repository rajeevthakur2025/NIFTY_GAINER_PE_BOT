import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createTradeVerificationSnapshotStore } from '../src/server/tradeVerificationSnapshotStore.ts';
import {
  listTradeVerificationSnapshots,
  loadTradeVerificationSnapshot,
  MAX_TRADE_VERIFICATION_SNAPSHOTS,
  sortTradeVerificationSnapshots
} from '../src/utils/tradeVerificationSnapshots.ts';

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

describe('trade verification snapshot API helpers', () => {
  it('sorts a copied list and loads a URI-encoded snapshot', async () => {
    const snapshots = [
      { id: 'old', savedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'new', savedAt: '2026-01-02T00:00:00.000Z' }
    ];
    const originalFetch = globalThis.fetch;
    const requestedUrls: string[] = [];
    globalThis.fetch = (async input => {
      requestedUrls.push(String(input));
      const body = requestedUrls.length === 1
        ? { ok: true, snapshots }
        : { ok: true, snapshot: { id: 'a/b', result: { signalCount: 1 } } };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;

    try {
      const listed = await listTradeVerificationSnapshots();
      assert.deepEqual(listed.map(item => item.id), ['new', 'old']);
      assert.deepEqual(snapshots.map(item => item.id), ['old', 'new']);
      assert.deepEqual(await loadTradeVerificationSnapshot('a/b'), { id: 'a/b', result: { signalCount: 1 } });
      assert.deepEqual(requestedUrls, [
        '/api/trade-verification/snapshots',
        '/api/trade-verification/snapshots/a%2Fb'
      ]);
      assert.deepEqual(sortTradeVerificationSnapshots([], 0), []);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('returns an empty list for malformed list payloads and surfaces API errors', async () => {
    const originalFetch = globalThis.fetch;
    let response: Response;
    globalThis.fetch = (async () => response) as typeof fetch;

    try {
      response = new Response(JSON.stringify({ ok: true, snapshots: null }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
      assert.deepEqual(await listTradeVerificationSnapshots(), []);

      response = new Response(JSON.stringify({ ok: false, error: 'Snapshot service unavailable.' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
      await assert.rejects(listTradeVerificationSnapshots(), /Snapshot service unavailable/);

      response = new Response(JSON.stringify({ ok: false }), {
        status: 503,
        headers: { 'content-type': 'application/json' }
      });
      await assert.rejects(loadTradeVerificationSnapshot('missing'), /Saved audit snapshot failed \(HTTP 503\)/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});