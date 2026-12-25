import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FNO_PE_DEFAULT_STOP_LOSS_PCT,
  FNO_PE_PROFIT_TARGET_PCT,
  getLivePeExitReason,
  LIVE_PE_PROFIT_TARGET_PCT
} from '../src/utils/livePeExit.ts';

describe('Live PE automatic exit rule', () => {
  it('exits when the option premium reaches the 10% profit target', () => {
    assert.equal(LIVE_PE_PROFIT_TARGET_PCT, 10);
    assert.equal(getLivePeExitReason(100, 110, 2000, 1000), 'PROFIT_TARGET');
    assert.equal(getLivePeExitReason(100, 109.99, 2000, 1000), null);
  });

  it('exits at the configured time limit when the profit target was not reached', () => {
    assert.equal(getLivePeExitReason(100, 95, 1000, 1000), 'TIME_LIMIT');
    assert.equal(getLivePeExitReason(100, 0, 1000, 1000), 'TIME_LIMIT');
  });

  it('rejects invalid prices and targets instead of creating an exit signal', () => {
    assert.equal(getLivePeExitReason(0, 110, 1000, 1000), null);
    assert.equal(getLivePeExitReason(100, 0, 2000, 1000), null);
    assert.equal(getLivePeExitReason(100, 110, 1000, 1000, 0), null);
  });

  it('uses the F&O 15% target and configurable premium stop-loss without changing NIFTY defaults', () => {
    assert.equal(FNO_PE_PROFIT_TARGET_PCT, 15);
    assert.equal(FNO_PE_DEFAULT_STOP_LOSS_PCT, 20);
    assert.equal(LIVE_PE_PROFIT_TARGET_PCT, 10);
    assert.equal(getLivePeExitReason(100, 115, 2000, 1000, FNO_PE_PROFIT_TARGET_PCT, 20), 'PROFIT_TARGET');
    assert.equal(getLivePeExitReason(100, 80, 2000, 1000, FNO_PE_PROFIT_TARGET_PCT, 20), 'STOP_LOSS');
    assert.equal(getLivePeExitReason(100, 80.01, 2000, 1000, FNO_PE_PROFIT_TARGET_PCT, 20), null);
  });

  it('prioritizes the hard exit over target or stop-loss checks', () => {
    assert.equal(getLivePeExitReason(100, 80, 1000, 1000, FNO_PE_PROFIT_TARGET_PCT, 20), 'TIME_LIMIT');
  });
});