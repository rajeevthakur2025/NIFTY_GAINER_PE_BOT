const MSTOCK_TYPE_B_EXCHANGE_CODES = {
  NSE: '1',
  NFO: '2',
  CDS: '3',
  BSE: '4',
  BFO: '5'
} as const;

export type MStockTypeBExchange = keyof typeof MSTOCK_TYPE_B_EXCHANGE_CODES;
export type MStockTypeBIntradayInterval = 'ONE_MINUTE' | 'FIVE_MINUTE';
export type MStockTypeBHistoricalInterval = 'ONE_MINUTE' | 'FIVE_MINUTE' | 'ONE_DAY';
export type MStockTypeBQuoteMode = 'LTP' | 'OHLC';

export function getMStockTypeBExchangeCode(exchange: string): string {
  const normalizedExchange = exchange.trim().toUpperCase();
  if (!Object.hasOwn(MSTOCK_TYPE_B_EXCHANGE_CODES, normalizedExchange)) {
    throw new Error(`Unsupported MStock Type B exchange: ${exchange}`);
  }
  return MSTOCK_TYPE_B_EXCHANGE_CODES[normalizedExchange as MStockTypeBExchange];
}

export function getMStockTypeBHistoricalExchangeName(exchange: string): MStockTypeBExchange {
  const normalizedExchange = exchange.trim().toUpperCase();
  if (!Object.hasOwn(MSTOCK_TYPE_B_EXCHANGE_CODES, normalizedExchange)) {
    throw new Error(`Unsupported MStock Type B exchange: ${exchange}`);
  }
  return normalizedExchange as MStockTypeBExchange;
}

export function formatMStockHistoricalDateTime(value: string, defaultTime: '09:15' | '15:30'): string {
  const trimmed = String(value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed} ${defaultTime}`;
  }
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::\d{2})?$/);
  if (match) {
    return `${match[1]} ${match[2]}`;
  }
  throw new Error(`Invalid MStock historical date/time "${value}". Expected YYYY-MM-DD or YYYY-MM-DD HH:MM.`);
}

export function buildMStockTypeBIntradayRequest(
  exchange: string,
  symboltoken: string,
  interval: MStockTypeBIntradayInterval = 'ONE_MINUTE'
) {
  return {
    method: 'POST' as const,
    path: '/openapi/typeb/instruments/intraday' as const,
    parameters: {
      exchange: getMStockTypeBExchangeCode(exchange),
      symboltoken: String(symboltoken).trim(),
      interval
    }
  };
}

export function buildMStockTypeBHistoricalRequest(
  exchange: string,
  symboltoken: string,
  interval: MStockTypeBHistoricalInterval,
  fromDateOrDateTime: string,
  toDateOrDateTime: string
) {
  return {
    method: 'POST' as const,
    path: '/openapi/typeb/instruments/historical' as const,
    parameters: {
      exchange: getMStockTypeBHistoricalExchangeName(exchange),
      symboltoken: String(symboltoken).trim(),
      interval,
      fromdate: formatMStockHistoricalDateTime(fromDateOrDateTime, '09:15'),
      todate: formatMStockHistoricalDateTime(toDateOrDateTime, '15:30')
    }
  };
}

export function buildMStockTypeBQuoteRequest(
  mode: MStockTypeBQuoteMode,
  exchange: string,
  tokens: string[]
) {
  const exchangeName = getMStockTypeBHistoricalExchangeName(exchange);
  return {
    method: 'POST' as const,
    path: '/openapi/typeb/instruments/quote' as const,
    parameters: {
      mode,
      exchangeTokens: {
        [exchangeName]: tokens.map(token => String(token).trim()).filter(Boolean)
      }
    }
  };
}