import {
  DEFAULT_FNO_SCAN_END_TIME,
  DEFAULT_FNO_SCAN_START_TIME,
  FNO_SCAN_WINDOW_PRESETS,
  isValidFnoScanWindow,
  isValidFnoScanWindowMode,
  type FnoScanWindowMode
} from './fnoOpeningBreakStrategy.ts';
import { FNO_PE_DEFAULT_STOP_LOSS_PCT, isValidFnoStopLossPct } from './livePeExit.ts';

export const FNO_MONITORING_STORAGE_KEY = 'mstock_fno_opening_break_monitoring';
export const FNO_MONITORING_DATE_STORAGE_KEY = 'mstock_fno_opening_break_monitoring_date';
export const FNO_PAPER_TRADES_STORAGE_KEY = 'mstock_fno_opening_break_paper_trades';
export const FNO_SCAN_STORAGE_KEY = 'mstock_fno_opening_gap_scan';
export const FNO_SCAN_START_TIME_STORAGE_KEY = 'mstock_fno_scan_start_time';
export const FNO_SCAN_END_TIME_STORAGE_KEY = 'mstock_fno_scan_end_time';
export const FNO_SCAN_WINDOW_MODE_STORAGE_KEY = 'mstock_fno_scan_window_mode';
export const FNO_STOP_LOSS_PCT_STORAGE_KEY = 'mstock_fno_stop_loss_pct';
export const FNO_AUTO_PAPER_STORAGE_KEY = 'mstock_fno_auto_paper';

export function readFnoPaperTrades<T>(storage: Pick<Storage, 'getItem'> = localStorage): T[] {
  try {
    const saved = storage.getItem(FNO_PAPER_TRADES_STORAGE_KEY);
    const trades: unknown = saved ? JSON.parse(saved) : [];
    return Array.isArray(trades) ? trades as T[] : [];
  } catch {
    return [];
  }
}

export function readFnoScan<T extends { marketDate?: string; ranked?: unknown[]; scanStartTime?: string; scanEndTime?: string }>(
  marketDate: string,
  storage: Pick<Storage, 'getItem'> = localStorage,
  scanStartTime?: string,
  scanEndTime?: string
): T | null {
  try {
    const saved = storage.getItem(FNO_SCAN_STORAGE_KEY);
    const scan: unknown = saved ? JSON.parse(saved) : null;
    if (!scan || typeof scan !== 'object') return null;
    const candidate = scan as T;
    const savedStart = String(candidate.scanStartTime || '');
    const savedEnd = String(candidate.scanEndTime || '');
    return candidate.marketDate === marketDate && Array.isArray(candidate.ranked) &&
      isValidFnoScanWindow(savedStart, savedEnd) &&
      (!scanStartTime || savedStart === scanStartTime) &&
      (!scanEndTime || savedEnd === scanEndTime)
      ? candidate
      : null;
  } catch {
    return null;
  }
}

export function readFnoMonitoring(storage: Pick<Storage, 'getItem'>, marketDate: string): boolean {
  return storage.getItem(FNO_MONITORING_STORAGE_KEY) === 'true' &&
    storage.getItem(FNO_MONITORING_DATE_STORAGE_KEY) === marketDate;
}

export function readFnoAutoPaper(storage: Pick<Storage, 'getItem'> = localStorage): boolean {
  return storage.getItem(FNO_AUTO_PAPER_STORAGE_KEY) !== 'false';
}

export function readFnoScanStartTime(storage: Pick<Storage, 'getItem'> = localStorage, fallback = DEFAULT_FNO_SCAN_START_TIME): string {
  const value = storage.getItem(FNO_SCAN_START_TIME_STORAGE_KEY) || '';
  return isValidFnoScanWindow(value, '15:30') ? value : fallback;
}

export function readFnoScanEndTime(storage: Pick<Storage, 'getItem'> = localStorage, fallback = DEFAULT_FNO_SCAN_END_TIME): string {
  const value = storage.getItem(FNO_SCAN_END_TIME_STORAGE_KEY) || '';
  return isValidFnoScanWindow('09:15', value) ? value : fallback;
}

export function readFnoScanWindowMode(
  storage: Pick<Storage, 'getItem'> = localStorage,
  scanStartTime = readFnoScanStartTime(storage),
  scanEndTime = readFnoScanEndTime(storage)
): FnoScanWindowMode {
  const savedMode = storage.getItem(FNO_SCAN_WINDOW_MODE_STORAGE_KEY);
  if (isValidFnoScanWindowMode(savedMode, scanStartTime, scanEndTime)) return savedMode;
  const matchingPreset = FNO_SCAN_WINDOW_PRESETS.find(preset =>
    preset.start === scanStartTime && preset.end === scanEndTime
  );
  return matchingPreset?.mode || 'CUSTOM';
}

export function readFnoStopLossPct(storage: Pick<Storage, 'getItem'> = localStorage): number {
  const value = Number(storage.getItem(FNO_STOP_LOSS_PCT_STORAGE_KEY));
  return isValidFnoStopLossPct(value) ? value : FNO_PE_DEFAULT_STOP_LOSS_PCT;
}