export interface AppNavigationDiagnostics {
  navigationType: string;
  redirectCount: number | null;
  previousPageUnloadObserved: boolean;
  previousPageUnloadDurationMs: number | null;
}

export const APP_LAST_ACTIVE_TAB_STORAGE_KEY = 'mstock_last_active_tab';

export type AppTabRestoreStatus = 'RESTORED' | 'NO_SAVED_TAB' | 'INVALID_SAVED_TAB' | 'STORAGE_UNAVAILABLE';

export interface AppTabRestore<T extends string> {
  tab: T;
  savedTab: string | null;
  status: AppTabRestoreStatus;
}

export function readStoredAppTab<T extends string>(
  availableTabs: readonly T[],
  fallback: T,
  storage?: Pick<Storage, 'getItem'>
): AppTabRestore<T> {
  try {
    const targetStorage = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    if (!targetStorage) return { tab: fallback, savedTab: null, status: 'STORAGE_UNAVAILABLE' };
    const savedTab = targetStorage.getItem(APP_LAST_ACTIVE_TAB_STORAGE_KEY);
    if (savedTab === null) return { tab: fallback, savedTab: null, status: 'NO_SAVED_TAB' };
    if (availableTabs.includes(savedTab as T)) return { tab: savedTab as T, savedTab, status: 'RESTORED' };
    return { tab: fallback, savedTab, status: 'INVALID_SAVED_TAB' };
  } catch {
    return { tab: fallback, savedTab: null, status: 'STORAGE_UNAVAILABLE' };
  }
}

export function writeStoredAppTab(tab: string, storage?: Pick<Storage, 'setItem'>): boolean {
  try {
    const targetStorage = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    if (!targetStorage) return false;
    targetStorage.setItem(APP_LAST_ACTIVE_TAB_STORAGE_KEY, tab);
    return true;
  } catch {
    return false;
  }
}

export function getAppNavigationDiagnostics(
  entry?: Pick<PerformanceNavigationTiming, 'type' | 'redirectCount' | 'unloadEventStart' | 'unloadEventEnd'> | null
): AppNavigationDiagnostics {
  const unloadObserved = Boolean(entry && entry.unloadEventStart > 0);

  return {
    navigationType: entry?.type || 'unknown',
    redirectCount: entry?.redirectCount ?? null,
    previousPageUnloadObserved: unloadObserved,
    previousPageUnloadDurationMs: unloadObserved && entry
      ? Math.max(0, entry.unloadEventEnd - entry.unloadEventStart)
      : null
  };
}