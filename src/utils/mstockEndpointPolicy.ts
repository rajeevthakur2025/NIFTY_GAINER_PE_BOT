export const MSTOCK_BASE_URL = 'https://api.mstock.trade';
export const MSTOCK_MARKET_MOVERS_BASE_URL = 'https://api.miraeassetmaps.in';

const ALLOWED_READONLY_PATH_PREFIXES = [
  '/openapi/typea/instruments/scriptmaster',
  '/openapi/typeb/instruments/OpenAPIScripMaster',
  '/openapi/typea/instruments/quote/',
  '/openapi/typeb/instruments/quote',
  '/openapi/typea/instruments/intraday/',
  '/openapi/typea/instruments/historical/',
  '/openapi/typeb/instruments/intraday',
  '/openapi/typeb/instruments/historical',
  '/openapi/typeb/getoptionchainmaster/',
  '/openapi/typeb/GetOptionChain/'
];

const ALLOWED_AUTHENTICATION_PATHS = [
  '/openapi/typea/connect/login',
  '/openapi/typeb/connect/login',
  '/openapi/typea/session/verifytotp',
  '/openapi/typeb/session/verifytotp'
];

export function assertReadOnlyMStockUrl(targetUrl: string): URL {
  const parsed = new URL(targetUrl);
  const isExistingApiAllowed = parsed.origin === MSTOCK_BASE_URL &&
    ALLOWED_READONLY_PATH_PREFIXES.some(prefix => parsed.pathname.startsWith(prefix));
  const isMarketMoversApiAllowed = parsed.origin === MSTOCK_MARKET_MOVERS_BASE_URL &&
    parsed.pathname === '/openapi/typea/losergainer';
  if (!isExistingApiAllowed && !isMarketMoversApiAllowed) {
    throw new Error('Blocked outbound request outside approved MStock read-only API endpoints.');
  }
  if (/order|place|cancel|modify|exit|basket|gtt|amo/i.test(parsed.pathname)) {
    throw new Error(`LIVE TRADING BLOCKED: Outbound path ${parsed.pathname} is not on the read-only market-data allowlist.`);
  }
  return parsed;
}

export function assertMStockAuthenticationUrl(targetUrl: string, method: string): URL {
  const parsed = new URL(targetUrl);
  if (method !== 'POST' || parsed.origin !== MSTOCK_BASE_URL || !ALLOWED_AUTHENTICATION_PATHS.includes(parsed.pathname)) {
    throw new Error(`Blocked MStock authentication endpoint ${method} ${parsed.pathname}.`);
  }
  return parsed;
}

export function assertLiveTradingMStockUrl(
  targetUrl: string,
  method: 'GET' | 'POST' | 'DELETE',
  liveTradingEnabled: boolean
): URL {
  if (!liveTradingEnabled) {
    throw new Error('LIVE TRADING DISABLED: Set MSTOCK_LIVE_TRADING_ENABLED=true on the server to enable strategy orders.');
  }
  const parsed = new URL(targetUrl);
  const allowed =
    parsed.origin === MSTOCK_BASE_URL &&
    ((method === 'GET' && parsed.pathname === '/openapi/typeb/orders') ||
      (method === 'POST' && parsed.pathname === '/openapi/typeb/orders/regular') ||
      (method === 'DELETE' && /^\/openapi\/typeb\/orders\/regular\/[A-Za-z0-9_-]+$/.test(parsed.pathname)));
  if (!allowed) {
    throw new Error(`Blocked live MStock endpoint ${method} ${parsed.pathname}.`);
  }
  return parsed;
}