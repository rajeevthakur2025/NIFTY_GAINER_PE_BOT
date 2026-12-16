import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_OPENING_DROP_THRESHOLD_PCT,
  getOpeningDropPct,
  isQualifyingOpeningDrop,
  isValidOpeningDropThresholdPct
} from '../src/utils/livePaperEntry.ts';

describe('Live Monitor opening-drop PE entry rule', () => {
  it('rejects the example dip from ₹1,183.00 to ₹1,182.10', () => {
    const dropPct = getOpeningDropPct(1183, 1182.1);

    assert.ok(Math.abs(dropPct - 0.0760777683855) < 0.000001);
    assert.equal(isQualifyingOpeningDrop(1183, 1182.1), false);
  });

  it('accepts a drop exactly at the 0.2% threshold', () => {
    assert.equal(isQualifyingOpeningDrop(100, 99.8), true);
  });

  it('uses a supplied threshold and validates its allowed range', () => {
    assert.equal(DEFAULT_OPENING_DROP_THRESHOLD_PCT, 0.2);
    assert.equal(isQualifyingOpeningDrop(100, 99.5, 0.5), true);
    assert.equal(isQualifyingOpeningDrop(100, 99.8, 0.5), false);
    assert.equal(isValidOpeningDropThresholdPct(0.01), true);
    assert.equal(isValidOpeningDropThresholdPct(5), true);
    assert.equal(isValidOpeningDropThresholdPct(0), false);
    assert.equal(isValidOpeningDropThresholdPct(5.01), false);
    assert.equal(isValidOpeningDropThresholdPct(Number.NaN), false);
  });

  it('rejects a drop below the 0.2% threshold', () => {
    assert.equal(isQualifyingOpeningDrop(100, 99.81), false);
  });

  it('rejects candles without a drop and invalid opening prices', () => {
    assert.equal(isQualifyingOpeningDrop(100, 100), false);
    assert.equal(isQualifyingOpeningDrop(100, 101), false);
    assert.equal(isQualifyingOpeningDrop(0, -1), false);
  });
});