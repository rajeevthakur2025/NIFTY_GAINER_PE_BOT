import { parseMStockExpiryIsoDate } from './mstockOptionContract.ts';

export interface FnoScripRecord {
  token: string;
  symbol: string;
  name: string;
  expiry: string;
  strike: number;
  lotSize: number;
  instrumentType: string;
  exchange: string;
}

export interface FnoOpeningGapInput {
  symbol: string;
  open: number;
  prevClose: number;
}

export interface FnoOpeningGapLoser extends FnoOpeningGapInput {
  rank: number;
  gapPct: number;
}

export interface FnoOpeningGapComparison extends FnoOpeningGapInput {
  gapPct: number;
  loserRank: number | null;
}

export interface FnoLiveChangeInput {
  symbol: string;
  price: number;
  prevClose: number;
}

export interface FnoLiveChangeLoser extends FnoLiveChangeInput {
  rank: number;
  changePct: number;
}

export interface FnoLiveChangeComparison extends FnoLiveChangeInput {
  changePct: number;
  loserRank: number | null;
}

export interface FnoOpeningBreakCandle {
  time: string;
  timestamp?: number;
  close: number;
}

export const DEFAULT_FNO_SCAN_START_TIME = '09:15';
export const DEFAULT_FNO_SCAN_END_TIME = '09:30';
export const FNO_MARKET_CLOSE_TIME = '15:30';
export const FNO_LATEST_PAPER_END_TIME = '23:59';

export type FnoScanWindowMode = 'PRESET_15' | 'PRESET_30' | 'CUSTOM';

export const FNO_SCAN_WINDOW_PRESETS: ReadonlyArray<{
  mode: Exclude<FnoScanWindowMode, 'CUSTOM'>;
  label: string;
  start: string;
  end: string;
}> = [
  { mode: 'PRESET_15', label: '09:15–09:30', start: '09:15', end: '09:30' },
  { mode: 'PRESET_30', label: '09:15–09:45', start: '09:15', end: '09:45' }
];

function timeToMinutes(value: string): number | null {
  const match = String(value || '').match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour <= 23 && minute <= 59 ? hour * 60 + minute : null;
}

export function isValidFnoScanWindow(scanStartTime: string, scanEndTime: string): boolean {
  const start = timeToMinutes(scanStartTime);
  const end = timeToMinutes(scanEndTime);
  return start !== null && end !== null && start >= 9 * 60 + 15 && start < 15 * 60 + 30 && end <= 23 * 60 + 59 && start < end;
}

export function isValidFnoLiveScanWindow(scanStartTime: string, scanEndTime: string): boolean {
  const end = timeToMinutes(scanEndTime);
  return isValidFnoScanWindow(scanStartTime, scanEndTime) && end !== null && end <= timeToMinutes(FNO_MARKET_CLOSE_TIME)!;
}

export function getFnoLiveEntryEndTime(scanStartTime: string, scanEndTime: string): string | null {
  if (!isValidFnoScanWindow(scanStartTime, scanEndTime)) return null;
  return timeToMinutes(scanEndTime)! <= timeToMinutes(FNO_MARKET_CLOSE_TIME)!
    ? scanEndTime
    : FNO_MARKET_CLOSE_TIME;
}

export function getFnoAfterClosePaperExit(input: {
  paperEndAtMs: number;
  now: number;
  marketCloseAtMs: number;
  lastMarketPrice: number;
  lastMarketPriceAsOfMs: number;
}): { exitAtMs: number; exitPrice: number; exitPriceAsOfMs: number } | null {
  const { paperEndAtMs, now, marketCloseAtMs, lastMarketPrice, lastMarketPriceAsOfMs } = input;
  if (
    !Number.isFinite(paperEndAtMs) || !Number.isFinite(now) || !Number.isFinite(marketCloseAtMs) ||
    paperEndAtMs <= marketCloseAtMs || now < paperEndAtMs ||
    !Number.isFinite(lastMarketPrice) || lastMarketPrice <= 0 ||
    !Number.isFinite(lastMarketPriceAsOfMs) || lastMarketPriceAsOfMs <= 0 || lastMarketPriceAsOfMs > marketCloseAtMs
  ) return null;
  return { exitAtMs: paperEndAtMs, exitPrice: lastMarketPrice, exitPriceAsOfMs: lastMarketPriceAsOfMs };
}

export function getLastFnoRegularSessionPeCandle<T extends { time: string; timestamp?: number; close: number }>(
  candles: T[],
  marketDate: string
): T | null {
  const marketOpenMinute = 9 * 60 + 15;
  const marketCloseMinute = timeToMinutes(FNO_MARKET_CLOSE_TIME)!;
  const regularSessionCandles = candles
    .filter(candle => {
      const value = String(candle.time || '').trim();
      const match = value.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/);
      if (!match || match[1] !== marketDate) return false;
      const minute = Number(match[2]) * 60 + Number(match[3]);
      return minute >= marketOpenMinute && minute < marketCloseMinute &&
        Number.isFinite(candle.timestamp) && Number(candle.timestamp) > 0 &&
        Number.isFinite(candle.close) && candle.close > 0;
    })
    .sort((a, b) => Number(a.timestamp) - Number(b.timestamp));
  return regularSessionCandles[regularSessionCandles.length - 1] || null;
}

export function isValidFnoScanWindowMode(mode: unknown, scanStartTime: string, scanEndTime: string): mode is FnoScanWindowMode {
  if (!isValidFnoScanWindow(scanStartTime, scanEndTime)) return false;
  if (mode === 'CUSTOM') return true;
  return FNO_SCAN_WINDOW_PRESETS.some(preset =>
    preset.mode === mode && preset.start === scanStartTime && preset.end === scanEndTime
  );
}

export function getFnoScanWindowDurationMinutes(scanStartTime: string, scanEndTime: string): number | null {
  if (!isValidFnoScanWindow(scanStartTime, scanEndTime)) return null;
  return timeToMinutes(scanEndTime)! - timeToMinutes(scanStartTime)!;
}

export function getFnoScanSnapshotCandleTime(scanStartTime: string): string | null {
  if (!isValidFnoScanWindow(scanStartTime, FNO_MARKET_CLOSE_TIME)) return null;
  return `${String(Math.floor((timeToMinutes(scanStartTime)! - 1) / 60)).padStart(2, '0')}:${String((timeToMinutes(scanStartTime)! - 1) % 60).padStart(2, '0')}`;
}

export function getFnoStockSymbolsFromScripMaster(
  equities: FnoScripRecord[],
  contracts: FnoScripRecord[],
  marketDate: string
): string[] {
  const equitySymbols = Array.from(new Set(equities
    .filter(record => record.exchange.toUpperCase() === 'NSE' && record.instrumentType.toUpperCase() === 'EQ')
    .map(record => String(record.name || record.symbol).trim().toUpperCase().replace(/-EQ$/, ''))
    .filter(Boolean)));
  const sortedSymbols = [...equitySymbols].sort((a, b) => b.length - a.length || a.localeCompare(b));
  const activePeUnderlyings = new Set<string>();

  for (const contract of contracts) {
    const contractSymbol = String(contract.symbol || '').toUpperCase();
    const contractName = String(contract.name || '').toUpperCase();
    if (
      String(contract.exchange || '').toUpperCase() !== 'NFO' ||
      String(contract.instrumentType || '').toUpperCase() !== 'OPTSTK' ||
      !contract.token ||
      !(contractSymbol.endsWith('PE') || contractName.endsWith('PE'))
    ) {
      continue;
    }
    const expiry = parseMStockExpiryIsoDate(contract.expiry);
    if (!expiry || expiry < marketDate) continue;

    const contractNames = [contractName, contractSymbol].map(value => value.trim());
    const underlying = sortedSymbols.find(symbol => contractNames.some(name => {
      if (name === symbol) return true;
      if (!name.startsWith(symbol)) return false;
      return /^\d/.test(name.slice(symbol.length));
    }));
    if (underlying) activePeUnderlyings.add(underlying);
  }

  return Array.from(activePeUnderlyings).sort((a, b) => a.localeCompare(b));
}

export function rankFnoOpeningGapLosers(candidates: FnoOpeningGapInput[]): FnoOpeningGapLoser[] {
  return candidates.flatMap(candidate => {
    const symbol = String(candidate.symbol || '').trim().toUpperCase();
    const open = Number(candidate.open);
    const prevClose = Number(candidate.prevClose);
    if (!symbol || !Number.isFinite(open) || open <= 0 || !Number.isFinite(prevClose) || prevClose <= 0) return [];
    const gapPct = (open - prevClose) / prevClose * 100;
    return gapPct < 0 ? [{ symbol, open, prevClose, gapPct }] : [];
  })
    .sort((a, b) => a.gapPct - b.gapPct || a.symbol.localeCompare(b.symbol))
    .map((candidate, index) => ({
      ...candidate,
      rank: index + 1,
      gapPct: Math.round(candidate.gapPct * 100) / 100
    }));
}

export function rankFnoLiveChangeLosers(candidates: FnoLiveChangeInput[]): FnoLiveChangeLoser[] {
  return candidates.flatMap(candidate => {
    const symbol = String(candidate.symbol || '').trim().toUpperCase();
    const price = Number(candidate.price);
    const prevClose = Number(candidate.prevClose);
    if (!symbol || !Number.isFinite(price) || price <= 0 || !Number.isFinite(prevClose) || prevClose <= 0) return [];
    const changePct = Math.round(((price - prevClose) / prevClose) * 10_000) / 100;
    return changePct < 0 ? [{ symbol, price, prevClose, changePct }] : [];
  })
    .sort((a, b) => a.changePct - b.changePct || a.symbol.localeCompare(b.symbol))
    .map((candidate, index) => ({ ...candidate, rank: index + 1 }));
}

export function compareFnoLiveChanges(candidates: FnoLiveChangeInput[]): FnoLiveChangeComparison[] {
  const loserRanks = new Map(rankFnoLiveChangeLosers(candidates).map(candidate => [candidate.symbol, candidate.rank]));
  return candidates.flatMap(candidate => {
    const symbol = String(candidate.symbol || '').trim().toUpperCase();
    const price = Number(candidate.price);
    const prevClose = Number(candidate.prevClose);
    if (!symbol || !Number.isFinite(price) || price <= 0 || !Number.isFinite(prevClose) || prevClose <= 0) return [];
    const changePct = Math.round(((price - prevClose) / prevClose) * 10_000) / 100;
    return [{ symbol, price, prevClose, changePct, loserRank: loserRanks.get(symbol) ?? null }];
  }).sort((a, b) => a.changePct - b.changePct || a.symbol.localeCompare(b.symbol));
}

export function compareFnoOpeningGaps(candidates: FnoOpeningGapInput[]): FnoOpeningGapComparison[] {
  const loserRanks = new Map(rankFnoOpeningGapLosers(candidates).map(candidate => [candidate.symbol, candidate.rank]));
  return candidates.flatMap(candidate => {
    const symbol = String(candidate.symbol || '').trim().toUpperCase();
    const open = Number(candidate.open);
    const prevClose = Number(candidate.prevClose);
    if (!symbol || !Number.isFinite(open) || open <= 0 || !Number.isFinite(prevClose) || prevClose <= 0) return [];
    const gapPct = Math.round(((open - prevClose) / prevClose) * 10000) / 100;
    return [{ symbol, open, prevClose, gapPct, loserRank: loserRanks.get(symbol) ?? null }];
  }).sort((a, b) => a.gapPct - b.gapPct || a.symbol.localeCompare(b.symbol));
}

export function hasFnoOpeningBreak(
  openingPrice: number,
  candles: FnoOpeningBreakCandle[],
  marketDate: string,
  nowMs: number,
  scanStartTime = DEFAULT_FNO_SCAN_START_TIME
): boolean {
  if (!Number.isFinite(openingPrice) || openingPrice <= 0 || !Number.isFinite(nowMs) || timeToMinutes(scanStartTime) === null) return false;

  const latestClosed = candles.flatMap(candle => {
    const time = String(candle.time || '');
    if (!time.startsWith(`${marketDate} `) && !time.startsWith(`${marketDate}T`)) return [];
    if (time.slice(11, 19) <= '09:15:00' || time.slice(11, 16) < scanStartTime) return [];
    const close = Number(candle.close);
    const timestamp = Number(candle.timestamp);
    const candleStartMs = Number.isFinite(timestamp)
      ? timestamp
      : Date.parse(`${time.slice(0, 10)}T${time.slice(11, 19)}+05:30`);
    if (!Number.isFinite(close) || close <= 0 || !Number.isFinite(candleStartMs) || candleStartMs + 60_000 > nowMs) return [];
    return [{ close, candleStartMs }];
  }).sort((a, b) => b.candleStartMs - a.candleStartMs)[0];

  return Boolean(latestClosed && latestClosed.close < openingPrice);
}