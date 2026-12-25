import {
  getFnoStockSymbolsFromScripMaster,
  isValidFnoScanWindow,
  rankFnoLiveChangeLosers,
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

export interface FnoHistoricalLiveRank {
  symbol: string;
  instrumentToken: string;
  rank: number;
  previousClose: number;
  previousCloseDate: string;
  openingPrice: number;
  scanPrice: number;
  changePct: number;
}

export type FnoBacktestRanking =
  | { status: 'UNTESTABLE'; reason: string; omittedSymbols: string[] }
  | { status: 'NO_CANDIDATE'; reason: string }
  | { status: 'RANKED'; topLoser: FnoHistoricalLiveRank };

export function rankFnoOpeningBreakBacktestUniverse(input: {
  marketDate: string;
  scanStartTime: string;
  instruments: FnoScripRecord[];
  dailyClosesByToken: Record<string, FnoHistoricalDailyClose[]>;
  openingCandlesByToken: Record<string, FnoHistoricalCandle[]>;
  scanCandlesByToken: Record<string, FnoHistoricalCandle[]>;
}): FnoBacktestRanking {
  const { marketDate, scanStartTime, instruments, dailyClosesByToken, openingCandlesByToken, scanCandlesByToken } = input;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(marketDate) || !Number.isFinite(Date.parse(`${marketDate}T00:00:00Z`)) || !isValidFnoScanWindow(scanStartTime, '15:30')) {
    return { status: 'UNTESTABLE', reason: 'The market date or scan-start time is invalid.', omittedSymbols: [] };
  }
  const scanPriceTime = minutesToTime(timeToMinutes(scanStartTime)! - 1);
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
  const candidates: Array<{ symbol: string; price: number; prevClose: number }> = [];
  const closeDetails = new Map<string, { close: number; date: string; open: number; scanPrice: number; token: string }>();
  for (const symbol of universeSymbols) {
    const instrument = equityBySymbol.get(symbol);
    if (!instrument) {
      missing.push(`${symbol}: NSE equity instrument is missing from the archived ScripMaster snapshot.`);
      continue;
    }
    const opening = (openingCandlesByToken[instrument.token] || []).find(candle =>
      (!candleDate(candle.time) || candleDate(candle.time) === marketDate) && candleTime(candle.time) === '09:15' && isValidCandle(candle)
    );
    const scan = (scanCandlesByToken[instrument.token] || []).find(candle =>
      (!candleDate(candle.time) || candleDate(candle.time) === marketDate) && candleTime(candle.time) === scanPriceTime && isValidCandle(candle)
    );
    const previous = (dailyClosesByToken[instrument.token] || []).find(candle =>
      candle.date === previousWeekdayDate && Number.isFinite(candle.close) && candle.close > 0
    );
    if (!opening || !previous || !scan) {
      const missingReasons = [
        !previous ? `exact previous-weekday (${previousWeekdayDate}) daily close is missing; older closes are not substituted` : '',
        !opening ? 'exact 09:15 opening candle is missing' : '',
        !scan ? `completed ${scanPriceTime} candle for the ${scanStartTime} scan snapshot is missing` : ''
      ].filter(Boolean);
      missing.push(`${symbol}: ${missingReasons.join('; ')}.`);
      continue;
    }
    candidates.push({ symbol, price: scan.close, prevClose: previous.close });
    closeDetails.set(symbol, { close: previous.close, date: previous.date, open: opening.open, scanPrice: scan.close, token: instrument.token });
  }
  if (missing.length > 0) {
    return { status: 'UNTESTABLE', reason: `Historical ranking is incomplete for ${missing.length} of ${universeSymbols.length} F&O stocks.`, omittedSymbols: missing };
  }

  const topLoser = rankFnoLiveChangeLosers(candidates)[0];
  if (!topLoser) return { status: 'NO_CANDIDATE', reason: `No F&O stock was below its previous close at ${scanStartTime} IST.` };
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
      scanPrice: top.scanPrice,
      changePct: topLoser.changePct
    }
  };
}
