import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readJsonApiResponse } from '../src/utils/apiResponse.ts';

describe('readJsonApiResponse', () => {
  it('parses a JSON API response', async () => {
    const response = new Response(JSON.stringify({ ok: true }), {
      headers: { 'content-type': 'application/json' }
    });

    assert.deepEqual(await readJsonApiResponse(response, 'Instrument search'), { ok: true });
  });

  it('explains when the API route returns an HTML page', async () => {
    const response = new Response('<!doctype html><html><body>App</body></html>', {
      status: 404,
      headers: { 'content-type': 'text/html' }
    });

    await assert.rejects(
      readJsonApiResponse(response, 'Instrument search'),
      /HTML page instead of JSON \(HTTP 404\).*restart the server and verify the app port/
    );
  });

  it('reports malformed non-HTML responses without exposing their body', async () => {
    const response = new Response('upstream failure', {
      status: 502,
      headers: { 'content-type': 'text/plain' }
    });

    await assert.rejects(
      readJsonApiResponse(response, 'MStock data request'),
      /invalid JSON \(HTTP 502; text\/plain\)/
    );
  });
});