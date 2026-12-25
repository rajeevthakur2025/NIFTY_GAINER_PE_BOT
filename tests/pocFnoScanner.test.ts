import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canOfferPocFnoPaperEntry,
  getPocFnoEntryBlockReason,
  getPocFnoPaperEntryModeBlockReason,
  getPocFnoExitReason,
  isPocFnoEntryReady,
  isPocFnoOpeningBreak,
  isValidPocFnoSnapshotCandidate,
  isValidPocFnoScanWindow,
  selectPocFnoTopLosers
} from '../src/utils/pocFnoScanner.ts';

const candidates = [
  { rank: 6, symbol: 'SIX', instrumentToken: '106', changePct: -6 },
  { rank: 1, symbol: 'ZERO', instrumentToken: '100', changePct: 0 },
  { rank: 3, symbol: 'THREE', instrumentToken: '103', changePct: -3 },
  { rank: 2, symbol: 'TWO', instrumentToken: '102', changePct: -2 },
  { rank: 5, symbol: 'FIVE', instrumentToken: '105', changePct: -5 },
  { rank: 4, symbol: 'FOUR', instrumentToken: '104', changePct: -4 },
  { rank: 7, symbol: 'GAINER', instrumentToken: '107', changePct: 1 }
];

test('POC F&O ranks the five most negative eligible records and assigns fresh ranks', () => {
  const result = selectPocFnoTopLosers(candidates);

  assert.deepEqual(result.map(row => [row.rank, row.symbol, row.changePct]), [
    [1, 'SIX', -6],
    [2, 'FIVE', -5],
    [3, 'FOUR', -4],
    [4, 'THREE', -3],
    [5, 'TWO', -2]
  ]);
});

test('POC F&O accepts preset and custom windows only within regular-session bounds', () => {
  assert.equal(isValidPocFnoScanWindow('09:15', '09:30'), true);
  assert.equal(isValidPocFnoScanWindow('09:15', '09:45'), true);
  assert.equal(isValidPocFnoScanWindow('10:05', '14:20'), true);
  assert.equal(isValidPocFnoScanWindow('09:14', '09:30'), false);
  assert.equal(isValidPocFnoScanWindow('15:30', '15:31'), false);
  assert.equal(isValidPocFnoScanWindow('09:30', '09:30'), false);
  assert.equal(isValidPocFnoScanWindow('14:00', '15:31'), false);
});

test('POC F&O break signal requires a fresh same-session LTP strictly below the 09:15 open', () => {
  const signal = {
    openingPrice: 100,
    ltp: 99.99,
    quoteMarketDate: '2026-12-23',
    marketDate: '2026-12-23',
    quoteAtMs: 10_000,
    now: 10_100
  };

  assert.equal(isPocFnoOpeningBreak(signal), true);
  assert.equal(isPocFnoOpeningBreak({ ...signal, ltp: 100 }), false);
  assert.equal(isPocFnoOpeningBreak({ ...signal, ltp: 101 }), false);
  assert.equal(isPocFnoOpeningBreak({ ...signal, quoteMarketDate: '2026-12-22' }), false);
  assert.equal(isPocFnoOpeningBreak({ ...signal, quoteAtMs: 0 }), false);
  assert.equal(isPocFnoOpeningBreak({ ...signal, now: 130_001 }), false);
});

test('POC F&O entry review requires a fresh current-session PE price and resolved contract', () => {
  const readyCandidate = {
    canEnter: true,
    peContract: { token: '9001' },
    peLtp: 120,
    peLtpTimestamp: 10_000
  };

  assert.equal(isPocFnoEntryReady(readyCandidate, '2026-12-23', '2026-12-23', 10_100), true);
  assert.equal(isPocFnoEntryReady({ ...readyCandidate, peLtp: null }, '2026-12-23', '2026-12-23', 10_100), false);
  assert.equal(isPocFnoEntryReady({ ...readyCandidate, peLtpTimestamp: null }, '2026-12-23', '2026-12-23', 10_100), false);
  assert.equal(isPocFnoEntryReady(readyCandidate, '2026-12-23', '2026-12-23', 130_001), false);
  assert.equal(isPocFnoEntryReady(readyCandidate, '2026-12-22', '2026-12-23', 10_100), false);
  assert.equal(isPocFnoEntryReady({ ...readyCandidate, peContract: null }, '2026-12-23', '2026-12-23', 10_100), false);
  assert.equal(isPocFnoEntryReady({ ...readyCandidate, canEnter: false }, '2026-12-23', '2026-12-23', 10_100), false);
});

test('POC F&O paper entries stay blocked until paper mode is explicitly enabled', () => {
  assert.equal(getPocFnoPaperEntryModeBlockReason(false), 'PAPER_MODE_DISABLED');
  assert.equal(getPocFnoPaperEntryModeBlockReason(true), null);
  assert.equal(canOfferPocFnoPaperEntry(false, true, false), false);
  assert.equal(canOfferPocFnoPaperEntry(true, false, false), false);
  assert.equal(canOfferPocFnoPaperEntry(true, true, true), false);
  assert.equal(canOfferPocFnoPaperEntry(true, true, false), true);
});

test('POC F&O fresh-entry gate returns a safe reason code for each blocker', () => {
  const readyCandidate = {
    canEnter: true,
    peContract: { token: '9001' },
    peLtp: 120,
    peLtpTimestamp: 10_000
  };

  assert.equal(getPocFnoEntryBlockReason(null, '2026-12-23', '2026-12-23', 10_100), 'CANDIDATE_MISSING');
  assert.equal(getPocFnoEntryBlockReason({ ...readyCandidate, peContract: null }, '2026-12-23', '2026-12-23', 10_100), 'PE_CONTRACT_MISSING');
  assert.equal(getPocFnoEntryBlockReason({ ...readyCandidate, peLtp: null }, '2026-12-23', '2026-12-23', 10_100), 'PE_PRICE_MISSING');
  assert.equal(getPocFnoEntryBlockReason({ ...readyCandidate, peLtpTimestamp: null }, '2026-12-23', '2026-12-23', 10_100), 'PE_TIMESTAMP_MISSING');
  assert.equal(getPocFnoEntryBlockReason(readyCandidate, '2026-12-22', '2026-12-23', 10_100), 'PE_DATE_MISMATCH');
  assert.equal(getPocFnoEntryBlockReason(readyCandidate, '2026-12-23', '2026-12-23', 130_001), 'PE_QUOTE_STALE');
  assert.equal(getPocFnoEntryBlockReason({ ...readyCandidate, peLtpTimestamp: 10_101 }, '2026-12-23', '2026-12-23', 10_100), 'PE_QUOTE_FUTURE');
  assert.equal(getPocFnoEntryBlockReason({ ...readyCandidate, error: 'blocked' }, '2026-12-23', '2026-12-23', 10_100), 'CANDIDATE_DATA_BLOCKED');
  assert.equal(getPocFnoEntryBlockReason({ ...readyCandidate, canEnter: false }, '2026-12-23', '2026-12-23', 10_100), 'SIGNAL_NOT_ELIGIBLE');
});

test('POC F&O entry snapshot accepts only its owner, date, window, and fixed top-five candidates', () => {
  const snapshot = {
    scanId: 'scan-123',
    clientCodeHash: 'client-hash',
    mode: 'MStock Provided',
    marketDate: '2026-12-23',
    scanStartTime: '09:15',
    scanEndTime: '09:30',
    expiresAt: 20_000,
    entriesStopped: false,
    candidates: [
      { rank: 1, symbol: 'SIX', instrumentToken: '106', changePct: -6 },
      { rank: 2, symbol: 'FIVE', instrumentToken: '105', changePct: -5 }
    ]
  };
  const expected = {
    scanId: 'scan-123',
    clientCodeHash: 'client-hash',
    marketDate: '2026-12-23',
    scanStartTime: '09:15',
    scanEndTime: '09:30',
    symbol: 'SIX',
    rank: 1,
    now: 10_000
  };

  assert.equal(isValidPocFnoSnapshotCandidate(snapshot, expected), true);
  assert.equal(isValidPocFnoSnapshotCandidate(snapshot, { ...expected, clientCodeHash: 'another-client' }), false);
  assert.equal(isValidPocFnoSnapshotCandidate(snapshot, { ...expected, scanId: 'other-scan' }), false);
  assert.equal(isValidPocFnoSnapshotCandidate(snapshot, { ...expected, marketDate: '2026-12-22' }), false);
  assert.equal(isValidPocFnoSnapshotCandidate(snapshot, { ...expected, scanEndTime: '09:45' }), false);
  assert.equal(isValidPocFnoSnapshotCandidate(snapshot, { ...expected, now: 20_000 }), false);
  assert.equal(isValidPocFnoSnapshotCandidate({ ...snapshot, entriesStopped: true }, expected), false);
  assert.equal(isValidPocFnoSnapshotCandidate(snapshot, { ...expected, symbol: 'OUTSIDE' }), false);
  assert.equal(isValidPocFnoSnapshotCandidate(snapshot, { ...expected, rank: 2 }), false);
});

test('POC F&O exits each position at per-position rupee loss/profit limits or selected end', () => {
  assert.equal(getPocFnoExitReason(100, 70, 100, 20_000, 10_000), 'STOP_LOSS');
  assert.equal(getPocFnoExitReason(100, 140, 100, 20_000, 10_000), 'PROFIT_TARGET');
  assert.equal(getPocFnoExitReason(100, 90, 100, 20_000, 10_000), null);
  assert.equal(getPocFnoExitReason(100, null, 100, 10_000, 10_000), 'TIME_LIMIT');
  assert.equal(getPocFnoExitReason(100, 140, 100, 10_000, 10_000), 'TIME_LIMIT');
  assert.equal(getPocFnoExitReason(100, 0, 100, 20_000, 10_000), null);
  assert.equal(getPocFnoExitReason(100, 80, 0, 20_000, 10_000), null);
});