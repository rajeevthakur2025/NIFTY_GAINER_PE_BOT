export async function readJsonApiResponse<T>(response: Response, requestName: string): Promise<T> {
  const contentType = response.headers.get('content-type') || 'unknown content type';
  const body = await response.text();

  if (!body.trim()) {
    if (response.status === 404) {
      throw new Error(
        `${requestName} API route was not found (HTTP 404; ${contentType}). ` +
        'The active server may be running an older build, using a different port, or the proxy may not forward /api requests. Restart the app server from the project root and verify the app URL and port.'
      );
    }

    throw new Error(
      `${requestName} returned an empty response (HTTP ${response.status}; ${contentType}). ` +
      'The server or an upstream proxy may have returned no response body; check the server logs for the underlying failure.'
    );
  }

  try {
    return JSON.parse(body) as T;
  } catch {
    if (/text\/html/i.test(contentType) || /^\s*<!doctype\s+html|^\s*<html/i.test(body)) {
      throw new Error(
        `${requestName} returned an HTML page instead of JSON (HTTP ${response.status}). ` +
        'The active app server may not include this API route; restart the server and verify the app port.'
      );
    }

    throw new Error(`${requestName} returned invalid JSON (HTTP ${response.status}; ${contentType}).`);
  }
}