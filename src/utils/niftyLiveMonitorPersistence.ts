export const NIFTY_PAPER_TRADES_STORAGE_KEY = 'mstock_live_paper_trades';
export const NIFTY_ENTRY_START_STORAGE_KEY = 'mstock_live_entry_start';
export const NIFTY_ENTRY_END_STORAGE_KEY = 'mstock_live_entry_end';

export function readNiftyPaperTrades<T>(storage: Pick<Storage, 'getItem'> = localStorage): T[] {
  const saved = storage.getItem(NIFTY_PAPER_TRADES_STORAGE_KEY);
  if (!saved) return [];
  try {
    const parsed: unknown = JSON.parse(saved);
    return Array.isArray(parsed) ? parsed as T[] : [];
  } catch {
    return [];
  }
}

export function writeNiftyPaperTrades<T>(trades: T[], storage: Pick<Storage, 'setItem'> = localStorage): void {
  storage.setItem(NIFTY_PAPER_TRADES_STORAGE_KEY, JSON.stringify(trades));
}

export function readNiftyEntryStart(storage: Pick<Storage, 'getItem'> = localStorage, fallback: string): string {
  return storage.getItem(NIFTY_ENTRY_START_STORAGE_KEY) || fallback;
}

export function readNiftyEntryEnd(storage: Pick<Storage, 'getItem'> = localStorage, fallback: string): string {
  return storage.getItem(NIFTY_ENTRY_END_STORAGE_KEY) || fallback;
}

export function writeNiftyEntryStart(value: string, storage: Pick<Storage, 'setItem'> = localStorage): void {
  storage.setItem(NIFTY_ENTRY_START_STORAGE_KEY, value);
}

export function writeNiftyEntryEnd(value: string, storage: Pick<Storage, 'setItem'> = localStorage): void {
  storage.setItem(NIFTY_ENTRY_END_STORAGE_KEY, value);
}