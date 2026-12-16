export async function readJsonApiResponse<T>(response: Response, requestName: string): Promise<T> {
  const contentType = response.headers.get('content-type') || 'unknown content type';
  const body = await response.text();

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