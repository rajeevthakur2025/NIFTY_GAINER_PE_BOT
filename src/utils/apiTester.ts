export type ApiTesterMethod = 'GET' | 'POST';

export interface ApiTesterEndpoint {
  path: string;
  label: string;
  description: string;
  responseDescription: string;
  backendDestination: string;
  methods: readonly ApiTesterMethod[];
  exampleUrl: string;
  exampleBody?: string;
  timeoutMs?: number;
}

const quoteExample = JSON.stringify({
  operation: 'quote',
  exchange: 'NSE',
  instrumentToken: '2885',
  quoteMode: 'LTP',
  symbol: 'RELIANCE',
  name: 'RELIANCE-EQ'
}, null, 2);

const dailyConstituentOhlcExample = JSON.stringify({
  indexKey: 'NIFTY50',
  operation: 'historical',
  interval: 'ONE_DAY',
  fromDate: '2026-12-01',
  toDate: '2026-12-16'
}, null, 2);

export const API_TESTER_ENDPOINTS: readonly ApiTesterEndpoint[] = [
  {
    path: '/api/mstock/status',
    label: 'MStock session status [APP]',
    description: 'Checks server configuration and current session status without exposing credentials.',
    responseDescription: 'Returns session authentication, API type, masked client code, environment configuration flags, and read-only/live-trading capability flags.',
    backendDestination: 'App server only; reports MStock session state without calling MStock.',
    methods: ['GET'],
    exampleUrl: '/api/mstock/status'
  },
  {
    path: '/api/breakout/data-status',
    label: 'Breakout data status [APP + MStock]',
    description: 'Reports the availability of the cached instrument master and universe mapping.',
    responseDescription: 'Returns universe and mapped-symbol counts, a sample of unmapped symbols, session status, and ScripMaster source/date/cache metadata.',
    backendDestination: 'App cache/disk; may fetch the MStock ScripMaster if needed.',
    methods: ['GET'],
    exampleUrl: '/api/breakout/data-status'
  },
  {
    path: '/api/breakout/paper-trades',
    label: 'Paper trades [APP]',
    description: 'Returns the current in-memory paper-trade list.',
    responseDescription: 'Returns the number of paper trades and the trades array, including each trade’s status, prices, quantity, and P&L fields.',
    backendDestination: 'App server memory only.',
    methods: ['GET'],
    exampleUrl: '/api/breakout/paper-trades'
  },
  {
    path: '/api/mstock/lot-sizes',
    label: 'MStock lot sizes [APP + MStock]',
    description: 'Reads the latest available MStock lot-size snapshot.',
    responseDescription: 'Returns availability, source/date/freshness metadata, the number of resolved symbols, and a symbol-to-lot-size map.',
    backendDestination: 'App cache/disk; may fetch the MStock ScripMaster if needed.',
    methods: ['GET'],
    exampleUrl: '/api/mstock/lot-sizes'
  },
  {
    path: '/api/db/stats',
    label: 'OCI raw table stats [APP + OCI]',
    description: 'Checks OCI connectivity and raw-table statistics.',
    responseDescription: 'Returns OCI configuration/connection status, raw-table readiness and row counts, date range, recent ingestion runs, and any error.',
    backendDestination: 'App server -> OCI Database.',
    methods: ['GET'],
    exampleUrl: '/api/db/stats'
  },
  {
    path: '/api/db/instruments',
    label: 'OCI instruments [APP + OCI]',
    description: 'Reads instruments from the raw instrument table.',
    responseDescription: 'Returns an instruments array matching the optional search/exchange filters and limit; each item contains stored instrument metadata.',
    backendDestination: 'App server -> OCI Database.',
    methods: ['GET'],
    exampleUrl: '/api/db/instruments?search=RELIANCE&limit=5'
  },
  {
    path: '/api/db/candles',
    label: 'OCI candles [APP + OCI]',
    description: 'Reads a limited candle sample from the raw candle table.',
    responseDescription: 'Returns a candles array matching the optional symbol, timeframe, date-range, and limit filters, with stored candle and instrument fields.',
    backendDestination: 'App server -> OCI Database.',
    methods: ['GET'],
    exampleUrl: '/api/db/candles?symbol=RELIANCE&timeframe=1M&limit=5'
  },
  {
    path: '/api/mstock/data-downloader/instruments',
    label: 'MStock instrument search [APP + MStock]',
    description: 'Searches the instrument master; requires an authenticated MStock session.',
    responseDescription: 'Returns the ScripMaster source/date, result count, and matching instruments with token, symbol, name, exchange, lot size, expiry, strike, and type.',
    backendDestination: 'App server -> MStock ScripMaster; cached data may be used.',
    methods: ['GET'],
    exampleUrl: '/api/mstock/data-downloader/instruments?exchange=NSE&query=RELIANCE'
  },
  {
    path: '/api/mstock/data-downloader/request',
    label: 'MStock data request [APP + MStock]',
    description: 'Requests a quote or candles from MStock; this endpoint does not place orders or persist data.',
    responseDescription: 'Returns operation status, source/time, instrument details, request parameters, and MStock HTTP status; the response field contains the provider quote or candle payload. Historical candles may also include previous-close lookup details.',
    backendDestination: 'App server -> MStock API for the requested quote or candles.',
    methods: ['POST'],
    exampleUrl: '/api/mstock/data-downloader/request',
    exampleBody: quoteExample
  },
  {
    path: '/api/mstock/data-downloader/bulk-index',
    label: 'Index constituent OHLC [APP + MStock]',
    description: 'Downloads historical OHLC data for each constituent of NIFTY 50, BANKNIFTY, or SENSEX; requires an authenticated MStock Type B session.',
    responseDescription: 'Returns index and date-range metadata, requested/succeeded/failed symbol counts, total candle rows, and a stocks array with each constituent’s symbol, token, status, timestamps, candle count, and OHLC rows. Daily ONE_DAY rows contain date, Open, High, Low, and Close only; this endpoint does not persist to OCI.',
    backendDestination: 'App server -> MStock ScripMaster and historical candle API; no OCI write.',
    methods: ['POST'],
    exampleUrl: '/api/mstock/data-downloader/bulk-index',
    exampleBody: dailyConstituentOhlcExample,
    timeoutMs: 120_000
  }
];

export function validateApiTesterRequest(
  input: string,
  method: string,
  baseOrigin: string
): { url: URL; method: ApiTesterMethod } {
  const trimmedInput = input.trim();
  if (!trimmedInput.startsWith('/api/') || trimmedInput.startsWith('//')) {
    throw new Error('Use a relative /api/ path from this application.');
  }

  if (method !== 'GET' && method !== 'POST') {
    throw new Error('Only GET and POST methods are supported.');
  }

  let url: URL;
  try {
    url = new URL(trimmedInput, baseOrigin);
  } catch {
    throw new Error('Enter a valid API path.');
  }

  if (url.origin !== new URL(baseOrigin).origin || url.username || url.password || url.hash) {
    throw new Error('Requests must stay on this application origin and cannot include credentials or fragments.');
  }

  const endpoint = API_TESTER_ENDPOINTS.find(candidate => candidate.path === url.pathname);
  if (!endpoint) {
    throw new Error('This endpoint is not in the tester’s safe endpoint list.');
  }

  if (!endpoint.methods.includes(method)) {
    throw new Error(`${method} is not enabled for this endpoint.`);
  }

  return { url, method };
}