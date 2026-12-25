import assert from 'node:assert/strict';
import test from 'node:test';
import { API_TESTER_ENDPOINTS, validateApiTesterRequest } from '../src/utils/apiTester';

const origin = 'http://localhost:3000';

test('API Tester contains only MStock-backed presets with response descriptions', () => {
  assert.ok(API_TESTER_ENDPOINTS.length > 0);
  for (const endpoint of API_TESTER_ENDPOINTS) {
    assert.ok(endpoint.path.startsWith('/api/mstock/'), `${endpoint.path} should be MStock-specific`);
    assert.ok(endpoint.responseDescription.trim(), `${endpoint.path} should describe its response`);
  }
});

test('allows an approved same-origin MStock GET with query parameters', () => {
  const request = validateApiTesterRequest('/api/mstock/data-downloader/instruments?exchange=NSE&query=RELIANCE', 'GET', origin);
  assert.equal(request.url.origin, origin);
  assert.equal(request.url.pathname, '/api/mstock/data-downloader/instruments');
  assert.equal(request.url.searchParams.get('query'), 'RELIANCE');
  assert.equal(request.method, 'GET');
});

test('allows Market Movers gainers and losers as read-only MStock requests', () => {
  const gainers = validateApiTesterRequest('/api/mstock/market-movers?exchange=NSE&securityIdCode=8&direction=G', 'GET', origin);
  const losers = validateApiTesterRequest('/api/mstock/market-movers?exchange=NSE&securityIdCode=8&direction=L', 'GET', origin);

  assert.equal(gainers.url.searchParams.get('direction'), 'G');
  assert.equal(losers.url.searchParams.get('direction'), 'L');
});

test('allows read-only option expiry, option chain, and live candle presets', () => {
  assert.equal(validateApiTesterRequest(
    '/api/mstock/option-chain/expiries?token=2885&symbol=RELIANCE-EQ&name=RELIANCE',
    'GET',
    origin
  ).method, 'GET');
  assert.equal(validateApiTesterRequest('/api/mstock/option-chain', 'POST', origin).method, 'POST');
  assert.equal(validateApiTesterRequest('/api/mstock/live-candles?symbol=RELIANCE', 'GET', origin).method, 'GET');
});

test('allows the explicitly listed read-only MStock data POST', () => {
  const request = validateApiTesterRequest('/api/mstock/data-downloader/request', 'POST', origin);
  assert.equal(request.method, 'POST');
});

test('allows Index Constituents daily OHLC and keeps it POST-only', () => {
  const endpoint = API_TESTER_ENDPOINTS.find(item => item.path === '/api/mstock/data-downloader/bulk-index');
  assert.ok(endpoint);
  assert.deepEqual(JSON.parse(endpoint.exampleBody || '{}'), {
    indexKey: 'NIFTY50',
    operation: 'historical',
    interval: 'ONE_DAY',
    fromDate: '2026-12-01',
    toDate: '2026-12-16'
  });
  assert.match(endpoint.responseDescription, /does not persist to OCI/);
  assert.equal(validateApiTesterRequest(endpoint.exampleUrl, 'POST', origin).method, 'POST');
  assert.throws(() => validateApiTesterRequest(endpoint.exampleUrl, 'GET', origin), /GET is not enabled/);
});

test('rejects absolute URLs and protocol-relative URLs', () => {
  assert.throws(() => validateApiTesterRequest('https://example.com/api/mstock/status', 'GET', origin), /relative \/api\//);
  assert.throws(() => validateApiTesterRequest('//example.com/api/mstock/status', 'GET', origin), /relative \/api\//);
});

test('rejects non-MStock app, OCI, and order endpoints', () => {
  assert.throws(() => validateApiTesterRequest('/api/mstock/status', 'GET', origin), /safe endpoint list/);
  assert.throws(() => validateApiTesterRequest('/api/db/candles?symbol=RELIANCE', 'GET', origin), /safe endpoint list/);
  assert.throws(() => validateApiTesterRequest('/api/breakout/data-status', 'GET', origin), /safe endpoint list/);
  assert.throws(() => validateApiTesterRequest('/api/mstock/live-pe-trades/entry', 'POST', origin), /safe endpoint list/);
  assert.throws(() => validateApiTesterRequest('/api/mstock/market-movers', 'POST', origin), /POST is not enabled/);
  assert.throws(() => validateApiTesterRequest('/api/db/sync-cache', 'POST', origin), /safe endpoint list/);
});

test('rejects methods that are not enabled for an approved endpoint', () => {
  assert.throws(() => validateApiTesterRequest('/api/mstock/data-downloader/instruments', 'POST', origin), /POST is not enabled/);
  assert.throws(() => validateApiTesterRequest('/api/db/stats', 'DELETE', origin), /Only GET and POST/);
});

test('rejects fragments, credentials, and unknown routes', () => {
  assert.throws(() => validateApiTesterRequest('/api/mstock/data-downloader/request#fragment', 'GET', origin), /credentials or fragments/);
  assert.throws(() => validateApiTesterRequest('/api/unknown', 'GET', origin), /safe endpoint list/);
});