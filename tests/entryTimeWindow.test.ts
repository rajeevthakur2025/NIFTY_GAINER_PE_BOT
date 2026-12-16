import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  findFirstQualifyingPeEntry,
  getEntryExitDeadlineMs,
  getIstWindowEndMs,
  isValidEntryTimeWindow,
  isWithinEntryTimeWindow
} from '../src/utils/entryTimeWindow.ts';

describe('PE entry time window', () => {
  it('uses an inclusive start and an exclusive end', () => {
    assert.equal(isWithinEntryTimeWindow('09:15', '09:15', '09:30'), true);
    assert.equal(isWithinEntryTimeWindow('09:29', '09:15', '09:30'), true);
    assert.equal(isWithinEntryTimeWindow('09:30', '09:15', '09:30'), false);
  });

  it('rejects invalid, reversed, or out-of-session windows', () => {
    assert.equal(isValidEntryTimeWindow('09:15', '15:30'), true);
    assert.equal(isValidEntryTimeWindow('09:30', '09:30'), false);
    assert.equal(isValidEntryTimeWindow('09:31', '09:30'), false);
    assert.equal(isValidEntryTimeWindow('09:14', '09:30'), false);
    assert.equal(isValidEntryTimeWindow('09:15', '15:31'), false);
    assert.equal(isValidEntryTimeWindow('bad', '09:30'), false);
    assert.equal(isValidEntryTimeWindow('prefix09:15', '09:30'), false);
  });

  it('requires the first spot candle drop and chooses the first priced PE candle in the window', () => {
    const result = findFirstQualifyingPeEntry(
      [{ time: '2026-12-15T09:15:00+05:30', open: 100, low: 99.5, close: 99.7 }],
      [
        { time: '2026-12-15T09:15:00+05:30', open: 20, low: 19, close: 20 },
        { time: '2026-12-15T09:17:00+05:30', open: 21, low: 20, close: 21 },
        { time: '2026-12-15T09:16:00+05:30', open: 20, low: 19, close: 20.5 },
        { time: '2026-12-15T09:30:00+05:30', open: 22, low: 21, close: 22 }
      ],
      '09:15',
      '09:30'
    );

    assert.equal(result?.entryTime, '09:16');
    assert.equal(result?.candle.close, 20.5);
    assert.equal(result?.openingDropPct, 0.5);
  });

  it('uses the supplied opening-drop threshold when selecting a PE entry', () => {
    const spotCandles = [{ time: '09:15:00', open: 100, low: 99.5, close: 99.7 }];
    const peCandles = [{ time: '09:16:00', open: 20, low: 19, close: 20 }];

    assert.equal(findFirstQualifyingPeEntry(spotCandles, peCandles, '09:15', '09:30', 0.6), null);
    assert.ok(findFirstQualifyingPeEntry(spotCandles, peCandles, '09:15', '09:30', 0.4));
  });

  it('rejects a missing opening candle, a non-qualifying drop, or no priced candle in range', () => {
    const peCandles = [{ time: '09:16:00', open: 20, low: 19, close: 20 }];
    assert.equal(findFirstQualifyingPeEntry([], peCandles, '09:15', '09:30'), null);
    assert.equal(
      findFirstQualifyingPeEntry([{ time: '09:15:00', open: 100, low: 99.81, close: 99.9 }], peCandles, '09:15', '09:30'),
      null
    );
    assert.equal(
      findFirstQualifyingPeEntry([{ time: '09:15:00', open: 100, low: 99.5, close: 99.8 }], peCandles, '09:30', '09:31'),
      null
    );
  });

  it('combines the entry-relative wait with the end-time hard exit', () => {
    const entry = Date.parse('2026-12-15T09:25:00+05:30');
    const end = getIstWindowEndMs('2026-12-15', '09:30');
    assert.equal(getEntryExitDeadlineMs(entry, 15, end), end);
    assert.equal(getEntryExitDeadlineMs(entry, 3, end), entry + 3 * 60 * 1000);
  });
});