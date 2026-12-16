import { getIstDateString, getMStockCandleIstDateTime } from '../breakout/liveQuote.ts';

export interface Nifty50HistoryAuditRow {
  symbol: string;
  previousCloseDate: string | null;
  previousClose: number | null;
  openingTime: string | null;
  openingPrice: number | null;
  openingGapPct: number | null;
  sessionCloseDate: string | null;
  sessionClose: number | null;
  dailyChangePct: number | null;
  status: 'VERIFIED' | 'PARTIAL' | 'UNAVAILABLE';
  openingError: string | null;
  fullDayError: string | null;
}

interface ValidDailyCandle {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

interface ValidOpeningCandle {
  time: string;
  open: number;
}

function parseValidCandle(raw: unknown, now: number): (ValidDailyCandle & { time: string }) | null {
  if (!Array.isArray(raw) || raw.length < 6) return null;
  const parsedTime = getMStockCandleIstDateTime(raw[0]);
  const [open, high, low, close, volume] = raw.slice(1, 6).map(Number);
  if (
    !parsedTime || parsedTime.timestamp > now ||
    ![open, high, low, close, volume].every(Number.isFinite) ||
    open <= 0 || high <= 0 || low <= 0 || close <= 0 || volume < 0 ||
    high < Math.max(open, close, low) || low > Math.min(open, close, high)
  ) return null;
  return { date: parsedTime.date, time: parsedTime.time, open, high, low, close };
}

export function buildNifty50HistoryAuditRow(
  symbol: string,
  targetDate: string,
  dailyRows: unknown,
  intradayRows: unknown,
  options: { dailyError?: string | null; intradayError?: string | null; now?: number } = {}
): Nifty50HistoryAuditRow {
  const now = options.now ?? Date.now();
  const dailyCandles = (Array.isArray(dailyRows) ? dailyRows : [])
    .map(row => parseValidCandle(row, now))
    .filter((candle): candle is ValidDailyCandle & { time: string } => candle !== null)
    .filter(candle => candle.date <= targetDate)
    .sort((a, b) => a.date.localeCompare(b.date));
  const previousCloseCandle = [...dailyCandles].reverse().find(candle => candle.date < targetDate);
  const isSelectedDateToday = targetDate === getIstDateString(now);
  const currentIstTime = new Date(now + 330 * 60 * 1000).toISOString().slice(11, 16);
  const sessionIsComplete = !isSelectedDateToday || currentIstTime >= '15:30';
  const sessionCandle = sessionIsComplete ? dailyCandles.find(candle => candle.date === targetDate) : undefined;

  const openingCandle: ValidOpeningCandle | undefined = (Array.isArray(intradayRows) ? intradayRows : [])
    .map(row => parseValidCandle(row, now))
    .filter((candle): candle is ValidDailyCandle & { time: string } => candle !== null)
    .find(candle => candle.date === targetDate && candle.time === '09:15:00');

  const previousClose = previousCloseCandle?.close ?? null;
  const openingPrice = openingCandle?.open ?? null;
  const sessionClose = sessionCandle?.close ?? null;
  const openingGapPct = previousClose !== null && openingPrice !== null
    ? Math.round(((openingPrice - previousClose) / previousClose) * 10_000) / 100
    : null;
  const dailyChangePct = previousClose !== null && sessionClose !== null
    ? Math.round(((sessionClose - previousClose) / previousClose) * 10_000) / 100
    : null;
  const openingError = openingCandle
    ? null
    : options.intradayError || `Valid MStock 09:15 IST candle for ${targetDate} is unavailable.`;
  const fullDayError = sessionCandle
    ? null
    : !sessionIsComplete
      ? 'Full-day close is unavailable until the selected session has ended at 15:30 IST.'
      : options.dailyError || `Valid MStock daily candle for ${targetDate} is unavailable.`;
  const previousCloseError = previousCloseCandle
    ? null
    : options.dailyError || 'Date-stamped previous-session close is unavailable.';
  const hasOpeningData = openingPrice !== null && previousClose !== null;
  const hasFullDayData = sessionClose !== null && previousClose !== null;

  return {
    symbol,
    previousCloseDate: previousCloseCandle?.date ?? null,
    previousClose,
    openingTime: openingCandle?.time ?? null,
    openingPrice,
    openingGapPct,
    sessionCloseDate: sessionCandle?.date ?? null,
    sessionClose,
    dailyChangePct,
    status: hasOpeningData && hasFullDayData ? 'VERIFIED' : hasOpeningData || hasFullDayData ? 'PARTIAL' : 'UNAVAILABLE',
    openingError: openingError || previousCloseError,
    fullDayError: fullDayError || previousCloseError
  };
}

export function isValidNiftyHistoryAuditDate(value: unknown, latestAllowedDate: string): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value > latestAllowedDate) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}