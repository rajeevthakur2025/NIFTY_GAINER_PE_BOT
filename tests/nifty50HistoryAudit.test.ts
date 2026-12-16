import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildNifty50HistoryAuditRow, isValidNiftyHistoryAuditDate } from '../src/utils/nifty50HistoryAudit.ts';

describe('Nifty 50 historical opening-gain audit', () => {
  const date = '2026-12-15';
  const dailyRows = [
    ['2026-12-14 15:30', 98, 102, 97, 100, 1000],
    ['2026-12-15 15:30', 101, 106, 99, 105, 1500]
  ];
  const openingRows = [['2026-12-15 09:15', 101, 102, 100, 101.5, 400]];

  it('calculates the 09:15 opening gap and full-day change from the prior close', () => {
    const result = buildNifty50HistoryAuditRow('INFY', date, dailyRows, openingRows, {
      now: Date.parse('2026-12-16T00:00:00Z')
    });
    assert.equal(result.previousCloseDate, '2026-12-14');
    assert.equal(result.previousClose, 100);
    assert.equal(result.openingTime, '09:15:00');
    assert.equal(result.openingPrice, 101);
    assert.equal(result.openingGapPct, 1);
    assert.equal(result.sessionClose, 105);
    assert.equal(result.dailyChangePct, 5);
    assert.equal(result.status, 'VERIFIED');
    assert.equal(result.openingError, null);
    assert.equal(result.fullDayError, null);
  });

  it('does not substitute a later candle when the expected 09:15 candle is missing', () => {
    const result = buildNifty50HistoryAuditRow('INFY', date, dailyRows, [
      ['2026-12-15 09:16', 101, 102, 100, 101.5, 400]
    ], { now: Date.parse('2026-12-16T00:00:00Z') });
    assert.equal(result.openingPrice, null);
    assert.equal(result.openingGapPct, null);
    assert.equal(result.dailyChangePct, 5);
    assert.equal(result.status, 'PARTIAL');
  });

  it('does not label an in-progress current session as a full-day return', () => {
    const result = buildNifty50HistoryAuditRow('INFY', date, [
      ['2026-12-14 15:30', 98, 102, 97, 100, 1000],
      ['2026-12-15 09:15', 101, 103, 99, 102, 700]
    ], openingRows, { now: Date.parse('2026-12-15T06:00:00Z') });
    assert.equal(result.openingGapPct, 1);
    assert.equal(result.sessionClose, null);
    assert.equal(result.dailyChangePct, null);
    assert.equal(result.status, 'PARTIAL');
    assert.match(result.fullDayError || '', /until the selected session has ended/);

    const afterClose = buildNifty50HistoryAuditRow('INFY', date, [
      ['2026-12-14 15:30', 98, 102, 97, 100, 1000],
      ['2026-12-15 09:15', 101, 106, 99, 105, 1500]
    ], openingRows, { now: Date.parse('2026-12-15T10:00:00Z') });
    assert.equal(afterClose.dailyChangePct, 5);
    assert.equal(afterClose.status, 'VERIFIED');
  });

  it('rejects wrong-date, future, malformed, and inconsistent candles', () => {
    const result = buildNifty50HistoryAuditRow('INFY', date, [
      ['2026-12-14 15:30', 98, 102, 97, 100, 1000],
      ['2026-12-16 15:30', 101, 106, 99, 105, 1500],
      ['2026-12-15 15:30', 101, 90, 99, 105, 1500]
    ], [
      ['2026-12-14 09:15', 100, 102, 99, 101, 400],
      ['2026-12-15 09:15', 101, 100, 102, 101.5, 400]
    ], { now: Date.parse('2026-12-16T00:00:00Z') });
    assert.equal(result.previousClose, 100);
    assert.equal(result.sessionClose, null);
    assert.equal(result.openingPrice, null);
    assert.equal(result.status, 'UNAVAILABLE');
  });

  it('validates calendar dates and disallows future dates', () => {
    assert.equal(isValidNiftyHistoryAuditDate(date, date), true);
    assert.equal(isValidNiftyHistoryAuditDate('2026-02-30', date), false);
    assert.equal(isValidNiftyHistoryAuditDate('2026-12-16', date), false);
    assert.equal(isValidNiftyHistoryAuditDate('15-12-2026', date), false);
  });
});