import assert from 'node:assert/strict';
import test from 'node:test';
import { API_TESTER_ENDPOINTS, validateApiTesterRequest } from '../src/utils/apiTester';

const origin = 'http://localhost:3000';

test('every API Tester preset describes its expected response contents', () => {
  assert.ok(API_TESTER_ENDPOINTS.length > 0);
  for (const endpoint of API_TESTER_ENDPOINTS) {
    assert.ok(endpoint.responseDescription.trim(), `${endpoint.path} should describe its response`);
  }
});

test('allows an approved same-origin GET with query parameters', () => {
  const request = validateApiTesterRequest('/api/db/candles?symbol=RELIANCE&limit=5', 'GET', origin);
  assert.equal(request.url.origin, origin);
  assert.equal(request.url.pathname, '/api/db/candles');
  assert.equal(request.url.searchParams.get('symbol'), 'RELIANCE');
  assert.equal(request.method, 'GET');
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

test('rejects unlisted mutation and order endpoints', () => {
  assert.throws(() => validateApiTesterRequest('/api/mstock/live-pe-trades/entry', 'POST', origin), /safe endpoint list/);
  assert.throws(() => validateApiTesterRequest('/api/db/sync-cache', 'POST', origin), /safe endpoint list/);
});

test('rejects methods that are not enabled for an approved endpoint', () => {
  assert.throws(() => validateApiTesterRequest('/api/mstock/status', 'POST', origin), /POST is not enabled/);
  assert.throws(() => validateApiTesterRequest('/api/db/stats', 'DELETE', origin), /Only GET and POST/);
});

test('rejects fragments, credentials, and unknown routes', () => {
  assert.throws(() => validateApiTesterRequest('/api/mstock/status#fragment', 'GET', origin), /credentials or fragments/);
  assert.throws(() => validateApiTesterRequest('/api/unknown', 'GET', origin), /safe endpoint list/);
});