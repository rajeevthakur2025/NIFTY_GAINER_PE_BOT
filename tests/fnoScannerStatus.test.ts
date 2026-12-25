import assert from 'node:assert/strict';
import test from 'node:test';
import { getFnoScannerWorkflowSteps, type FnoScannerWorkflowInput } from '../src/utils/fnoScannerStatus';

function makeInput(overrides: Partial<FnoScannerWorkflowInput> = {}): FnoScannerWorkflowInput {
  return {
    connected: true,
    currentTime: '09:15',
    scanStartTime: '09:15',
    scanEndTime: '15:30',
    liveEntryEndTime: '15:30',
    scanLoading: false,
    scanError: false,
    feedError: false,
    hasScan: false,
    rankingReady: false,
    scanMatchesWindow: false,
    hasCandidate: false,
    monitoring: false,
    candlesLoading: false,
    hasOpeningPrice: false,
    breakConfirmed: false,
    hasPeContract: false,
    hasOpenPosition: false,
    ...overrides
  };
}

test('F&O scanner reports disconnected and missed-snapshot blockers without substituting a later rank', () => {
  const disconnected = getFnoScannerWorkflowSteps(makeInput({ connected: false }));
  assert.equal(disconnected[0].state, 'BLOCKED');
  assert.match(disconnected[0].detail, /Connect an authenticated MStock/);

  const missed = getFnoScannerWorkflowSteps(makeInput({ currentTime: '09:17' }));
  assert.equal(missed[0].state, 'BLOCKED');
  assert.match(missed[0].detail, /missed/);
});

test('F&O scanner guides the user through scan loading, invalid provider data, and a fixed loser', () => {
  const loading = getFnoScannerWorkflowSteps(makeInput({ scanLoading: true, monitoring: true }));
  assert.equal(loading[0].state, 'ACTIVE');

  const incomplete = getFnoScannerWorkflowSteps(makeInput({ hasScan: true, rankingReady: false }));
  assert.equal(incomplete[0].state, 'BLOCKED');
  assert.equal(incomplete[1].state, 'BLOCKED');

  const fixedLoser = getFnoScannerWorkflowSteps(makeInput({
    hasScan: true,
    rankingReady: true,
    scanMatchesWindow: true,
    hasCandidate: true,
    monitoring: true,
    hasOpeningPrice: true
  }));
  assert.equal(fixedLoser[0].state, 'DONE');
  assert.equal(fixedLoser[1].state, 'DONE');
  assert.equal(fixedLoser[2].state, 'ACTIVE');
  assert.match(fixedLoser[2].detail, /intrabar low alone does not trigger/);
});

test('F&O scanner distinguishes confirmed PE validation and an open position', () => {
  const waitingForPe = getFnoScannerWorkflowSteps(makeInput({
    hasScan: true,
    rankingReady: true,
    scanMatchesWindow: true,
    hasCandidate: true,
    monitoring: true,
    breakConfirmed: true
  }));
  assert.equal(waitingForPe[2].state, 'DONE');
  assert.equal(waitingForPe[3].state, 'WAITING');
  assert.match(waitingForPe[3].detail, /fresh nearest-expiry ATM PE/);

  const positionOpen = getFnoScannerWorkflowSteps(makeInput({
    hasScan: true,
    rankingReady: true,
    scanMatchesWindow: true,
    hasCandidate: true,
    monitoring: true,
    breakConfirmed: true,
    hasPeContract: true,
    hasOpenPosition: true
  }));
  assert.equal(positionOpen[3].state, 'ACTIVE');
  assert.match(positionOpen[3].detail, /\+15% PE target.*−20% stop-loss.*15:30 IST hard exit/);

  const paperPositionOpen = getFnoScannerWorkflowSteps(makeInput({
    hasOpenPosition: true,
    hasOpenPaperPosition: true,
    scanEndTime: '16:00',
    liveEntryEndTime: '15:30'
  }));
  assert.match(paperPositionOpen[3].detail, /paper end 16:00 IST/);

  const livePositionOpen = getFnoScannerWorkflowSteps(makeInput({
    hasOpenPosition: true,
    hasOpenLivePosition: true,
    scanEndTime: '16:00',
    liveEntryEndTime: '15:30'
  }));
  assert.match(livePositionOpen[3].detail, /live hard exit 15:30 IST/);

  const liveEntryClosed = getFnoScannerWorkflowSteps(makeInput({
    currentTime: '15:31',
    scanEndTime: '16:00',
    liveEntryEndTime: '15:30',
    hasScan: true,
    rankingReady: true,
    scanMatchesWindow: true,
    hasCandidate: true,
    monitoring: true,
    hasOpeningPrice: true
  }));
  assert.equal(liveEntryClosed[2].state, 'BLOCKED');
  assert.match(liveEntryClosed[2].detail, /after 15:30 IST/);
});