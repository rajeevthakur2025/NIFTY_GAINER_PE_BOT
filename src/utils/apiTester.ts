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

const optionChainExample = JSON.stringify({
  underlying: {
    token: '2885',
    symbol: 'RELIANCE-EQ',
    name: 'RELIANCE',
    exchange: 'NSE'
  },
  expiryEpoch: 0
}, null, 2);

export const API_TESTER_ENDPOINTS: readonly ApiTesterEndpoint[] = [
  {
    path: '/api/mstock/data-downloader/request',
    label: 'MStock data request',
    description: 'Requests a quote or candles from MStock; this endpoint does not place orders or persist data.',
    responseDescription: 'Returns operation status, source/time, instrument details, request parameters, and MStock HTTP status; the response field contains the provider quote or candle payload. Historical candles may also include previous-close lookup details.',
    backendDestination: 'App server -> MStock API for the requested quote or candles.',
    methods: ['POST'],
    exampleUrl: '/api/mstock/data-downloader/request',
    exampleBody: quoteExample
  },
  {
    path: '/api/mstock/data-downloader/instruments',
    label: 'MStock instrument search',
    description: 'Searches the instrument master; requires an authenticated MStock session.',
    responseDescription: 'Returns the ScripMaster source/date, result count, and matching instruments with token, symbol, name, exchange, lot size, expiry, strike, and type.',
    backendDestination: 'App server -> MStock ScripMaster; cached data may be used.',
    methods: ['GET'],
    exampleUrl: '/api/mstock/data-downloader/instruments?exchange=NSE&query=RELIANCE'
  },
  {
    path: '/api/mstock/market-movers',
    label: 'MStock market gainers / losers',
    description: 'Loads provider-ranked gainers or losers for a supported NSE/BSE index. Set direction=G for gainers or direction=L for losers.',
    responseDescription: 'Returns the selected exchange, index code, direction, received time, and provider-ranked market-mover records. The F&O Scanner separately uses the NSE All-stocks losers list for live selection; coverage may omit eligible stocks. NIFTY selection is unchanged.',
    backendDestination: 'App server -> MStock market movers API; read-only market data.',
    methods: ['GET'],
    exampleUrl: '/api/mstock/market-movers?exchange=NSE&securityIdCode=8&direction=G'
  },
  {
    path: '/api/mstock/option-chain/expiries',
    label: 'MStock option expiries',
    description: 'Looks up listed option expiries for an NSE stock or index using its current MStock instrument details.',
    responseDescription: 'Returns the resolved underlying instrument and its available expiry dates with provider epoch values.',
    backendDestination: 'App server -> MStock ScripMaster and Type B option-chain master; read-only market data.',
    methods: ['GET'],
    exampleUrl: '/api/mstock/option-chain/expiries?token=2885&symbol=RELIANCE-EQ&name=RELIANCE-EQ'
  },
  {
    path: '/api/mstock/option-chain',
    label: 'MStock option chain',
    description: 'Loads a read-only option-chain snapshot. Replace expiryEpoch with an epoch returned by the option-expiries preset.',
    responseDescription: 'Returns the selected underlying and expiry, spot price, provider status, and nearby call/put strikes with available quote fields.',
    backendDestination: 'App server -> MStock Type B option-chain and quote APIs; read-only market data.',
    methods: ['POST'],
    exampleUrl: '/api/mstock/option-chain',
    exampleBody: optionChainExample,
    timeoutMs: 30_000
  },
  {
    path: '/api/mstock/live-candles',
    label: 'MStock live stock / PE candles',
    description: 'Loads today’s validated one-minute candles for a stock and its nearest ATM PE when available.',
    responseDescription: 'Returns the market date, underlying token, stock candles, opening-candle status, and selected ATM PE details/candles.',
    backendDestination: 'App server -> MStock current-session candle, ScripMaster, and quote APIs; read-only market data.',
    methods: ['GET'],
    exampleUrl: '/api/mstock/live-candles?symbol=RELIANCE',
    timeoutMs: 30_000
  },
  {
    path: '/api/mstock/data-downloader/bulk-index',
    label: 'MStock index constituent OHLC',
    description: 'Downloads historical OHLC data for each constituent of NIFTY 50, BANKNIFTY, or SENSEX; requires an authenticated MStock Type B session.',
    responseDescription: 'Returns index and date-range metadata, requested/succeeded/failed symbol counts, total candle rows, and a stocks array with each constituent’s symbol, token, status, timestamps, candle count, and OHLC rows. Daily ONE_DAY rows contain date, Open, High, Low, and Close only; this endpoint does not persist to OCI.',
    backendDestination: 'App server -> MStock ScripMaster and historical candle API; no OCI write.',
    methods: ['POST'],
    exampleUrl: '/api/mstock/data-downloader/bulk-index',
    exampleBody: dailyConstituentOhlcExample,
    timeoutMs: 120_000
  },
  {
    path: '/api/mstock/lot-sizes',
    label: 'MStock lot sizes',
    description: 'Reads the latest available MStock lot-size snapshot.',
    responseDescription: 'Returns availability, source/date/freshness metadata, the number of resolved symbols, and a symbol-to-lot-size map.',
    backendDestination: 'App cache/disk; may fetch the MStock ScripMaster if needed.',
    methods: ['GET'],
    exampleUrl: '/api/mstock/lot-sizes'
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