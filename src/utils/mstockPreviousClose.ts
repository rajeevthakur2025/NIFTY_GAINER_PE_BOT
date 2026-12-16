import { getMStockCandleIstDateTime } from '../breakout/liveQuote.ts';
import type { MStockDataDownloadInput } from './mstockDataDownloader.ts';

export interface MStockPreviousClose {
  date: string;
  close: number;
}

function parseValidCandle(raw: unknown, now: number): { date: string; close: number } | null {
  if (!Array.isArray(raw) || raw.length < 6) return null;
  const parsedTime = getMStockCandleIstDateTime(raw[0]);
  const [open, high, low, close, volume] = raw.slice(1, 6).map(Number);
  if (
    !parsedTime || parsedTime.timestamp > now ||
    ![open, high, low, close, volume].every(Number.isFinite) ||
    open <= 0 || high <= 0 || low <= 0 || close <= 0 || volume < 0 ||
    high < Math.max(open, close, low) || low > Math.min(open, close, high)
  ) return null;
  return { date: parsedTime.date, close };
}

export function getMStockCandleRows(responseData: any): unknown[] {
  const data = responseData?.data;
  if (Array.isArray(data?.candles)) return data.candles;
  if (Array.isArray(data) && data.every(Array.isArray)) return data;
  return [];
}

export function buildPreviousCloseByCandleDate(
  candleRows: unknown,
  dailyRows: unknown,
  now = Date.now()
): Record<string, MStockPreviousClose | null> {
  const candleDates = Array.from(new Set(
    (Array.isArray(candleRows) ? candleRows : [])
      .map(row => parseValidCandle(row, now)?.date)
      .filter((date): date is string => Boolean(date))
  )).sort();
  const dailyCloses = (Array.isArray(dailyRows) ? dailyRows : [])
    .map(row => parseValidCandle(row, now))
    .filter((candle): candle is { date: string; close: number } => candle !== null)
    .sort((a, b) => a.date.localeCompare(b.date));

  return Object.fromEntries(candleDates.map(date => {
    const previous = dailyCloses.filter(candle => candle.date < date).at(-1);
    return [date, previous ? { date: previous.date, close: previous.close } : null];
  }));
}

function shiftCalendarDays(date: string, days: number): string {
  const shifted = new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000);
  return shifted.toISOString().slice(0, 10);
}

export function getMStockPreviousCloseLookupRange(
  input: MStockDataDownloadInput,
  currentDate: string
): { fromDate: string; toDate: string } | null {
  if (input.operation === 'quote') return null;
  const startDate = input.operation === 'intraday' ? currentDate : input.fromDate;
  const endDate = input.operation === 'intraday' ? currentDate : input.toDate;
  if (!startDate || !endDate) return null;

  return {
    fromDate: shiftCalendarDays(startDate, -31),
    toDate: input.operation === 'historical' && input.interval === 'ONE_DAY' ? startDate : endDate
  };
}