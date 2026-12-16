import { getOpeningDropPct, isQualifyingOpeningDrop } from './livePaperEntry';

export const MARKET_ENTRY_START_MIN = '09:15';
export const MARKET_ENTRY_END_MAX = '15:30';
export const DEFAULT_ENTRY_START = '09:15';
export const DEFAULT_ENTRY_END = '09:30';

export interface TimedOhlcCandle {
  time: string;
  open: number;
  low: number;
  close: number;
}

function timeToMinutes(value: string): number | null {
  const match = String(value).match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return hour * 60 + minute;
}

export function extractCandleTime(value: string): string {
  const match = String(value).match(/(\d{2}:\d{2})/);
  return match?.[1] || '';
}

export function isValidEntryTimeWindow(startTime: string, endTime: string): boolean {
  const start = timeToMinutes(startTime);
  const end = timeToMinutes(endTime);
  const marketStart = timeToMinutes(MARKET_ENTRY_START_MIN)!;
  const marketEnd = timeToMinutes(MARKET_ENTRY_END_MAX)!;
  return start !== null && end !== null && start >= marketStart && end <= marketEnd && start < end;
}

export function isWithinEntryTimeWindow(time: string, startTime: string, endTime: string): boolean {
  if (!isValidEntryTimeWindow(startTime, endTime)) return false;
  const current = timeToMinutes(time);
  const start = timeToMinutes(startTime)!;
  const end = timeToMinutes(endTime)!;
  return current !== null && current >= start && current < end;
}

export function findFirstQualifyingPeEntry(
  spotCandles: TimedOhlcCandle[],
  peCandles: TimedOhlcCandle[],
  startTime: string,
  endTime: string,
  openingDropThresholdPct?: number
): { candle: TimedOhlcCandle; entryTime: string; openingDropPct: number } | null {
  if (!isValidEntryTimeWindow(startTime, endTime)) return null;

  const openingCandle = spotCandles.find(candle => extractCandleTime(candle.time) === '09:15');
  if (!openingCandle || !isQualifyingOpeningDrop(openingCandle.open, openingCandle.low, openingDropThresholdPct)) return null;

  const start = Math.max(timeToMinutes(startTime)!, 9 * 60 + 16);
  const end = timeToMinutes(endTime)!;
  const candle = [...peCandles]
    .sort((a, b) => (timeToMinutes(extractCandleTime(a.time)) ?? Number.MAX_SAFE_INTEGER) - (timeToMinutes(extractCandleTime(b.time)) ?? Number.MAX_SAFE_INTEGER))
    .find(item => {
      const time = timeToMinutes(extractCandleTime(item.time));
      return time !== null && time >= start && time < end && Number.isFinite(item.close) && item.close > 0;
    });

  if (!candle) return null;
  return {
    candle,
    entryTime: extractCandleTime(candle.time),
    openingDropPct: getOpeningDropPct(openingCandle.open, openingCandle.low)
  };
}

export function getIstWindowEndMs(date: string, endTime: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || timeToMinutes(endTime) === null) return Number.NaN;
  const timestamp = Date.parse(`${date}T${endTime}:00+05:30`);
  return Number.isFinite(timestamp) ? timestamp : Number.NaN;
}

export function getEntryExitDeadlineMs(entryAtMs: number, waitMinutes: number, hardExitAtMs: number): number {
  if (!Number.isFinite(entryAtMs) || !Number.isInteger(waitMinutes) || waitMinutes <= 0 || !Number.isFinite(hardExitAtMs)) {
    return Number.NaN;
  }
  return Math.min(entryAtMs + waitMinutes * 60 * 1000, hardExitAtMs);
}