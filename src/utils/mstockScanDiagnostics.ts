export interface MStockRequestResponse {
  status: number;
  ok: boolean;
  data: unknown;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export function getMStockProviderFailure(
  response: MStockRequestResponse | null,
  label: string
): string | null {
  if (!response) return `${label} request failed or timed out.`;

  const payload = asRecord(response.data);
  const providerStatus = String(payload?.status ?? '').toLowerCase();
  if (response.ok && providerStatus !== 'false' && providerStatus !== 'error') return null;

  const message = String(payload?.message || payload?.error || '').trim().slice(0, 240);
  const errorCode = String(payload?.errorcode || '').trim().slice(0, 40);
  const rejection = `HTTP ${response.status}${errorCode ? `, ${errorCode}` : ''}`;
  return `${label} request rejected (${rejection})${message ? `: ${message}` : '.'}`;
}

export function getMStockScanCandleRows(response: MStockRequestResponse): unknown[] | null {
  const payload = asRecord(response.data)?.data;
  const candlePayload = asRecord(payload);
  if (Array.isArray(candlePayload?.candles)) return candlePayload.candles;
  return Array.isArray(payload) ? payload : null;
}

export function summarizeMStockScanFailures(omitted: string[], limit = 3): string[] {
  const counts = new Map<string, number>();
  for (const item of omitted) {
    const separator = item.indexOf(': ');
    const reason = separator >= 0 ? item.slice(separator + 2) : item;
    counts.set(reason, (counts.get(reason) || 0) + 1);
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([reason, count]) => `${reason} (${count} ${count === 1 ? 'symbol' : 'symbols'})`);
}