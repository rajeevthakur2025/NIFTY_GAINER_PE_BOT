import { getMStockTypeBExchangeCode } from './mstockExchange.ts';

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
    return {
      method: 'POST',
      path: '/openapi/typeb/instruments/intraday',
      parameters: {
        exchange: getMStockTypeBExchangeCode(input.exchange),
        symboltoken: input.instrumentToken,
        interval: input.interval
      }
    };
  }

  if (input.operation === 'historical') {
    if (
      !MSTOCK_DOWNLOADER_INTERVALS.historical.some(item => item.value === input.interval) ||
      !input.fromDate || !input.toDate
    ) throw new Error('Historical candle parameters are incomplete or unsupported.');
    return {
      method: 'POST',
      path: '/openapi/typeb/instruments/historical',
      parameters: {
        exchange: input.exchange,
        symboltoken: input.instrumentToken,
        interval: input.interval,
        fromdate: `${input.fromDate} 09:15`,
        todate: `${input.toDate} 15:30`
      }
    };
  }

  if (input.quoteMode !== 'LTP' && input.quoteMode !== 'OHLC') throw new Error('Unsupported MStock quote mode.');
  return {
    method: 'POST',
    path: '/openapi/typeb/instruments/quote',
    parameters: {
      mode: input.quoteMode,
      exchangeTokens: { [input.exchange]: [input.instrumentToken] }
    }
  };
}