import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  NIFTY_ENTRY_END_STORAGE_KEY,
  NIFTY_ENTRY_START_STORAGE_KEY,
  NIFTY_PAPER_TRADES_STORAGE_KEY,
  readNiftyEntryEnd,
  readNiftyEntryStart,
  readNiftyPaperTrades,
  writeNiftyEntryEnd,
  writeNiftyEntryStart,
  writeNiftyPaperTrades
} from '../src/utils/niftyLiveMonitorPersistence.ts';

function createStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    get: (key: string) => values.get(key)
  };
}

describe('NIFTY Live Monitor persistence', () => {
  it('hydrates paper trades and returns an empty list for absent or invalid data', () => {
    const trades = [{ id: 'paper-1', status: 'OPEN_PAPER' }];
    const storage = createStorage({ [NIFTY_PAPER_TRADES_STORAGE_KEY]: JSON.stringify(trades) });
    assert.deepEqual(readNiftyPaperTrades(storage), trades);
    assert.deepEqual(readNiftyPaperTrades(createStorage()), []);
    assert.deepEqual(readNiftyPaperTrades(createStorage({ [NIFTY_PAPER_TRADES_STORAGE_KEY]: '{' })), []);
    assert.deepEqual(readNiftyPaperTrades(createStorage({ [NIFTY_PAPER_TRADES_STORAGE_KEY]: '{"id":"bad"}' })), []);
  });

  it('serializes paper trades and preserves configured entry-window storage keys', () => {
    const storage = createStorage();
    const trades = [{ id: 'paper-2', status: 'CLOSED_PAPER' }];
    writeNiftyPaperTrades(trades, storage);
    writeNiftyEntryStart('09:20', storage);
    writeNiftyEntryEnd('09:45', storage);
    assert.equal(storage.get(NIFTY_PAPER_TRADES_STORAGE_KEY), JSON.stringify(trades));
    assert.equal(readNiftyPaperTrades(storage).length, 1);
    assert.equal(readNiftyEntryStart(storage, '09:15'), '09:20');
    assert.equal(readNiftyEntryEnd(storage, '09:30'), '09:45');
    assert.equal(readNiftyEntryStart(createStorage(), '09:15'), '09:15');
    assert.equal(readNiftyEntryEnd(createStorage(), '09:30'), '09:30');
    assert.equal(NIFTY_ENTRY_START_STORAGE_KEY, 'mstock_live_entry_start');
    assert.equal(NIFTY_ENTRY_END_STORAGE_KEY, 'mstock_live_entry_end');
  });
});