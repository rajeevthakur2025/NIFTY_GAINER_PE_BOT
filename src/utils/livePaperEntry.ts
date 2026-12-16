export const DEFAULT_OPENING_DROP_THRESHOLD_PCT = 0.2;
export const MIN_OPENING_DROP_THRESHOLD_PCT = 0.01;
export const MAX_OPENING_DROP_THRESHOLD_PCT = 5;

export function isValidOpeningDropThresholdPct(value: number): boolean {
  return Number.isFinite(value) &&
    value >= MIN_OPENING_DROP_THRESHOLD_PCT &&
    value <= MAX_OPENING_DROP_THRESHOLD_PCT;
}

export function getOpeningDropPct(open: number, low: number): number {
  if (!Number.isFinite(open) || open <= 0 || !Number.isFinite(low)) return 0;
  return ((open - low) / open) * 100;
}

export function isQualifyingOpeningDrop(
  open: number,
  low: number,
  thresholdPct = DEFAULT_OPENING_DROP_THRESHOLD_PCT
): boolean {
  return open > 0 &&
    isValidOpeningDropThresholdPct(thresholdPct) &&
    getOpeningDropPct(open, low) >= thresholdPct;
}