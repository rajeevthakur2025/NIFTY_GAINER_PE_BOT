import { getMStockCandleIstDate } from '../breakout/liveQuote.ts';

export interface FnoPreviousClose {
  date: string;
  close: number;
}

export interface FnoDailyHistoryResult {
  rows: unknown;
  error?: string;
}

export interface FnoPreviousCloseResolution {
  expectedDate: string | null;
  previousClose: FnoPreviousClose | null;
  error?: string;
}

export type FnoPreviousCloseSource = 'BHAVCOPY' | 'MSTOCK';

export interface SourcedFnoPreviousClose {
  previousClose: FnoPreviousClose;
  source: FnoPreviousCloseSource;
}

export type FnoDailyHistoryLoader = (fromDate: string, toDate: string) => Promise<FnoDailyHistoryResult>;

export function getExpectedFnoPreviousWeekdayDate(marketDate: string): string | null {
  const date = new Date(`${marketDate}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== marketDate) return null;

  do {
    date.setUTCDate(date.getUTCDate() - 1);
  } while (date.getUTCDay() === 0 || date.getUTCDay() === 6);

  return date.toISOString().slice(0, 10);
}

export function findExactFnoPreviousClose(rows: unknown, expectedDate: string): FnoPreviousClose | null {
  if (!Array.isArray(rows)) return null;

  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const date = getMStockCandleIstDate(row[0]);
    const close = Number(row[4]);
    if (date === expectedDate && Number.isFinite(close) && close > 0) return { date, close };
  }

  return null;
}

export function selectFnoPreviousClose(
  expectedDate: string,
  bhavcopyClose: number | null | undefined,
  cachedClose: FnoPreviousClose | null
): SourcedFnoPreviousClose | null {
  if (Number.isFinite(bhavcopyClose) && Number(bhavcopyClose) > 0) {
    return { previousClose: { date: expectedDate, close: Number(bhavcopyClose) }, source: 'BHAVCOPY' };
  }
  if (cachedClose?.date === expectedDate && Number.isFinite(cachedClose.close) && cachedClose.close > 0) {
    return { previousClose: cachedClose, source: 'MSTOCK' };
  }
  return null;
}

export function mapFnoBhavcopyClosesToTokens(
  expectedDate: string,
  tokenBySymbol: ReadonlyMap<string, string>,
  closes: Array<{ symbol: string; close: number }>
): Record<string, FnoPreviousClose[]> {
  const normalizedTokens = new Map(
    Array.from(tokenBySymbol.entries()).map(([symbol, token]) => [String(symbol).trim().toUpperCase(), String(token).trim()])
  );
  const result: Record<string, FnoPreviousClose[]> = {};
  for (const row of closes) {
    const symbol = String(row.symbol || '').trim().toUpperCase();
    const token = normalizedTokens.get(symbol);
    const close = Number(row.close);
    if (!token || !Number.isFinite(close) || close <= 0 || result[token]) continue;
    result[token] = [{ date: expectedDate, close }];
  }
  return result;
}

function getDateOffset(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export async function resolveFnoPreviousClose(
  marketDate: string,
  loadDailyHistory: FnoDailyHistoryLoader
): Promise<FnoPreviousCloseResolution> {
  const expectedDate = getExpectedFnoPreviousWeekdayDate(marketDate);
  if (!expectedDate) {
    return { expectedDate: null, previousClose: null, error: 'The F&O market date is invalid.' };
  }

  const fromDate = getDateOffset(marketDate, -10);
  const rangeResult = await loadDailyHistory(fromDate, marketDate).catch(error => ({
    rows: [],
    error: error instanceof Error ? error.message : 'MStock previous-close history request failed.'
  }));
  const rangeClose = findExactFnoPreviousClose(rangeResult.rows, expectedDate);
  if (rangeClose) return { expectedDate, previousClose: rangeClose };

  const exactResult = await loadDailyHistory(expectedDate, expectedDate).catch(error => ({
    rows: [],
    error: error instanceof Error ? error.message : 'MStock exact-date previous-close request failed.'
  }));
  const exactClose = findExactFnoPreviousClose(exactResult.rows, expectedDate);
  if (exactClose) return { expectedDate, previousClose: exactClose };

  const details = exactResult.error || rangeResult.error;
  return {
    expectedDate,
    previousClose: null,
    error: `Exact previous-session close for ${expectedDate} is unavailable; older closes will not be used.${details ? ` ${details}` : ''}`
  };
}