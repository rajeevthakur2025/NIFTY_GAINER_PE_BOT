import assert from 'node:assert/strict';
import test from 'node:test';
import { getFnoScanProgressView, type FnoScanProgress } from '../src/utils/fnoScanProgress.ts';

const progress: FnoScanProgress = {
  phase: 'FETCHING_MARKET_MOVERS',
  completed: 0,
  total: 0,
  currentSymbols: [],
  startedAt: 10_000,
  updatedAt: 14_000
};

test('F&O scan preparation is indeterminate until server batch counts are available', () => {
  const view = getFnoScanProgressView({
    ...progress,
    phase: 'PREPARING',
    completed: 0,
    total: 0,
    currentSymbols: []
  }, 12_000);

  assert.equal(view.title, 'Preparing eligible F&O universe');
  assert.equal(view.percentage, null);
  assert.equal(view.elapsedSeconds, 2);
});

test('F&O scan reports when it is requesting the provider losers list', () => {
  const view = getFnoScanProgressView(progress, 13_000);
  assert.equal(view.title, 'Loading NSE all-stocks losers');
  assert.match(view.detail, /matching it to active NSE F&O contracts/);
  assert.equal(view.percentage, null);
});

test('F&O scan progress reports provider ranking and fixed-snapshot completion', () => {
  const ranking = getFnoScanProgressView({ ...progress, phase: 'RANKING', completed: 4, total: 4 }, 14_000);
  assert.equal(ranking.title, 'Ranking returned F&O losers');
  assert.match(ranking.detail, /MStock’s provider percentage change/);
  assert.equal(ranking.percentage, 100);

  const complete = getFnoScanProgressView({ ...progress, phase: 'COMPLETE', completed: 1, total: 1 }, 15_000);
  assert.match(complete.detail, /fixed for this session/);
});

test('F&O scan progress clamps invalid counts and reports a server failure clearly', () => {
  const view = getFnoScanProgressView({
    ...progress,
    phase: 'FAILED',
    completed: 120,
    error: 'Daily history unavailable.'
  }, 10_000);

  assert.equal(view.title, 'Scan could not be completed');
  assert.equal(view.detail, 'Daily history unavailable.');
  assert.equal(view.percentage, null);
  assert.equal(view.elapsedSeconds, 0);
});