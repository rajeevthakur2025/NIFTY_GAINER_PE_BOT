export const LIVE_PE_PROFIT_TARGET_PCT = 10;
export const FNO_PE_PROFIT_TARGET_PCT = 15;
export const FNO_PE_DEFAULT_STOP_LOSS_PCT = 20;

export function isValidFnoStopLossPct(value: unknown): value is number {
  const stopLossPct = Number(value);
  return Number.isFinite(stopLossPct) && stopLossPct > 0 && stopLossPct < 100;
}

export type LivePeExitReason = 'PROFIT_TARGET' | 'STOP_LOSS' | 'TIME_LIMIT' | null;

export function getLivePeExitReason(
  entryAveragePrice: number,
  currentPrice: number,
  exitAtMs: number,
  now: number,
  targetProfitPct = LIVE_PE_PROFIT_TARGET_PCT,
  stopLossPct?: number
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

  if (
    Number.isFinite(stopLossPct) &&
    Number(stopLossPct) > 0 &&
    Number(stopLossPct) < 100 &&
    currentPrice <= entryAveragePrice * (1 - Number(stopLossPct) / 100)
  ) {
    return 'STOP_LOSS';
  }

  if (currentPrice >= entryAveragePrice + (entryAveragePrice * targetProfitPct) / 100) {
    return 'PROFIT_TARGET';
  }

  return null;
}