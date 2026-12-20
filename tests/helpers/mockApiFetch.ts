import { MOCK_API_ENDPOINT_FIXTURES } from '../mockApiData.ts';
import type { MockApiFixture } from '../mockApiData.ts';

export function createMockApiFetch(
  fixtures: Readonly<Record<string, MockApiFixture>> = MOCK_API_ENDPOINT_FIXTURES
): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const requestUrl = typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
    const url = new URL(requestUrl, 'http://localhost');
    const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const fixture = fixtures[`${method} ${url.pathname}`];
    const response: MockApiFixture = fixture || {
      status: 404,
      body: { ok: false, error: `No mock response configured for ${method} ${url.pathname}.` }
    };

    return new Response(JSON.stringify(response.body), {
      status: response.status,
      headers: { 'content-type': 'application/json' }
    });
  }) as typeof fetch;
}