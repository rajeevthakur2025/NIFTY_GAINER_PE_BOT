import {
  buildMStockTypeBHistoricalRequest,
  buildMStockTypeBIntradayRequest,
  buildMStockTypeBQuoteRequest,
  type MStockTypeBHistoricalInterval
} from './mstockExchange.ts';
import { LIVE_CANDLE_MAX_AGE_MS } from '../breakout/liveQuote.ts';

export function getDownloaderIntradayMaxAgeMs(now = Date.now()): number {
  const ist = new Date(now + 330 * 60 * 1000);
  const istMinutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  // Keep strict 120s live freshness during market hours; allow today's finalized session close after 15:32 IST.
  return istMinutes >= 15 * 60 + 32 ? 9 * 60 * 60 * 1000 : LIVE_CANDLE_MAX_AGE_MS;
}

export const MSTOCK_DOWNLOADER_INTERVALS = {
  intraday: [
    { value: 'ONE_MINUTE', label: '1 minute' },
    { value: 'FIVE_MINUTE', label: '5 minutes' }
  ],
  historical: [
    { value: 'ONE_MINUTE', label: '1 minute' },
    { value: 'FIVE_MINUTE', label: '5 minutes' },
    { value: 'ONE_DAY', label: '1 day' }
  ]
} as const;

export type MStockDataDownloadOperation = 'intraday' | 'historical' | 'quote';
export type MStockDataDownloadExchange = 'NSE' | 'NFO';
export type MStockDataDownloadInterval = 'ONE_MINUTE' | 'FIVE_MINUTE' | 'ONE_DAY';
export type MStockDataDownloadQuoteMode = 'LTP' | 'OHLC';
export type MStockIndexInstrumentKey = 'NIFTY50' | 'BANKNIFTY';

export const MAX_MSTOCK_MULTI_HISTORICAL_CONTRACTS = 25;

export function toggleMStockInstrumentSelection<T extends { token: string; exchange: string }>(
  selected: T[],
  instrument: T
): T[] {
  const index = selected.findIndex(item => item.exchange === instrument.exchange && item.token === instrument.token);
  if (index >= 0) return selected.filter((_, selectedIndex) => selectedIndex !== index);
  if (selected.length >= MAX_MSTOCK_MULTI_HISTORICAL_CONTRACTS) return selected;
  return [...selected, instrument];
}

export const MSTOCK_INDEX_INSTRUMENTS: Record<MStockIndexInstrumentKey, { label: string; aliases: readonly string[] }> = {
  NIFTY50: { label: 'NIFTY 50', aliases: ['NIFTY50'] },
  BANKNIFTY: { label: 'NIFTY BANK', aliases: ['NIFTYBANK', 'BANKNIFTY'] }
};

export interface MStockIndexInstrumentCandidate {
  token: string;
  symbol: string;
  name: string;
  expiry?: string;
  strike?: number;
  instrumentType: string;
  exchange: string;
}

export function findMStockIndexInstrument<T extends MStockIndexInstrumentCandidate>(
  records: readonly T[],
  indexKey: string
): T | null {
  if (!Object.hasOwn(MSTOCK_INDEX_INSTRUMENTS, indexKey)) return null;
  const definition = MSTOCK_INDEX_INSTRUMENTS[indexKey as MStockIndexInstrumentKey];
  const aliases = new Set(definition.aliases.map(alias => alias.replace(/[^A-Z0-9]/gi, '').toUpperCase()));
  const indexTypes = new Set(['EQ', 'INDEX', 'INDICES', 'IDX', 'INDX', 'AMXIDX']);
  const matches = records.filter(record => {
    const instrumentType = String(record.instrumentType || '').trim().toUpperCase();
    const strike = Number(record.strike || 0);
    const normalizedSymbol = String(record.symbol || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
    const normalizedName = String(record.name || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
    return record.exchange.toUpperCase() === 'NSE' &&
      /^\d{1,12}$/.test(record.token) &&
      indexTypes.has(instrumentType) &&
      !String(record.expiry || '').trim() &&
      Number.isFinite(strike) && strike === 0 &&
      (aliases.has(normalizedSymbol) || aliases.has(normalizedName));
  });
  matches.sort((a, b) => {
    const aExactSymbol = aliases.has(a.symbol.replace(/[^A-Z0-9]/gi, '').toUpperCase()) ? 0 : 1;
    const bExactSymbol = aliases.has(b.symbol.replace(/[^A-Z0-9]/gi, '').toUpperCase()) ? 0 : 1;
    return aExactSymbol - bExactSymbol || a.token.localeCompare(b.token);
  });
  return matches[0] || null;
}

export interface MStockDataDownloadInput {
  operation: MStockDataDownloadOperation;
  exchange: MStockDataDownloadExchange;
  instrumentToken: string;
  interval?: string;
  fromDate?: string;
  toDate?: string;
  quoteMode?: string;
}

export interface MStockDataDownloadRequest {
  method: 'GET' | 'POST';
  path: string;
  parameters: Record<string, unknown>;
}

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function getInclusiveDateRangeDays(fromDate: string, toDate: string): number {
  return Math.floor((Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86_400_000) + 1;
}

export function validateMStockDataDownloadInput(input: unknown, latestAllowedDate: string): string | null {
  if (!input || typeof input !== 'object') return 'A data request is required.';
  const request = input as Partial<MStockDataDownloadInput>;
  if (!['intraday', 'historical', 'quote'].includes(String(request.operation))) return 'Choose a supported MStock data endpoint.';
  if (request.exchange !== 'NSE' && request.exchange !== 'NFO') return 'Choose NSE or NFO as the exchange.';
  if (typeof request.instrumentToken !== 'string' || !/^\d{1,12}$/.test(request.instrumentToken)) {
    return 'Choose a valid instrument from the MStock instrument search results.';
  }

  if (request.operation === 'quote') {
    return request.quoteMode === 'LTP' || request.quoteMode === 'OHLC'
      ? null
      : 'Choose LTP or OHLC quote mode.';
  }

  const allowedIntervals = request.operation === 'intraday'
    ? MSTOCK_DOWNLOADER_INTERVALS.intraday.map(item => item.value)
    : MSTOCK_DOWNLOADER_INTERVALS.historical.map(item => item.value);
  if (!allowedIntervals.some(value => value === request.interval)) return 'Choose a supported candle interval.';
  if (request.operation === 'intraday') return null;

  const fromDate = String(request.fromDate || '');
  const toDate = String(request.toDate || '');
  if (!isValidDate(fromDate) || !isValidDate(toDate)) return 'Enter valid historical start and end dates in YYYY-MM-DD format.';
  if (fromDate > toDate) return 'Historical start date must not be later than the end date.';
  if (!isValidDate(latestAllowedDate) || toDate > latestAllowedDate) {
    return `Historical dates must be on or before ${latestAllowedDate}.`;
  }
  const rangeDays = getInclusiveDateRangeDays(fromDate, toDate);
  const maximumDays = request.interval === 'ONE_DAY' ? 366 : 31;
  if (rangeDays > maximumDays) {
    return `Limit this ${request.interval === 'ONE_DAY' ? 'daily' : 'intraday'} request to ${maximumDays} calendar days or fewer.`;
  }
  return null;
}

export function buildMStockDataDownloadRequest(
  input: MStockDataDownloadInput
): MStockDataDownloadRequest {
  if (input.operation === 'intraday') {
    if (input.interval !== 'ONE_MINUTE' && input.interval !== 'FIVE_MINUTE') {
      throw new Error('Unsupported MStock intraday candle interval.');
    }
    return buildMStockTypeBIntradayRequest(input.exchange, input.instrumentToken, input.interval);
  }

  if (input.operation === 'historical') {
    if (
      !MSTOCK_DOWNLOADER_INTERVALS.historical.some(item => item.value === input.interval) ||
      !input.fromDate || !input.toDate
    ) throw new Error('Historical candle parameters are incomplete or unsupported.');
    return buildMStockTypeBHistoricalRequest(
      input.exchange,
      input.instrumentToken,
      input.interval as MStockTypeBHistoricalInterval,
      input.fromDate,
      input.toDate
    );
  }

  if (input.quoteMode !== 'LTP' && input.quoteMode !== 'OHLC') throw new Error('Unsupported MStock quote mode.');
  return buildMStockTypeBQuoteRequest(input.quoteMode, input.exchange, [input.instrumentToken]);
}

export const NIFTY_50_CONSTITUENTS: readonly string[] = [
  'RELIANCE', 'TCS', 'HDFCBANK', 'ICICIBANK', 'HINDUNILVR', 'INFY', 'ITC', 'SBIN',
  'BHARTIARTL', 'KOTAKBANK', 'LT', 'AXISBANK', 'BAJFINANCE', 'ASIANPAINT', 'MARUTI',
  'SUNPHARMA', 'TITAN', 'ULTRACEMCO', 'NESTLEIND', 'WIPRO', 'POWERGRID', 'NTPC',
  'TECHM', 'TATAMOTORS', 'BAJAJFINSV', 'HCLTECH', 'ADANIENT', 'ADANIPORTS',
  'COALINDIA', 'GRASIM', 'JSWSTEEL', 'HINDALCO', 'INDUSINDBK', 'CIPLA', 'DRREDDY',
  'EICHERMOT', 'BRITANNIA', 'APOLLOHOSP', 'DIVISLAB', 'HDFCLIFE', 'SBILIFE',
  'HEROMOTOCO', 'BPCL', 'ONGC', 'TATASTEEL', 'BAJAJ-AUTO', 'M&M', 'TRENT',
  'SHRIRAMFIN', 'BEL'
];

export const BANKNIFTY_CONSTITUENTS: readonly string[] = [
  'HDFCBANK', 'ICICIBANK', 'SBIN', 'KOTAKBANK', 'AXISBANK', 'INDUSINDBK',
  'BANKBARODA', 'PNB', 'CANBK', 'AUBANK', 'FEDERALBNK', 'IDFCFIRSTB'
];

export const SENSEX_30_CONSTITUENTS: readonly string[] = [
  'RELIANCE', 'HDFCBANK', 'BHARTIARTL', 'TCS', 'ICICIBANK', 'SBIN', 'INFY',
  'BAJFINANCE', 'HINDUNILVR', 'ITC', 'LT', 'HCLTECH', 'KOTAKBANK', 'SUNPHARMA',
  'M&M', 'MARUTI', 'AXISBANK', 'TITAN', 'ULTRACEMCO', 'NTPC', 'TATASTEEL',
  'BAJAJFINSV', 'POWERGRID', 'ADANIPORTS', 'BEL', 'ASIANPAINT', 'TECHM',
  'TRENT', 'ETERNAL', 'INDIGO'
];

export type MStockIndexBasketKey = 'NIFTY50' | 'BANKNIFTY' | 'SENSEX';

export interface MStockIndexBasketDefinition {
  key: MStockIndexBasketKey;
  label: string;
  description: string;
  exchange: 'NSE';
  symbols: readonly string[];
}

export const MSTOCK_INDEX_BASKETS: Record<MStockIndexBasketKey, MStockIndexBasketDefinition> = {
  NIFTY50: {
    key: 'NIFTY50',
    label: 'NIFTY 50',
    description: 'All 50 Nifty underlying equities (NSE)',
    exchange: 'NSE',
    symbols: NIFTY_50_CONSTITUENTS
  },
  BANKNIFTY: {
    key: 'BANKNIFTY',
    label: 'BANKNIFTY',
    description: '12 Nifty Bank underlying banking equities (NSE)',
    exchange: 'NSE',
    symbols: BANKNIFTY_CONSTITUENTS
  },
  SENSEX: {
    key: 'SENSEX',
    label: 'SENSEX 30',
    description: '30 BSE Sensex constituent equities (NSE ScripMaster)',
    exchange: 'NSE',
    symbols: SENSEX_30_CONSTITUENTS
  }
};

export interface MStockBulkIndexDownloadInput {
  indexKey: MStockIndexBasketKey;
  operation: 'intraday' | 'historical';
  interval?: 'ONE_MINUTE' | 'ONE_DAY';
  fromDate?: string;
  toDate?: string;
}

export type MStockBulkPersistenceTable = 'RAW_MSTOCK_OHLC' | 'RAW_MSTOCK_CANDLES';

export function getMStockBulkPersistenceTable(interval: 'ONE_MINUTE' | 'ONE_DAY'): MStockBulkPersistenceTable {
  return interval === 'ONE_DAY' ? 'RAW_MSTOCK_OHLC' : 'RAW_MSTOCK_CANDLES';
}

export type MStockBulkPersistenceStatus = 'SUCCESS' | 'PARTIAL' | 'FAILED';

export function getMStockBulkPersistenceStatus(
  rowsAffected: number,
  rowsVerified: number,
  errorCount: number
): MStockBulkPersistenceStatus {
  if (rowsVerified <= 0) return 'FAILED';
  if (rowsVerified !== rowsAffected || errorCount > 0) return 'PARTIAL';
  return 'SUCCESS';
}

export function getMStockRateLimitDelayMs(
  retryAfter: string | undefined,
  retryIndex: number,
  now = Date.now()
): number {
  const maxBackoffMs = 30_000;
  const retryAfterValue = String(retryAfter || '').trim();
  if (retryAfterValue) {
    const retryAfterSeconds = Number(retryAfterValue);
    if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0) {
      return Math.ceil(Math.min(retryAfterSeconds, Number.MAX_SAFE_INTEGER / 1000) * 1000);
    }
    const retryAfterDate = Date.parse(retryAfterValue);
    if (Number.isFinite(retryAfterDate)) {
      return Math.max(0, retryAfterDate - now);
    }
  }
  return Math.min(1000 * (2 ** Math.max(0, retryIndex)), maxBackoffMs);
}

export const MSTOCK_DATA_API_REQUESTS_PER_SECOND = 1;
export const MSTOCK_QUOTE_API_REQUESTS_PER_SECOND = 20;
export const MSTOCK_DATA_API_REQUEST_INTERVAL_MS = 1000 / MSTOCK_DATA_API_REQUESTS_PER_SECOND;
export const MSTOCK_QUOTE_API_REQUEST_INTERVAL_MS = 1000 / MSTOCK_QUOTE_API_REQUESTS_PER_SECOND;

export function getMStockRequestPacingIntervalMs(pathname: string): number {
  const normalizedPath = pathname.toLowerCase();
  if (/\/instruments\/quote(?:\/|$)/.test(normalizedPath)) return MSTOCK_QUOTE_API_REQUEST_INTERVAL_MS;
  if (/\/instruments\//.test(normalizedPath) || /\/getoptionchain(?:master)?(?:\/|$)/.test(normalizedPath)) {
    return MSTOCK_DATA_API_REQUEST_INTERVAL_MS;
  }
  return 0;
}

export function createMStockRequestPacer(
  intervalMs = MSTOCK_DATA_API_REQUEST_INTERVAL_MS,
  wait: (delayMs: number) => Promise<void> = delayMs => new Promise(resolve => setTimeout(resolve, delayMs)),
  now: () => number = Date.now
): () => Promise<void> {
  const minimumIntervalMs = Math.max(0, Number.isFinite(intervalMs) ? intervalMs : 0);
  let lastRequestAt: number | null = null;
  let queue = Promise.resolve();

  return () => {
    const requestSlot = queue.then(async () => {
      if (lastRequestAt !== null) {
        const remainingDelayMs = minimumIntervalMs - (now() - lastRequestAt);
        if (remainingDelayMs > 0) await wait(remainingDelayMs);
      }
      lastRequestAt = now();
    });
    queue = requestSlot.catch(() => undefined);
    return requestSlot;
  };
}

function waitForRetryDelay(delayMs: number): Promise<void> {
  const maxTimeoutMs = 2_147_483_647;
  return new Promise(resolve => {
    const waitChunk = (remainingMs: number) => {
      setTimeout(() => {
        if (remainingMs > maxTimeoutMs) waitChunk(remainingMs - maxTimeoutMs);
        else resolve();
      }, Math.min(remainingMs, maxTimeoutMs));
    };
    waitChunk(Math.max(0, delayMs));
  });
}

export async function retryMStockRateLimitedRequest<T extends {
  status: number;
  retryAfter?: string;
}>(
  request: () => Promise<T>,
  wait: (delayMs: number) => Promise<void> = waitForRetryDelay,
  maxRetries = 3
): Promise<T> {
  const retryLimit = Math.max(0, Math.floor(maxRetries));
  for (let retryIndex = 0; ; retryIndex += 1) {
    const response = await request();
    if (response.status !== 429 || retryIndex >= retryLimit) return response;
    await wait(getMStockRateLimitDelayMs(response.retryAfter, retryIndex));
  }
}

export function normalizeMStockBulkPersistenceResponse<T extends {
  ok: boolean;
  targetTable?: string;
  rowsWritten?: number;
  error?: string;
}>(response: T, expectedTable: MStockBulkPersistenceTable): T {
  if (!response.ok) return response;

  const rowsWritten = Number(response.rowsWritten || 0);
  const reportedTable = response.targetTable?.toUpperCase() || expectedTable;
  if (reportedTable !== expectedTable) {
    return {
      ...response,
      ok: false,
      error: `The server reported success but confirmed ${rowsWritten.toLocaleString()} rows for ${reportedTable}; expected ${expectedTable}.`
    };
  }
  if (!Number.isFinite(rowsWritten) || rowsWritten <= 0) {
    return {
      ...response,
      ok: false,
      error: `The server reported success but confirmed 0 rows in ${expectedTable}.`
    };
  }

  return response;
}

export function normalizeMStockBulkCandleRow(
  row: unknown,
  interval: 'ONE_MINUTE' | 'ONE_DAY'
): unknown {
  if (interval !== 'ONE_DAY') return row;
  if (Array.isArray(row)) return row.slice(0, 5);
  if (!row || typeof row !== 'object') return row;
  const candle = row as Record<string, unknown>;
  return [candle.timestamp ?? candle.time ?? candle.date, candle.open, candle.high, candle.low, candle.close];
}

export function validateMStockBulkIndexDownloadInput(
  input: unknown,
  latestAllowedDate: string
): string | null {
  if (!input || typeof input !== 'object') return 'A bulk index download request is required.';
  const request = input as Partial<MStockBulkIndexDownloadInput>;
  const indexKey = String(request.indexKey || '').toUpperCase();
  if (indexKey !== 'NIFTY50' && indexKey !== 'BANKNIFTY' && indexKey !== 'SENSEX') {
    return 'Choose NIFTY50, BANKNIFTY, or SENSEX.';
  }
  if (request.operation !== 'intraday' && request.operation !== 'historical') {
    return 'Choose intraday (today) or historical (date range) for the constituent download.';
  }
  const interval = request.interval || 'ONE_MINUTE';
  if (interval !== 'ONE_MINUTE' && interval !== 'ONE_DAY') {
    return 'Choose 1-minute or daily OHLC history.';
  }
  if (request.operation === 'intraday') {
    return interval === 'ONE_MINUTE' ? null : 'Intraday constituent downloads support 1-minute data only.';
  }

  const fromDate = String(request.fromDate || '');
  const toDate = String(request.toDate || '');
  if (!isValidDate(fromDate) || !isValidDate(toDate)) {
    return 'Enter valid historical start and end dates in YYYY-MM-DD format.';
  }
  if (fromDate > toDate) return 'Historical start date must not be later than the end date.';
  if (!isValidDate(latestAllowedDate) || toDate > latestAllowedDate) {
    return `Historical dates must be on or before ${latestAllowedDate}.`;
  }
  const rangeDays = getInclusiveDateRangeDays(fromDate, toDate);
  const maxRangeDays = interval === 'ONE_DAY' ? 366 : 31;
  if (rangeDays > maxRangeDays) {
    return `Limit bulk ${interval === 'ONE_DAY' ? 'daily OHLC' : '1-minute'} historical downloads to ${maxRangeDays} calendar days or fewer.`;
  }
  return null;
}