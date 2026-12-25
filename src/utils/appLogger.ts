import { apiFetch as fetch } from './apiClient';

export type AppLogCategory =
  | 'LIVE_MONITOR'
  | 'PAPER_TRADE'
  | 'BACKTEST'
  | 'MATRIX'
  | 'CONFIG'
  | 'EXPORT'
  | 'UI_ACTION';

export function logAppAction(
  category: AppLogCategory,
  action: string,
  details?: Record<string, unknown>,
  level: 'INFO' | 'WARN' | 'ERROR' = 'INFO'
): void {
  try {
    void fetch('/api/logs/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category, action, details, level }),
      keepalive: true
    }).catch(() => {
      // Non-blocking background log
    });
  } catch {
    // Ignore logging errors in browser
  }
}
