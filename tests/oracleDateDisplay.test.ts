import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatOracleDateDisplay,
  formatOracleDateTimeDisplay,
  formatOracleMonthDisplay
} from '../src/utils/oracleDateDisplay';

describe('Oracle date display formatting', () => {
  it('formats ISO and Oracle-style date values as DD-MON-YY', () => {
    assert.equal(formatOracleDateDisplay('2026-12-01'), '01-DEC-26');
    assert.equal(formatOracleDateDisplay('2026-12-01T00:00:00.000Z'), '01-DEC-26');
    assert.equal(formatOracleDateDisplay('01/01/2026, 12:00:00 AM'), '01-JAN-26');
    assert.equal(formatOracleDateDisplay(new Date('2026-12-01T00:00:00.000Z')), '01-DEC-26');
    assert.equal(formatOracleDateDisplay('29Dec2026'), '29-DEC-26');
  });

  it('preserves timestamp time and formats month coverage labels', () => {
    assert.equal(formatOracleDateTimeDisplay('2026-12-01 09:15:00'), '01-DEC-26 09:15:00');
    assert.equal(formatOracleMonthDisplay('2026-12'), 'DEC-26');
  });

  it('leaves unrecognized text intact and renders missing dates as a dash', () => {
    assert.equal(formatOracleDateDisplay('not-a-date'), 'not-a-date');
    assert.equal(formatOracleDateDisplay(null), '—');
  });
});