import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createApiClient } from '../src/utils/apiClient.ts';

describe('shared frontend API client', () => {
  it('uses relative /api paths and defaults credentials to same-origin', async () => {
    let requestedPath = '';
    let requestInit: RequestInit | undefined;
    const client = createApiClient(async (path, init) => {
      requestedPath = String(path);
      requestInit = init;
      return new Response('{}', { headers: { 'content-type': 'application/json' } });
    });

    await client.fetch('/api/db/stats?refresh=true');

    assert.equal(requestedPath, '/api/db/stats?refresh=true');
    assert.equal(requestInit?.credentials, 'same-origin');
  });

  it('preserves endpoint options such as authorization, body, cache, and abort signal', async () => {
    const controller = new AbortController();
    let requestInit: RequestInit | undefined;
    const client = createApiClient(async (_path, init) => {
      requestInit = init;
      return new Response('{}');
    });

    await client.fetch('/api/mstock/option-chain', {
      method: 'POST',
      headers: { Authorization: 'Bearer session', 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiryEpoch: 123 }),
      cache: 'no-store',
      signal: controller.signal,
      credentials: 'omit'
    });

    assert.equal(requestInit?.method, 'POST');
    assert.equal(requestInit?.credentials, 'omit');
    assert.equal(requestInit?.cache, 'no-store');
    assert.equal(requestInit?.signal, controller.signal);
    assert.equal(new Headers(requestInit?.headers).get('authorization'), 'Bearer session');
    assert.equal(requestInit?.body, JSON.stringify({ expiryEpoch: 123 }));
  });

  it('rejects non-API and absolute URLs before reaching the transport', async () => {
    let transportCalls = 0;
    const client = createApiClient(async () => {
      transportCalls += 1;
      return new Response('{}');
    });

    await assert.rejects(client.fetch('/external/data'), /same-origin \/api\//);
    await assert.rejects(client.fetch('https://example.com/api/data'), /same-origin \/api\//);
    await assert.rejects(client.fetch('/api/../external/data'), /same-origin \/api\//);
    assert.equal(transportCalls, 0);
  });

  it('returns both the raw response and parsed JSON for standard API calls', async () => {
    const client = createApiClient(async () => new Response(JSON.stringify({ ok: true, count: 3 }), {
      status: 201,
      headers: { 'content-type': 'application/json' }
    }));
    const response = await client.json<{ ok: boolean; count: number }>(
      '/api/example',
      'Example request',
      { method: 'POST' }
    );

    assert.equal(response.response.status, 201);
    assert.deepEqual(response.data, { ok: true, count: 3 });
  });
});