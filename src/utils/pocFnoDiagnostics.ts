import { logAppAction } from './appLogger';
import type { PocFnoEntryBlockReason } from './pocFnoScanner';

export type PocFnoPaperDiagnosticAction =
  | 'POC_FNO_PAPER_ENTRY_REVIEW_OPENED'
  | 'POC_FNO_PAPER_ENTRY_REVIEW_CANCELLED'
  | 'POC_FNO_PAPER_ENTRY_CONFIRMATION_STARTED'
  | 'POC_FNO_PAPER_ENTRY_BLOCKED'
  | 'POC_FNO_PAPER_ENTRY_FRESHNESS_REJECTED'
  | 'POC_FNO_PAPER_ENTRY_CREATED'
  | 'POC_FNO_PAPER_POSITION_EXITED'
  | 'POC_FNO_STATE_HYDRATED'
  | 'POC_FNO_PAPER_TRADE_HYDRATED'
  | 'POC_FNO_STATE_PERSIST_FAILED'
  | 'POC_FNO_PAPER_TRADE_PERSISTED'
  | 'POC_FNO_CANDIDATE_ROW_STATUS_RENDERED';

export type PocFnoDiagnosticReasonCode = PocFnoEntryBlockReason | 'PAPER_MODE_DISABLED'
  | 'USER_CANCELLED'
  | 'CONFIRMATION_PRECONDITION_FAILED'
  | 'SCAN_WINDOW_CLOSED'
  | 'DUPLICATE_PAPER_TRADE'
  | 'WATCH_RESULT_UNAVAILABLE'
  | 'SCAN_ID_MISMATCH'
  | 'MARKET_DATE_MISMATCH'
  | 'CANDIDATE_NOT_RETURNED'
  | 'ENTRY_CHECK_FAILED'
  | 'LOCAL_STORAGE_WRITE_FAILED';

export interface PocFnoDiagnosticContext {
  scanId?: string | null;
  marketDate?: string | null;
  symbol?: string | null;
  eventAtMs?: number;
}

export interface PocFnoDiagnosticFacts {
  reasonCode?: PocFnoDiagnosticReasonCode;
  mode?: 'MStock Provided' | 'DB OHLC + MStock LTP';
  storageStatus?: 'RESTORED' | 'EMPTY' | 'READ_FAILED' | 'INVALID_FORMAT' | 'UNAVAILABLE';
  storageErrorName?: 'QuotaExceededError' | 'SecurityError' | 'UnknownStorageError';
  paperTradeStatus?: 'OPEN' | 'CLOSED' | 'NONE';
  rowPositionType?: 'PAPER' | 'LIVE' | 'NONE';
  rowStatus?: 'PAPER_OPEN' | 'PAPER_CLOSED' | 'LIVE_POSITION' | 'NO_POSITION';
  exitReason?: 'STOP_LOSS' | 'PROFIT_TARGET' | 'TIME_LIMIT';
  rank?: number;
  quoteAgeMs?: number | null;
  entryPrice?: number;
  exitPrice?: number | null;
  quantity?: number;
  pnl?: number | null;
  priceTimestampMs?: number | null;
  paperTradeCount?: number;
  openPaperTradeCount?: number;
  closedPaperTradeCount?: number;
  signalEligible?: boolean;
  entryEligible?: boolean;
  hasPeContract?: boolean;
  hasPePrice?: boolean;
  hasPeTimestamp?: boolean;
  paperTradePresent?: boolean;
}

export function getPocFnoCandidateRowDiagnosticStatus(
  paperTradeStatus: 'OPEN' | 'CLOSED' | null,
  hasLivePosition: boolean
): { rowPositionType: 'PAPER' | 'LIVE' | 'NONE'; rowStatus: 'PAPER_OPEN' | 'PAPER_CLOSED' | 'LIVE_POSITION' | 'NO_POSITION' } {
  if (hasLivePosition) return { rowPositionType: 'LIVE', rowStatus: 'LIVE_POSITION' };
  if (paperTradeStatus === 'OPEN') return { rowPositionType: 'PAPER', rowStatus: 'PAPER_OPEN' };
  if (paperTradeStatus === 'CLOSED') return { rowPositionType: 'PAPER', rowStatus: 'PAPER_CLOSED' };
  return { rowPositionType: 'NONE', rowStatus: 'NO_POSITION' };
}

const safeStringValues = {
  reasonCode: new Set<string>([
    'CANDIDATE_MISSING', 'PE_CONTRACT_MISSING', 'PE_PRICE_MISSING', 'PE_TIMESTAMP_MISSING',
    'PE_DATE_MISMATCH', 'INVALID_FRESHNESS_CONFIG', 'PE_QUOTE_FUTURE', 'PE_QUOTE_STALE',
    'CANDIDATE_DATA_BLOCKED', 'SIGNAL_NOT_ELIGIBLE', 'USER_CANCELLED',
    'CONFIRMATION_PRECONDITION_FAILED', 'SCAN_WINDOW_CLOSED', 'DUPLICATE_PAPER_TRADE', 'PAPER_MODE_DISABLED',
    'WATCH_RESULT_UNAVAILABLE', 'SCAN_ID_MISMATCH', 'MARKET_DATE_MISMATCH',
    'CANDIDATE_NOT_RETURNED', 'ENTRY_CHECK_FAILED', 'LOCAL_STORAGE_WRITE_FAILED'
  ]),
  mode: new Set<string>(['MStock Provided', 'DB OHLC + MStock LTP']),
  storageStatus: new Set<string>(['RESTORED', 'EMPTY', 'READ_FAILED', 'INVALID_FORMAT', 'UNAVAILABLE']),
  storageErrorName: new Set<string>(['QuotaExceededError', 'SecurityError', 'UnknownStorageError']),
  paperTradeStatus: new Set<string>(['OPEN', 'CLOSED', 'NONE']),
  rowPositionType: new Set<string>(['PAPER', 'LIVE', 'NONE']),
  rowStatus: new Set<string>(['PAPER_OPEN', 'PAPER_CLOSED', 'LIVE_POSITION', 'NO_POSITION']),
  exitReason: new Set<string>(['STOP_LOSS', 'PROFIT_TARGET', 'TIME_LIMIT'])
} as const;

const numericFactKeys = [
  'rank', 'quoteAgeMs', 'entryPrice', 'exitPrice', 'quantity', 'pnl', 'priceTimestampMs',
  'paperTradeCount', 'openPaperTradeCount', 'closedPaperTradeCount'
] as const;

const nullableNumericFactKeys = new Set<string>(['quoteAgeMs', 'exitPrice', 'pnl', 'priceTimestampMs']);
const booleanFactKeys = [
  'signalEligible', 'entryEligible', 'hasPeContract', 'hasPePrice', 'hasPeTimestamp', 'paperTradePresent'
] as const;

export function buildPocFnoDiagnosticDetails(
  context: PocFnoDiagnosticContext,
  facts: PocFnoDiagnosticFacts = {}
): Record<string, string | number | boolean | null> {
  const safeScanId = typeof context.scanId === 'string' && /^[A-Za-z0-9-]{1,80}$/.test(context.scanId)
    ? context.scanId
    : null;
  const safeMarketDate = typeof context.marketDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(context.marketDate)
    ? context.marketDate
    : null;
  const safeSymbol = typeof context.symbol === 'string' && /^[A-Za-z0-9&._-]{1,32}$/.test(context.symbol)
    ? context.symbol.toUpperCase()
    : null;
  const eventAtMs = Number.isFinite(context.eventAtMs) ? context.eventAtMs! : Date.now();
  const details: Record<string, string | number | boolean | null> = {
    scanId: safeScanId,
    marketDate: safeMarketDate,
    symbol: safeSymbol,
    eventTimestamp: new Date(eventAtMs).toISOString()
  };

  for (const key of Object.keys(safeStringValues) as Array<keyof typeof safeStringValues>) {
    const value = facts[key];
    if (typeof value === 'string' && safeStringValues[key].has(value)) details[key] = value;
  }
  for (const key of numericFactKeys) {
    const value = facts[key];
    if (typeof value === 'number' && Number.isFinite(value)) details[key] = value;
    else if (value === null && nullableNumericFactKeys.has(key)) details[key] = null;
  }
  for (const key of booleanFactKeys) {
    const value = facts[key];
    if (typeof value === 'boolean') details[key] = value;
  }
  return details;
}

export function logPocFnoPaperDiagnostic(
  action: PocFnoPaperDiagnosticAction,
  context: PocFnoDiagnosticContext,
  facts: PocFnoDiagnosticFacts = {},
  level: 'INFO' | 'WARN' | 'ERROR' = 'INFO'
): void {
  logAppAction('PAPER_TRADE', action, buildPocFnoDiagnosticDetails(context, facts), level);
}