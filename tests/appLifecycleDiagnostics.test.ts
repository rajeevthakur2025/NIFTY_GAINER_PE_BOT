import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  APP_LAST_ACTIVE_TAB_STORAGE_KEY,
  getAppNavigationDiagnostics,
  readStoredAppTab,
  writeStoredAppTab
} from '../src/utils/appLifecycleDiagnostics.ts';

describe('app lifecycle diagnostics', () => {
  it('summarizes reload navigation and the previous page unload', () => {
    assert.deepEqual(getAppNavigationDiagnostics({
      type: 'reload',
      redirectCount: 0,
      unloadEventStart: 12,
      unloadEventEnd: 18
    }), {
      navigationType: 'reload',
      redirectCount: 0,
      previousPageUnloadObserved: true,
      previousPageUnloadDurationMs: 6
    });
  });

  it('handles a first visit where the browser has no prior unload timing', () => {
    assert.deepEqual(getAppNavigationDiagnostics(), {
      navigationType: 'unknown',
      redirectCount: null,
      previousPageUnloadObserved: false,
      previousPageUnloadDurationMs: null
    });
  });

  it('restores a saved valid tab and falls back safely for missing or invalid values', () => {
    const tabs = ['runner', 'pocFno', 'downloader'] as const;
    const storage = (savedTab: string | null) => ({
      getItem: (key: string) => key === APP_LAST_ACTIVE_TAB_STORAGE_KEY ? savedTab : null
    });

    assert.deepEqual(readStoredAppTab(tabs, 'runner', storage('pocFno')), {
      tab: 'pocFno', savedTab: 'pocFno', status: 'RESTORED'
    });
    assert.deepEqual(readStoredAppTab(tabs, 'runner', storage(null)), {
      tab: 'runner', savedTab: null, status: 'NO_SAVED_TAB'
    });
    assert.deepEqual(readStoredAppTab(tabs, 'runner', storage('removed-tab')), {
      tab: 'runner', savedTab: 'removed-tab', status: 'INVALID_SAVED_TAB'
    });
  });

  it('falls back to the default tab when tab storage is inaccessible', () => {
    const storage = { getItem: () => { throw new Error('storage denied'); } };
    assert.deepEqual(readStoredAppTab(['runner', 'pocFno'] as const, 'runner', storage), {
      tab: 'runner', savedTab: null, status: 'STORAGE_UNAVAILABLE'
    });
    assert.equal(writeStoredAppTab('pocFno', { setItem: () => { throw new Error('storage denied'); } }), false);
  });
});