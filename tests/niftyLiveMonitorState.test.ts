import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getNiftyScanProgressStatus } from '../src/utils/niftyLiveMonitorState.ts';

describe('NIFTY Live Monitor scan status', () => {
  const base = {
    connected: true,
    loading: false,
    polling: false,
    hasResults: false,
    comparedCount: 0,
    expectedCount: 50,
    unavailableCount: 0
  };

  it('distinguishes disconnected, loading, and idle states', () => {
    assert.equal(getNiftyScanProgressStatus({ ...base, connected: false }), 'DISCONNECTED');
    assert.equal(getNiftyScanProgressStatus({ ...base, loading: true }), 'LOADING');
    assert.equal(getNiftyScanProgressStatus(base), 'IDLE');
  });

  it('distinguishes active polling from complete and incomplete comparisons', () => {
    assert.equal(getNiftyScanProgressStatus({ ...base, polling: true }), 'MONITORING');
    assert.equal(getNiftyScanProgressStatus({ ...base, hasResults: true, comparedCount: 50 }), 'COMPLETE');
    assert.equal(getNiftyScanProgressStatus({ ...base, hasResults: true, comparedCount: 49 }), 'INCOMPLETE');
    assert.equal(getNiftyScanProgressStatus({ ...base, hasResults: true, comparedCount: 50, unavailableCount: 1 }), 'INCOMPLETE');
  });
});