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
  fromDate?: string;
  toDate?: string;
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
    return 'Choose intraday (today) or historical (date range) for 1-minute candle download.';
  }
  if (request.operation === 'intraday') return null;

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
  if (rangeDays > 31) {
    return 'Limit bulk 1-minute historical downloads to 31 calendar days or fewer.';
  }
  return null;
}