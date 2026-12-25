import {
  rankFnoOpeningBreakBacktestUniverse,
  type FnoHistoricalCandle,
  type FnoHistoricalDailyClose
} from './fnoOpeningBreakBacktest.ts';
import { isValidFnoScanWindow, type FnoScripRecord } from './fnoOpeningBreakStrategy.ts';

export interface FnoStockDirectionResult {
  date: string;
  symbol: string;
  rank: number;
  scanPrice: number;
  changePct: number;
  previousClose: number;
  previousCloseDate: string;
  openingPrice: number;
  signalTime: string;
  signalClose: number;
  outcomeTime: string;
  outcomeClose: number;
  followThroughPct: number;
}

export type FnoStockDirectionBacktestDay =
  | { status: 'UNTESTABLE'; reason: string; omittedSymbols: string[] }
  | { status: 'NO_CANDIDATE'; reason: string }
  | { status: 'NO_SIGNAL'; reason: string; symbol: string; rank: number; changePct: number }
  | { status: 'FOLLOW_THROUGH' | 'NO_FOLLOW_THROUGH'; reason: string; result: FnoStockDirectionResult };

function candleDate(time: string): string {
  const value = String(time || '').trim();
  return /^\d{4}-\d{2}-\d{2}[ T]/.test(value) ? value.slice(0, 10) : '';
}

function candleTime(time: string): string {
  const value = String(time || '').trim();
  return value.match(/(?:^|[ T])(\d{2}:\d{2})(?::\d{2})?/)?.[1] || '';
}

function timeToMinutes(time: string): number | null {
  const match = String(time || '').match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours <= 23 && minutes <= 59 ? hours * 60 + minutes : null;
}

function minutesToTime(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function isValidCandle(candle: FnoHistoricalCandle): boolean {
  const values = [candle.open, candle.high, candle.low, candle.close];
  return values.every(value => Number.isFinite(value) && value > 0) &&
    candle.high >= Math.max(candle.open, candle.low, candle.close) &&
    candle.low <= Math.min(candle.open, candle.high, candle.close);
}

export function evaluateFnoStockDirectionBacktestDay(input: {
  marketDate: string;
  scanStartTime: string;
  scanEndTime: string;
  instruments: FnoScripRecord[];
  dailyClosesByToken: Record<string, FnoHistoricalDailyClose[]>;
  openingCandlesByToken: Record<string, FnoHistoricalCandle[]>;
  scanCandlesByToken: Record<string, FnoHistoricalCandle[]>;
  spotCandlesByToken: Record<string, FnoHistoricalCandle[]>;
}): FnoStockDirectionBacktestDay {
  const { marketDate, scanStartTime, scanEndTime, instruments, dailyClosesByToken, openingCandlesByToken, scanCandlesByToken, spotCandlesByToken } = input;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(marketDate) || !isValidFnoScanWindow(scanStartTime, scanEndTime)) {
    return { status: 'UNTESTABLE', reason: 'The market date or scan window is invalid.', omittedSymbols: [] };
  }

  const ranking = rankFnoOpeningBreakBacktestUniverse({ marketDate, scanStartTime, instruments, dailyClosesByToken, openingCandlesByToken, scanCandlesByToken });
  if (ranking.status !== 'RANKED') return ranking;

  const topLoser = ranking.topLoser;
  const allSpotCandles = (spotCandlesByToken[topLoser.instrumentToken] || [])
    .filter(candle => candleDate(candle.time) === marketDate && isValidCandle(candle))
    .sort((a, b) => candleTime(a.time).localeCompare(candleTime(b.time)));
  const openingCandle = allSpotCandles.find(candle => candleTime(candle.time) === '09:15');
  if (!openingCandle) {
    return { status: 'UNTESTABLE', reason: `Historical one-minute candles for ${topLoser.symbol} do not include the 09:15 opening candle.`, omittedSymbols: [topLoser.symbol] };
  }

  const candlesByMinute = new Map<number, FnoHistoricalCandle>();
  for (const candle of allSpotCandles) {
    const minute = timeToMinutes(candleTime(candle.time));
    if (minute !== null) candlesByMinute.set(minute, candle);
  }

  const scanStartMinute = timeToMinutes(scanStartTime)!;
  const scanEndMinute = timeToMinutes(scanEndTime)!;
  let signalCandle: FnoHistoricalCandle | null = null;
  let signalMinute = -1;
  for (let minute = scanStartMinute; minute < scanEndMinute; minute++) {
    const candle = candlesByMinute.get(minute);
    if (!candle) {
      return { status: 'UNTESTABLE', reason: `Historical one-minute candles for ${topLoser.symbol} have a gap before a signal or the full scan window.`, omittedSymbols: [topLoser.symbol] };
    }
    if (candle.close < openingCandle.open) {
      signalCandle = candle;
      signalMinute = minute;
      break;
    }
  }

  if (!signalCandle) {
    return {
      status: 'NO_SIGNAL',
      reason: `No completed one-minute candle closed below ${topLoser.symbol}'s 09:15 open during ${scanStartTime}–${scanEndTime} IST.`,
      symbol: topLoser.symbol,
      rank: topLoser.rank,
      changePct: topLoser.changePct
    };
  }

  const outcomeMinute = signalMinute + 15;
  for (let minute = signalMinute + 1; minute <= outcomeMinute; minute++) {
    if (!candlesByMinute.has(minute)) {
      return { status: 'UNTESTABLE', reason: `Historical one-minute candles for ${topLoser.symbol} have a gap in the 15-minute outcome window after the signal.`, omittedSymbols: [topLoser.symbol] };
    }
  }

  const outcomeCandle = candlesByMinute.get(outcomeMinute)!;
  const followThroughPct = Math.round(((outcomeCandle.close - signalCandle.close) / signalCandle.close) * 10_000) / 100;
  const result: FnoStockDirectionResult = {
    date: marketDate,
    symbol: topLoser.symbol,
    rank: topLoser.rank,
    scanPrice: topLoser.scanPrice,
    changePct: topLoser.changePct,
    previousClose: topLoser.previousClose,
    previousCloseDate: topLoser.previousCloseDate,
    openingPrice: openingCandle.open,
    signalTime: candleTime(signalCandle.time),
    signalClose: signalCandle.close,
    outcomeTime: minutesToTime(outcomeMinute),
    outcomeClose: outcomeCandle.close,
    followThroughPct
  };

  return followThroughPct < 0
    ? { status: 'FOLLOW_THROUGH', reason: `The stock closed lower ${minutesToTime(outcomeMinute)} IST, 15 minutes after the below-open signal.`, result }
    : { status: 'NO_FOLLOW_THROUGH', reason: `The stock did not close lower ${minutesToTime(outcomeMinute)} IST, 15 minutes after the below-open signal.`, result };
}