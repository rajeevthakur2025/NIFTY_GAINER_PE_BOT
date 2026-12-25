import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  assertLiveTradingMStockUrl,
  assertMStockAuthenticationUrl,
  assertReadOnlyMStockUrl,
  MSTOCK_BASE_URL,
  MSTOCK_MARKET_MOVERS_BASE_URL
} from '../src/utils/mstockEndpointPolicy.ts';

describe('MStock outbound endpoint policy', () => {
  it('allows read-only Type A historical market-data paths', () => {
    const url = assertReadOnlyMStockUrl(`${MSTOCK_BASE_URL}/openapi/typea/instruments/historical/NSE/123/day?from=2026-12-01&to=2026-12-23`);
    assert.equal(url.pathname, '/openapi/typea/instruments/historical/NSE/123/day');
  });

  it('keeps authentication URLs out of the read-only market-data allowlist', () => {
    assert.throws(
      () => assertReadOnlyMStockUrl(`${MSTOCK_BASE_URL}/openapi/typeb/connect/login`),
      /outside approved MStock read-only API endpoints/
    );
    assert.throws(
      () => assertReadOnlyMStockUrl(`${MSTOCK_BASE_URL}/openapi/typeb/session/verifytotp`),
      /outside approved MStock read-only API endpoints/
    );
  });

  it('allows only POST requests to exact MStock login and TOTP verification paths', () => {
    assert.equal(
      assertMStockAuthenticationUrl(`${MSTOCK_BASE_URL}/openapi/typeb/connect/login`, 'POST').pathname,
      '/openapi/typeb/connect/login'
    );
    assert.equal(
      assertMStockAuthenticationUrl(`${MSTOCK_BASE_URL}/openapi/typea/session/verifytotp`, 'POST').pathname,
      '/openapi/typea/session/verifytotp'
    );
    assert.throws(
      () => assertMStockAuthenticationUrl(`${MSTOCK_BASE_URL}/openapi/typeb/connect/login`, 'GET'),
      /Blocked MStock authentication endpoint/
    );
    assert.throws(
      () => assertMStockAuthenticationUrl(`${MSTOCK_BASE_URL}/openapi/typeb/instruments/historical`, 'POST'),
      /Blocked MStock authentication endpoint/
    );
  });

  it('allows the market-movers endpoint but rejects order paths from read-only requests', () => {
    assert.equal(
      assertReadOnlyMStockUrl(`${MSTOCK_MARKET_MOVERS_BASE_URL}/openapi/typea/losergainer`).pathname,
      '/openapi/typea/losergainer'
    );
    assert.throws(
      () => assertReadOnlyMStockUrl(`${MSTOCK_BASE_URL}/openapi/typeb/orders`),
      /outside approved MStock read-only API endpoints/
    );
  });

  it('keeps live-order URLs behind the enablement gate and exact Type B routes', () => {
    assert.throws(
      () => assertLiveTradingMStockUrl(`${MSTOCK_BASE_URL}/openapi/typeb/orders/regular`, 'POST', false),
      /LIVE TRADING DISABLED/
    );
    assert.equal(
      assertLiveTradingMStockUrl(`${MSTOCK_BASE_URL}/openapi/typeb/orders/regular`, 'POST', true).pathname,
      '/openapi/typeb/orders/regular'
    );
    assert.throws(
      () => assertLiveTradingMStockUrl(`${MSTOCK_BASE_URL}/openapi/typeb/instruments/historical`, 'POST', true),
      /Blocked live MStock endpoint/
    );
  });
});