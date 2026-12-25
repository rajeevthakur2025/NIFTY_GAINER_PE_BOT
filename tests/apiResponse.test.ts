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

  it('explains when a development server returns its HTML app fallback with HTTP 200', async () => {
    const response = new Response('<!doctype html><html><body>Vite app</body></html>', {
      status: 200,
      headers: { 'content-type': 'text/html' }
    });

    await assert.rejects(
      readJsonApiResponse(response, 'F&O POC MStock Provided'),
      /F&O POC MStock Provided returned an HTML page instead of JSON \(HTTP 200\).*active app server may not include this API route/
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

  it('explains when an API response has an empty body', async () => {
    const response = new Response(null, {
      status: 502,
      headers: { 'content-type': 'text/plain' }
    });

    await assert.rejects(
      readJsonApiResponse(response, 'Trade verification'),
      /empty response \(HTTP 502; text\/plain\).*check the server logs for the underlying failure/
    );
  });

  it('explains when an API route returns an empty 404 response', async () => {
    const response = new Response(null, { status: 404 });

    await assert.rejects(
      readJsonApiResponse(response, 'Trade verification'),
      /API route was not found \(HTTP 404; unknown content type\).*older build.*different port.*proxy may not forward \/api requests/
    );
  });
});