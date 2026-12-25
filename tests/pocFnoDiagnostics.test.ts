import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildPocFnoDiagnosticDetails,
  getPocFnoCandidateRowDiagnosticStatus,
  logPocFnoPaperDiagnostic
} from '../src/utils/pocFnoDiagnostics.ts';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('POC F&O diagnostic details correlate safely and discard credentials, tokens, and payloads', () => {
  const details = buildPocFnoDiagnosticDetails({
    scanId: 'scan-123',
    marketDate: '2026-12-23',
    symbol: 'tcs',
    eventAtMs: 1_000
  }, {
    reasonCode: 'PE_QUOTE_STALE',
    quoteAgeMs: 120_001,
    hasPeContract: true,
    sessionToken: 'do-not-log',
    peToken: '9001',
    providerPayload: { secret: true }
  } as any);

  assert.deepEqual(details, {
    scanId: 'scan-123',
    marketDate: '2026-12-23',
    symbol: 'TCS',
    eventTimestamp: '1970-01-01T00:00:01.000Z',
    reasonCode: 'PE_QUOTE_STALE',
    quoteAgeMs: 120_001,
    hasPeContract: true
  });

  assert.equal(buildPocFnoDiagnosticDetails({}, { reasonCode: 'PAPER_MODE_DISABLED' }).reasonCode, 'PAPER_MODE_DISABLED');
});

test('POC F&O row diagnostic distinguishes paper open, closed, and hidden-by-live states', () => {
  assert.deepEqual(getPocFnoCandidateRowDiagnosticStatus('OPEN', false), {
    rowPositionType: 'PAPER',
    rowStatus: 'PAPER_OPEN'
  });
  assert.deepEqual(getPocFnoCandidateRowDiagnosticStatus('CLOSED', false), {
    rowPositionType: 'PAPER',
    rowStatus: 'PAPER_CLOSED'
  });
  assert.deepEqual(getPocFnoCandidateRowDiagnosticStatus('OPEN', true), {
    rowPositionType: 'LIVE',
    rowStatus: 'LIVE_POSITION'
  });
  assert.deepEqual(getPocFnoCandidateRowDiagnosticStatus(null, false), {
    rowPositionType: 'NONE',
    rowStatus: 'NO_POSITION'
  });
});

test('POC F&O hook and page wire paper-entry, persistence, hydration, and row-status events', () => {
  const hook = readFileSync(path.join(projectRoot, 'src', 'hooks', 'usePocFnoScanner.ts'), 'utf8');
  const page = readFileSync(path.join(projectRoot, 'src', 'components', 'POCFnoTab.tsx'), 'utf8');

  for (const event of [
    'POC_FNO_PAPER_ENTRY_CONFIRMATION_STARTED',
    'POC_FNO_PAPER_ENTRY_FRESHNESS_REJECTED',
    'POC_FNO_PAPER_ENTRY_CREATED',
    'POC_FNO_PAPER_POSITION_EXITED',
    'POC_FNO_STATE_HYDRATED',
    'POC_FNO_PAPER_TRADE_HYDRATED',
    'POC_FNO_STATE_PERSIST_FAILED',
    'POC_FNO_PAPER_TRADE_PERSISTED'
  ]) {
    assert.ok(hook.includes(event), `hook should log ${event}`);
  }
  assert.ok(page.includes('POC_FNO_PAPER_ENTRY_REVIEW_OPENED'));
  assert.ok(page.includes('POC_FNO_PAPER_ENTRY_REVIEW_CANCELLED'));
  assert.ok(page.includes('POC_FNO_CANDIDATE_ROW_STATUS_RENDERED'));
  assert.ok(hook.includes("'poc-fno-scanner-state-v1'"));
  assert.ok(hook.includes('paperTrades'));
});

test('POC F&O diagnostics do not block paper flow when the application logger fails', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (() => { throw new Error('synchronous log transport failure'); }) as typeof fetch;
    assert.doesNotThrow(() => logPocFnoPaperDiagnostic('POC_FNO_PAPER_ENTRY_CREATED', {
      scanId: 'scan-123', marketDate: '2026-12-23', symbol: 'TCS'
    }, { paperTradeStatus: 'OPEN' }));

    globalThis.fetch = (() => Promise.reject(new Error('asynchronous log transport failure'))) as typeof fetch;
    assert.doesNotThrow(() => logPocFnoPaperDiagnostic('POC_FNO_PAPER_ENTRY_CREATED', {
      scanId: 'scan-123', marketDate: '2026-12-23', symbol: 'TCS'
    }, { paperTradeStatus: 'OPEN' }));
    await new Promise(resolve => setImmediate(resolve));
  } finally {
    globalThis.fetch = originalFetch;
  }
});