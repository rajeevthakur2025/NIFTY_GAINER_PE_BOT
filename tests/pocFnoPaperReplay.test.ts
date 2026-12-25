import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearPocFnoPaperReplay,
  createPocFnoPaperReplay,
  parsePocFnoPaperReplay,
  POC_FNO_PAPER_REPLAY_STORAGE_KEY,
  readPocFnoPaperReplay,
  savePocFnoPaperReplay
} from '../src/utils/pocFnoPaperReplay.ts';

test('POC fixture replay produces visible deterministic open, closed, signal-only, and waiting states', () => {
  const replay = createPocFnoPaperReplay(1234);
  const alpha = replay.candidates.find(candidate => candidate.symbol === 'TEST_ALPHA')!;
  const beta = replay.candidates.find(candidate => candidate.symbol === 'TEST_BETA')!;
  const delta = replay.candidates.find(candidate => candidate.symbol === 'TEST_DELTA')!;
  const gamma = replay.candidates.find(candidate => candidate.symbol === 'TEST_GAMMA')!;

  assert.equal(replay.marketDate, '2026-12-24');
  assert.equal(replay.candidates.length, 5);
  assert.equal(alpha.trade?.status, 'OPEN');
  assert.equal(alpha.trade?.pnl, -10);
  assert.equal(beta.trade?.status, 'CLOSED');
  assert.equal(beta.trade?.pnl, 100);
  assert.equal(beta.trade?.exitReason, 'TIME_LIMIT');
  assert.equal(delta.signal, true);
  assert.equal(delta.trade, null);
  assert.equal(gamma.signal, false);
  assert.equal(gamma.trade, null);
});

test('POC fixture replay is isolated in its own browser-storage key and survives hydration', () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); }
  };
  const replay = createPocFnoPaperReplay(5678);

  assert.equal(savePocFnoPaperReplay(replay, storage), true);
  assert.equal(values.has('poc-fno-scanner-state-v1'), false);
  assert.equal(values.has(POC_FNO_PAPER_REPLAY_STORAGE_KEY), true);
  assert.deepEqual(readPocFnoPaperReplay(storage), replay);
  assert.deepEqual(parsePocFnoPaperReplay(JSON.stringify(replay)), replay);
  assert.equal(parsePocFnoPaperReplay('{invalid'), null);
  assert.equal(clearPocFnoPaperReplay(storage), true);
  assert.equal(readPocFnoPaperReplay(storage), null);
});

test('POC fixture replay storage failures do not throw or claim a saved result', () => {
  const storage = {
    getItem: () => { throw new Error('storage blocked'); },
    setItem: () => { throw new Error('storage blocked'); },
    removeItem: () => { throw new Error('storage blocked'); }
  };

  assert.equal(readPocFnoPaperReplay(storage), null);
  assert.equal(savePocFnoPaperReplay(createPocFnoPaperReplay(1), storage), false);
  assert.equal(clearPocFnoPaperReplay(storage), false);
});