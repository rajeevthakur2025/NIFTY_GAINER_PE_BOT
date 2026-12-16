export const LIVE_PE_PROFIT_TARGET_PCT = 10;

export type LivePeExitReason = 'PROFIT_TARGET' | 'TIME_LIMIT' | null;

export function getLivePeExitReason(
  entryAveragePrice: number,
  currentPrice: number,
  exitAtMs: number,
  now: number,
  targetProfitPct = LIVE_PE_PROFIT_TARGET_PCT
): LivePeExitReason {
  if (
    !Number.isFinite(entryAveragePrice) ||
    entryAveragePrice <= 0 ||
    !Number.isFinite(exitAtMs) ||
    !Number.isFinite(now) ||
    !Number.isFinite(targetProfitPct) ||
    targetProfitPct <= 0
  ) {
    return null;
  }

  if (now >= exitAtMs) return 'TIME_LIMIT';
  if (!Number.isFinite(currentPrice) || currentPrice <= 0) return null;

  if (currentPrice >= entryAveragePrice + (entryAveragePrice * targetProfitPct) / 100) {
    return 'PROFIT_TARGET';
  }

  return null;
}