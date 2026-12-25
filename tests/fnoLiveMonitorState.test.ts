import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  canStartFnoMonitoring,
  getFnoEntryExecutionModes,
  getFnoLiveEntrySettingsError,
  hasFnoUnresolvedPositions
} from '../src/utils/fnoLiveMonitorState.ts';

describe('F&O Live Monitor state transitions', () => {
  it('allows monitoring to be scheduled with a valid scan window and stops starts after scan end', () => {
    const valid = { sessionConnected: true, scanStartTime: '10:00', scanEndTime: '14:45', currentTime: '09:50' };
    assert.equal(canStartFnoMonitoring(valid), true);
    assert.equal(canStartFnoMonitoring({ ...valid, sessionConnected: false }), false);
    assert.equal(canStartFnoMonitoring({ ...valid, scanStartTime: '09:15', scanEndTime: '09:30', currentTime: '09:14' }), true);
    assert.equal(canStartFnoMonitoring({ ...valid, scanStartTime: '09:15', scanEndTime: '09:30', currentTime: '09:15' }), true);
    assert.equal(canStartFnoMonitoring({ ...valid, scanEndTime: '09:59' }), false);
    assert.equal(canStartFnoMonitoring({ ...valid, currentTime: '14:45' }), false);
  });

  it('reports unresolved paper and live positions while ignoring completed/rejected live trades', () => {
    assert.equal(hasFnoUnresolvedPositions([], []), false);
    assert.equal(hasFnoUnresolvedPositions([{ status: 'OPEN_PAPER' }], []), true);
    assert.equal(hasFnoUnresolvedPositions([], [{ status: 'OPEN' }]), true);
    assert.equal(hasFnoUnresolvedPositions([], [{ status: 'CLOSED' }, { status: 'ENTRY_REJECTED' }, { status: 'ENTRY_CANCELLED' }]), false);
  });

  it('requires confirmation for custom entries and validates server entry settings', () => {
    assert.deepEqual(getFnoEntryExecutionModes({
      windowMode: 'CUSTOM', signalValid: true, autoPaperTrade: true, autoLiveTrade: true, liveGateEnabled: true
    }), { confirmationRequired: true, paper: false, live: false });
    assert.deepEqual(getFnoEntryExecutionModes({
      windowMode: 'PRESET_15', signalValid: true, autoPaperTrade: true, autoLiveTrade: true, liveGateEnabled: true
    }), { confirmationRequired: false, paper: true, live: true });
    const customSettings = { windowMode: 'CUSTOM', scanStartTime: '10:00', scanEndTime: '10:30', stopLossPct: 20 };
    assert.equal(getFnoLiveEntrySettingsError({ ...customSettings, userConfirmed: false }), 'CONFIRMATION_REQUIRED');
    assert.equal(getFnoLiveEntrySettingsError({ ...customSettings, userConfirmed: true }), null);
    assert.equal(getFnoLiveEntrySettingsError({
      ...customSettings, scanEndTime: '16:00', liveEntryEndTime: '15:30', userConfirmed: true
    }), null);
    assert.equal(getFnoLiveEntrySettingsError({
      ...customSettings, scanEndTime: '16:00', liveEntryEndTime: '16:00', userConfirmed: true
    }), 'INVALID_WINDOW');
    assert.equal(getFnoLiveEntrySettingsError({ ...customSettings, stopLossPct: 100, userConfirmed: true }), 'INVALID_STOP_LOSS');
    assert.equal(getFnoLiveEntrySettingsError({ ...customSettings, windowMode: 'PRESET_15', userConfirmed: false }), 'INVALID_WINDOW');
  });
});