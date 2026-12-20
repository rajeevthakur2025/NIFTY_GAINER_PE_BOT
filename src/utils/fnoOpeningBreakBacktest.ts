import { selectNearestAtmPeContract } from './mstockOptionContract.ts';
import {
  getFnoStockSymbolsFromScripMaster,
  rankFnoOpeningGapLosers,
  type FnoScripRecord
} from './fnoOpeningBreakStrategy.ts';

export interface FnoHistoricalCandle {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface FnoHistoricalDailyClose {
  date: string;
  close: number;
}

export interface FnoOpeningBreakSignal {
  marketDate: string;
  symbol: string;
  instrumentToken: string;
  rank: number;
  previousClose: number;
  previousCloseDate: string;
  openingPrice: number;
  gapPct: number;
  signalTime: string;
  signalSpotClose: number;
  entryTime: string;
  contract: FnoScripRecord;
}

export type FnoBacktestPreparation =
  | { status: 'UNTESTABLE'; reason: string; omittedSymbols: string[] }
  | { status: 'NO_CANDIDATE'; reason: string }
  | { status: 'NO_SIGNAL'; reason: string; symbol: string; rank: number; gapPct: number }
  | { status: 'SIGNAL'; signal: FnoOpeningBreakSignal };

export interface FnoOpeningBreakBacktestTrade {
  date: string;
  symbol: string;
  rank: number;
  gapPct: number;
  previousClose: number;
  previousCloseDate: string;
  openingPrice: number;
  signalTime: string;
  signalSpotClose: number;
  peSymbol: string;
  peExpiry: string;
  peStrike: number;
  lotSize: number;
  entryTime: string;
  entryPrice: number;
  exitTime: string;
  exitPrice: number;
  exitReason: 'PROFIT_TARGET' | 'TIME_LIMIT';
  pnl: number;
  returnPct: number;
}

export type FnoBacktestSettlement =
  | { status: 'UNTESTABLE'; reason: string }
  | { status: 'NO_TRADE'; reason: string }
  | { status: 'TRADE'; trade: FnoOpeningBreakBacktestTrade };

function candleDate(time: string): string {
  const value = String(time || '').trim();
  return /^\d{4}-\d{2}-\d{2}[ T]/.test(value) ? value.slice(0, 10) : '';
}

function candleTime(time: string): string {
  const value = String(time || '').trim();
  const match = value.match(/(?:^|[ T])(\d{2}:\d{2})(?::\d{2})?/);
  return match?.[1] || '';
}

function timeToMinutes(time: string): number | null {
  const match = String(time || '').match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return hour * 60 + minute;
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

function isContiguousMinuteSeries(candles: FnoHistoricalCandle[], startTime: string, endTime: string): boolean {
  const start = timeToMinutes(startTime);
  const end = timeToMinutes(endTime);
  if (start === null || end === null || end < start) return false;
  const available = new Set(candles.map(candle => timeToMinutes(candleTime(candle.time))).filter((value): value is number => value !== null));
  for (let minute = start; minute <= end; minute++) {
    if (!available.has(minute)) return false;
  }
  return true;
}

function symbolForEquity(record: FnoScripRecord): string {
  return String(record.name || record.symbol || '').trim().toUpperCase().replace(/-EQ$/, '');
}

function getPreviousWeekdayDate(marketDate: string): string {
  const date = new Date(Date.parse(`${marketDate}T00:00:00Z`));
  do {
    date.setUTCDate(date.getUTCDate() - 1);
  } while (date.getUTCDay() === 0 || date.getUTCDay() === 6);
  return date.toISOString().slice(0, 10);
}

export interface FnoHistoricalOpeningRank {
  symbol: string;
  instrumentToken: string;
  rank: number;
  previousClose: number;
  previousCloseDate: string;
  openingPrice: number;
  gapPct: number;
}

export type FnoBacktestRanking =
  | { status: 'UNTESTABLE'; reason: string; omittedSymbols: string[] }
  | { status: 'NO_CANDIDATE'; reason: string }
  | { status: 'RANKED'; topLoser: FnoHistoricalOpeningRank };

export function rankFnoOpeningBreakBacktestUniverse(input: {
  marketDate: string;
  instruments: FnoScripRecord[];
  dailyClosesByToken: Record<string, FnoHistoricalDailyClose[]>;
  openingCandlesByToken: Record<string, FnoHistoricalCandle[]>;
}): FnoBacktestRanking {
  const { marketDate, instruments, dailyClosesByToken, openingCandlesByToken } = input;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(marketDate) || !Number.isFinite(Date.parse(`${marketDate}T00:00:00Z`))) {
    return { status: 'UNTESTABLE', reason: 'The market date is invalid.', omittedSymbols: [] };
  }
  const previousWeekdayDate = getPreviousWeekdayDate(marketDate);
  const equities = instruments.filter(record =>
    String(record.exchange).toUpperCase() === 'NSE' && String(record.instrumentType).toUpperCase() === 'EQ' && Boolean(record.token)
  );
  const contracts = instruments.filter(record => String(record.exchange).toUpperCase() === 'NFO');
  const universeSymbols = getFnoStockSymbolsFromScripMaster(equities, contracts, marketDate);
  if (universeSymbols.length === 0) return { status: 'UNTESTABLE', reason: 'No active NSE stock F&O universe was found in the archived ScripMaster snapshot.', omittedSymbols: [] };

  const equityBySymbol = new Map<string, FnoScripRecord>();
  for (const record of equities) {
    const symbol = symbolForEquity(record);
    if (symbol && universeSymbols.includes(symbol) && !equityBySymbol.has(symbol)) equityBySymbol.set(symbol, record);
  }

  const missing: string[] = [];
  const candidates: Array<{ symbol: string; open: number; prevClose: number }> = [];
  const closeDetails = new Map<string, { close: number; date: string; open: number; token: string }>();
  for (const symbol of universeSymbols) {
    const instrument = equityBySymbol.get(symbol);
    if (!instrument) {
      missing.push(`${symbol}: NSE equity instrument is missing from the archived ScripMaster snapshot.`);
      continue;
    }
    const opening = (openingCandlesByToken[instrument.token] || []).find(candle =>
      (!candleDate(candle.time) || candleDate(candle.time) === marketDate) && candleTime(candle.time) === '09:15' && isValidCandle(candle)
    );
    const previous = (dailyClosesByToken[instrument.token] || []).find(candle =>
      candle.date === previousWeekdayDate && Number.isFinite(candle.close) && candle.close > 0
    );
    if (!opening || !previous) {
      missing.push(`${symbol}: ${!previous ? `exact previous-weekday (${previousWeekdayDate}) daily close is missing; older closes are not substituted` : 'exact 09:15 opening candle is missing'}.`);
      continue;
    }
    candidates.push({ symbol, open: opening.open, prevClose: previous.close });
    closeDetails.set(symbol, { close: previous.close, date: previous.date, open: opening.open, token: instrument.token });
  }
  if (missing.length > 0) {
    return { status: 'UNTESTABLE', reason: `Historical ranking is incomplete for ${missing.length} of ${universeSymbols.length} F&O stocks.`, omittedSymbols: missing };
  }

  const topLoser = rankFnoOpeningGapLosers(candidates)[0];
  if (!topLoser) return { status: 'NO_CANDIDATE', reason: 'No F&O stock had a negative 09:15 opening gap.' };
  const top = closeDetails.get(topLoser.symbol)!;
  return {
    status: 'RANKED',
    topLoser: {
      symbol: topLoser.symbol,
      instrumentToken: top.token,
      rank: topLoser.rank,
      previousClose: top.close,
      previousCloseDate: top.date,
      openingPrice: top.open,
      gapPct: topLoser.gapPct
    }
  };
}

export function prepareFnoOpeningBreakBacktestDay(input: {
  marketDate: string;
  instruments: FnoScripRecord[];
  dailyClosesByToken: Record<string, FnoHistoricalDailyClose[]>;
  openingCandlesByToken: Record<string, FnoHistoricalCandle[]>;
  spotCandlesByToken: Record<string, FnoHistoricalCandle[]>;
  hardExitTime: string;
}): FnoBacktestPreparation {
  const { marketDate, instruments, dailyClosesByToken, openingCandlesByToken, spotCandlesByToken, hardExitTime } = input;
  const hardExitMinutes = timeToMinutes(hardExitTime);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(marketDate) || hardExitMinutes === null || hardExitMinutes <= 9 * 60 + 16 || hardExitMinutes > 15 * 60 + 30) {
    return { status: 'UNTESTABLE', reason: 'The market date or hard-exit time is invalid.', omittedSymbols: [] };
  }

  const ranking = rankFnoOpeningBreakBacktestUniverse({ marketDate, instruments, dailyClosesByToken, openingCandlesByToken });
  if (ranking.status !== 'RANKED') return ranking;
  const topLoser = ranking.topLoser;
  const contracts = instruments.filter(record => String(record.exchange).toUpperCase() === 'NFO');
  const top = { close: topLoser.previousClose, date: topLoser.previousCloseDate, open: topLoser.openingPrice, token: topLoser.instrumentToken };
  const allSpotCandles = (spotCandlesByToken[top.token] || [])
    .filter(candle => (!candleDate(candle.time) || candleDate(candle.time) === marketDate) && isValidCandle(candle))
    .sort((a, b) => candleTime(a.time).localeCompare(candleTime(b.time)));
  const openingIndex = allSpotCandles.findIndex(candle => candleTime(candle.time) === '09:15');
  if (openingIndex < 0) {
    return { status: 'UNTESTABLE', reason: `Historical one-minute candles for ${topLoser.symbol} do not include the 09:15 opening candle.`, omittedSymbols: [topLoser.symbol] };
  }

  const sessionMinutes = 9 * 60 + 15;
  let trigger: FnoHistoricalCandle | null = null;
  let triggerTime = '';
  for (const candle of allSpotCandles.slice(openingIndex + 1)) {
    const time = candleTime(candle.time);
    const minutes = timeToMinutes(time);
    if (minutes === null || minutes >= hardExitMinutes) break;
    if (minutes <= sessionMinutes) continue;
    if (!isContiguousMinuteSeries(allSpotCandles, '09:15', time)) {
      return { status: 'UNTESTABLE', reason: `Historical one-minute candles for ${topLoser.symbol} have a gap before the opening-break signal.`, omittedSymbols: [topLoser.symbol] };
    }
    if (candle.close < top.open) {
      trigger = candle;
      triggerTime = time;
      break;
    }
  }

  if (!trigger) {
    const lastCandleTime = candleTime(allSpotCandles[allSpotCandles.length - 1]?.time || '');
    const lastExpectedMinute = hardExitMinutes - 1;
    if (!isContiguousMinuteSeries(allSpotCandles, '09:15', minutesToTime(lastExpectedMinute)) || (timeToMinutes(lastCandleTime) ?? -1) < lastExpectedMinute) {
      return { status: 'UNTESTABLE', reason: `Historical one-minute candles for ${topLoser.symbol} do not cover the full entry window through ${hardExitTime}.`, omittedSymbols: [topLoser.symbol] };
    }
    return { status: 'NO_SIGNAL', reason: `No completed one-minute candle closed below ${topLoser.symbol}'s 09:15 open before ${hardExitTime} IST.`, symbol: topLoser.symbol, rank: topLoser.rank, gapPct: topLoser.gapPct };
  }

  const signalMinutes = timeToMinutes(triggerTime)!;
  const entryTime = minutesToTime(signalMinutes + 1);
  if (timeToMinutes(entryTime)! >= hardExitMinutes) {
    return { status: 'NO_SIGNAL', reason: `The first break signal arrived too late to enter before ${hardExitTime} IST.`, symbol: topLoser.symbol, rank: topLoser.rank, gapPct: topLoser.gapPct };
  }

  const selected = selectNearestAtmPeContract(contracts, topLoser.symbol, trigger.close, marketDate, 'NFO');
  if (!selected || !Number.isInteger(selected.contract.lotSize) || selected.contract.lotSize <= 0) {
    return { status: 'UNTESTABLE', reason: `No valid date-matched nearest-expiry ATM PE contract was found for ${topLoser.symbol}.`, omittedSymbols: [topLoser.symbol] };
  }

  return {
    status: 'SIGNAL',
    signal: {
      marketDate,
      symbol: topLoser.symbol,
      instrumentToken: top.token,
      rank: topLoser.rank,
      previousClose: top.close,
      previousCloseDate: top.date,
      openingPrice: top.open,
      gapPct: topLoser.gapPct,
      signalTime: triggerTime,
      signalSpotClose: trigger.close,
      entryTime,
      contract: selected.contract
    }
  };
}

export function settleFnoOpeningBreakBacktestTrade(input: {
  signal: FnoOpeningBreakSignal;
  optionCandles: FnoHistoricalCandle[];
  holdMinutes: number;
  hardExitTime: string;
  targetProfitPct?: number;
}): FnoBacktestSettlement {
  const { signal, optionCandles, holdMinutes, hardExitTime } = input;
  const targetProfitPct = input.targetProfitPct ?? 10;
  if (!Number.isInteger(holdMinutes) || holdMinutes < 5 || holdMinutes > 45 ||
      !Number.isFinite(targetProfitPct) || targetProfitPct <= 0 ||
      !Number.isInteger(signal.contract.lotSize) || signal.contract.lotSize <= 0) {
    return { status: 'UNTESTABLE', reason: 'Invalid hold, target, or option lot-size settings.' };
  }
  const hardExitMinutes = timeToMinutes(hardExitTime);
  const entryMinutes = timeToMinutes(signal.entryTime);
  if (hardExitMinutes === null || entryMinutes === null || entryMinutes >= hardExitMinutes) {
    return { status: 'UNTESTABLE', reason: 'The hard-exit deadline is not after the entry time.' };
  }

  const deadlineMinutes = Math.min(entryMinutes + holdMinutes, hardExitMinutes);
  const lastMinute = deadlineMinutes - 1;
  const candles = optionCandles
    .filter(candle => (!candleDate(candle.time) || candleDate(candle.time) === signal.marketDate) && isValidCandle(candle))
    .sort((a, b) => candleTime(a.time).localeCompare(candleTime(b.time)));
  const entryCandle = candles.find(candle => candleTime(candle.time) === signal.entryTime);
  if (!entryCandle) return { status: 'UNTESTABLE', reason: `The selected PE has no entry-minute candle at ${signal.entryTime} IST.` };
  const entryPrice = entryCandle.open;
  const targetPrice = entryPrice * (1 + targetProfitPct / 100);
  const path = candles.filter(candle => {
    const minutes = timeToMinutes(candleTime(candle.time));
    return minutes !== null && minutes >= entryMinutes && minutes <= lastMinute;
  });
  let exitPrice = 0;
  let exitTime = '';
  let exitReason: FnoOpeningBreakBacktestTrade['exitReason'] = 'TIME_LIMIT';
  let expectedMinute = entryMinutes;
  for (const candle of path) {
    const candleMinutes = timeToMinutes(candleTime(candle.time));
    if (candleMinutes !== expectedMinute) {
      return { status: 'UNTESTABLE', reason: `The selected PE minute history has a gap between entry and the ${minutesToTime(deadlineMinutes)} IST exit deadline.` };
    }
    if (candle.high >= targetPrice) {
      exitPrice = targetPrice;
      exitTime = candleTime(candle.time);
      exitReason = 'PROFIT_TARGET';
      break;
    }
    expectedMinute++;
  }
  if (!exitPrice) {
    if (expectedMinute <= lastMinute) {
      return { status: 'UNTESTABLE', reason: `The selected PE minute history has a gap between entry and the ${minutesToTime(deadlineMinutes)} IST exit deadline.` };
    }
    const finalCandle = path[path.length - 1];
    if (!finalCandle) return { status: 'UNTESTABLE', reason: 'No selected PE candles were available before the exit deadline.' };
    exitPrice = finalCandle.close;
    exitTime = minutesToTime(deadlineMinutes);
  }

  const pnl = (exitPrice - entryPrice) * signal.contract.lotSize;
  return {
    status: 'TRADE',
    trade: {
      date: signal.marketDate,
      symbol: signal.symbol,
      rank: signal.rank,
      gapPct: signal.gapPct,
      previousClose: signal.previousClose,
      previousCloseDate: signal.previousCloseDate,
      openingPrice: signal.openingPrice,
      signalTime: signal.signalTime,
      signalSpotClose: signal.signalSpotClose,
      peSymbol: signal.contract.symbol,
      peExpiry: signal.contract.expiry,
      peStrike: signal.contract.strike,
      lotSize: signal.contract.lotSize,
      entryTime: signal.entryTime,
      entryPrice,
      exitTime,
      exitPrice,
      exitReason,
      pnl: Math.round(pnl * 100) / 100,
      returnPct: Math.round(((exitPrice - entryPrice) / entryPrice) * 10_000) / 100
    }
  };
}