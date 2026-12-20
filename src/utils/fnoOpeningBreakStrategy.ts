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

export interface FnoOpeningBreakCandle {
  time: string;
  timestamp?: number;
  close: number;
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

export function hasFnoOpeningBreak(
  openingPrice: number,
  candles: FnoOpeningBreakCandle[],
  marketDate: string,
  nowMs: number
): boolean {
  if (!Number.isFinite(openingPrice) || openingPrice <= 0 || !Number.isFinite(nowMs)) return false;

  const latestClosed = candles.flatMap(candle => {
    const time = String(candle.time || '');
    if (!time.startsWith(`${marketDate} `) && !time.startsWith(`${marketDate}T`)) return [];
    if (time.slice(11, 19) <= '09:15:00') return [];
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