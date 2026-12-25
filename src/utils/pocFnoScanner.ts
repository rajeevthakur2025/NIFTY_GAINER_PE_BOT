export interface PocFnoRankedCandidate {
  rank: number;
  symbol: string;
  instrumentToken: string;
  changePct: number;
  [key: string]: unknown;
}

export type PocFnoExitReason = 'STOP_LOSS' | 'PROFIT_TARGET' | 'TIME_LIMIT' | null;

export const POC_FNO_MAX_CANDIDATES = 5;
export const POC_FNO_DEFAULT_START_TIME = '09:15';
export const POC_FNO_DEFAULT_END_TIME = '09:30';
export const POC_FNO_LATEST_END_TIME = '15:30';
export const POC_FNO_MAX_QUOTE_AGE_MS = 120_000;
export const POC_FNO_MAX_LOSS_RUPEES = 3_000;
export const POC_FNO_PROFIT_TARGET_RUPEES = 4_000;

export const POC_FNO_SCAN_WINDOW_PRESETS = [
  { start: '09:15', end: '09:30', label: '09:15–09:30' },
  { start: '09:15', end: '09:45', label: '09:15–09:45' }
] as const;

export function getPocFnoIstClock(date = new Date()): { date: string; time: string } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date).map(part => [part.type, part.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`
  };
}

export function getPocFnoWindowEndMs(marketDate: string, endTime: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(marketDate) || parsePocTime(endTime) === null) return null;
  const timestamp = Date.parse(`${marketDate}T${endTime}:00+05:30`);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function parsePocTime(value: string): number | null {
  const match = String(value || '').match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

export function isValidPocFnoScanWindow(startTime: string, endTime: string): boolean {
  const start = parsePocTime(startTime);
  const end = parsePocTime(endTime);
  const earliest = parsePocTime('09:15')!;
  const latestStart = parsePocTime('15:29')!;
  const latestEnd = parsePocTime(POC_FNO_LATEST_END_TIME)!;
  return start !== null && end !== null && start >= earliest && start <= latestStart && end > start && end <= latestEnd;
}

export function getPocFnoScanWindowDurationMinutes(startTime: string, endTime: string): number | null {
  const start = parsePocTime(startTime);
  const end = parsePocTime(endTime);
  return start !== null && end !== null && end > start ? end - start : null;
}

export function selectPocFnoTopLosers<T extends PocFnoRankedCandidate>(
  rankedCandidates: readonly T[],
  limit = POC_FNO_MAX_CANDIDATES
): Array<T & { rank: number }> {
  if (!Number.isInteger(limit) || limit < 1) return [];

  return rankedCandidates
    .filter(candidate =>
      Boolean(String(candidate.symbol || '').trim()) &&
      Boolean(String(candidate.instrumentToken || '').trim()) &&
      Number.isFinite(candidate.changePct) && candidate.changePct < 0
    )
    .slice()
    .sort((left, right) => left.changePct - right.changePct || left.symbol.localeCompare(right.symbol))
    .slice(0, limit)
    .map((candidate, index) => ({ ...candidate, rank: index + 1 }));
}

export function getPocFnoUnpersistedPaperTrades<T extends { id: string }>(
  paperTrades: readonly T[],
  persistedTradeIds: ReadonlySet<string>
): T[] {
  return paperTrades.filter(trade => !persistedTradeIds.has(trade.id));
}

export interface PocFnoOpeningBreakInput {
  openingPrice: number;
  ltp: number;
  marketDate: string;
  quoteMarketDate: string;
  quoteAtMs: number;
  now: number;
  maxAgeMs?: number;
}

export interface PocFnoEntryQuoteCandidate {
  canEnter: boolean;
  peContract: unknown;
  peLtp: number | null;
  peLtpTimestamp: number | null;
  error?: string | null;
}

export type PocFnoEntryBlockReason =
  | 'CANDIDATE_MISSING'
  | 'PE_CONTRACT_MISSING'
  | 'PE_PRICE_MISSING'
  | 'PE_TIMESTAMP_MISSING'
  | 'PE_DATE_MISMATCH'
  | 'INVALID_FRESHNESS_CONFIG'
  | 'PE_QUOTE_FUTURE'
  | 'PE_QUOTE_STALE'
  | 'CANDIDATE_DATA_BLOCKED'
  | 'SIGNAL_NOT_ELIGIBLE';

export type PocFnoPaperModeBlockReason = 'PAPER_MODE_DISABLED';

export const POC_FNO_PAPER_TRADING_DEFAULT_ENABLED = false;

export function getPocFnoPaperEntryModeBlockReason(paperTradingEnabled: boolean): PocFnoPaperModeBlockReason | null {
  return paperTradingEnabled ? null : 'PAPER_MODE_DISABLED';
}

export function canOfferPocFnoPaperEntry(
  paperTradingEnabled: boolean,
  entryEligible: boolean,
  alreadyHasPaperTrade: boolean
): boolean {
  return paperTradingEnabled && entryEligible && !alreadyHasPaperTrade;
}

export function getPocFnoEntryBlockReason(
  candidate: PocFnoEntryQuoteCandidate | null | undefined,
  quoteMarketDate: string,
  expectedMarketDate: string,
  now: number,
  maxAgeMs = POC_FNO_MAX_QUOTE_AGE_MS
): PocFnoEntryBlockReason | null {
  if (!candidate) return 'CANDIDATE_MISSING';
  if (!candidate.peContract) return 'PE_CONTRACT_MISSING';
  if (!Number.isFinite(candidate.peLtp) || candidate.peLtp === null || candidate.peLtp <= 0) return 'PE_PRICE_MISSING';
  if (!Number.isFinite(candidate.peLtpTimestamp) || candidate.peLtpTimestamp === null || candidate.peLtpTimestamp <= 0) return 'PE_TIMESTAMP_MISSING';
  if (!quoteMarketDate || quoteMarketDate !== expectedMarketDate) return 'PE_DATE_MISMATCH';
  if (!Number.isFinite(now) || !Number.isFinite(maxAgeMs) || maxAgeMs < 0) return 'INVALID_FRESHNESS_CONFIG';

  const quoteAgeMs = now - candidate.peLtpTimestamp;
  if (quoteAgeMs < 0) return 'PE_QUOTE_FUTURE';
  if (quoteAgeMs > maxAgeMs) return 'PE_QUOTE_STALE';
  if (candidate.error) return 'CANDIDATE_DATA_BLOCKED';
  if (!candidate.canEnter) return 'SIGNAL_NOT_ELIGIBLE';
  return null;
}

export function isPocFnoEntryReady(
  candidate: PocFnoEntryQuoteCandidate | null | undefined,
  quoteMarketDate: string,
  expectedMarketDate: string,
  now: number,
  maxAgeMs = POC_FNO_MAX_QUOTE_AGE_MS
): boolean {
  return getPocFnoEntryBlockReason(candidate, quoteMarketDate, expectedMarketDate, now, maxAgeMs) === null;
}

export interface PocFnoScanSnapshotForEntry {
  scanId: string;
  clientCodeHash: string;
  mode: string;
  marketDate: string;
  scanStartTime: string;
  scanEndTime: string;
  expiresAt: number;
  entriesStopped: boolean;
  candidates: readonly PocFnoRankedCandidate[];
}

export function isValidPocFnoSnapshotCandidate(
  snapshot: PocFnoScanSnapshotForEntry | null | undefined,
  expected: {
    scanId: string;
    clientCodeHash: string;
    marketDate: string;
    scanStartTime: string;
    scanEndTime: string;
    symbol: string;
    rank: number;
    now: number;
  }
): boolean {
  if (
    !snapshot ||
    snapshot.scanId !== expected.scanId ||
    snapshot.clientCodeHash !== expected.clientCodeHash ||
    !['MStock Provided', 'DB OHLC + MStock LTP'].includes(snapshot.mode) ||
    snapshot.marketDate !== expected.marketDate ||
    snapshot.scanStartTime !== expected.scanStartTime ||
    snapshot.scanEndTime !== expected.scanEndTime ||
    snapshot.entriesStopped ||
    !Number.isFinite(snapshot.expiresAt) || snapshot.expiresAt <= expected.now ||
    !isValidPocFnoScanWindow(snapshot.scanStartTime, snapshot.scanEndTime)
  ) {
    return false;
  }

  const candidate = snapshot.candidates.find(row => row.symbol.toUpperCase() === expected.symbol.toUpperCase());
  return Boolean(
    candidate &&
    candidate.rank === expected.rank &&
    candidate.rank >= 1 && candidate.rank <= POC_FNO_MAX_CANDIDATES &&
    candidate.changePct < 0 &&
    Boolean(candidate.instrumentToken)
  );
}

export function isPocFnoOpeningBreak(input: PocFnoOpeningBreakInput): boolean {
  const maxAgeMs = input.maxAgeMs ?? POC_FNO_MAX_QUOTE_AGE_MS;
  if (
    !Number.isFinite(input.openingPrice) || input.openingPrice <= 0 ||
    !Number.isFinite(input.ltp) || input.ltp <= 0 ||
    !input.marketDate || input.quoteMarketDate !== input.marketDate ||
    !Number.isFinite(input.quoteAtMs) || input.quoteAtMs <= 0 ||
    !Number.isFinite(input.now) || !Number.isFinite(maxAgeMs) || maxAgeMs < 0
  ) {
    return false;
  }

  const quoteAgeMs = input.now - input.quoteAtMs;
  return quoteAgeMs >= 0 && quoteAgeMs <= maxAgeMs && input.ltp < input.openingPrice;
}

export function getPocFnoExitReason(
  entryPrice: number,
  currentPrice: number | null,
  quantity: number,
  exitAtMs: number,
  now: number,
  maxLossRupees = POC_FNO_MAX_LOSS_RUPEES,
  profitTargetRupees = POC_FNO_PROFIT_TARGET_RUPEES
): PocFnoExitReason {
  if (
    !Number.isFinite(entryPrice) || entryPrice <= 0 ||
    !Number.isInteger(quantity) || quantity <= 0 ||
    !Number.isFinite(exitAtMs) || !Number.isFinite(now) ||
    !Number.isFinite(maxLossRupees) || maxLossRupees <= 0 ||
    !Number.isFinite(profitTargetRupees) || profitTargetRupees <= 0
  ) {
    return null;
  }

  if (now >= exitAtMs) return 'TIME_LIMIT';
  if (currentPrice === null || !Number.isFinite(currentPrice) || currentPrice <= 0) return null;

  const positionPnl = (currentPrice - entryPrice) * quantity;
  if (positionPnl <= -maxLossRupees) return 'STOP_LOSS';
  if (positionPnl >= profitTargetRupees) return 'PROFIT_TARGET';
  return null;
}