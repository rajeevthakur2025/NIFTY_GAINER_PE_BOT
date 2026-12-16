export const LIVE_PE_MAX_SPREAD_PCT = 0.5;

export interface LivePeSpread {
  bestBid: number;
  bestAsk: number;
  spreadPct: number;
}

export function getLivePeSpread(quote: unknown): LivePeSpread | null {
  if (!quote || typeof quote !== 'object') return null;

  const depth = (quote as { depth?: { buy?: unknown; sell?: unknown } }).depth;
  if (!depth || !Array.isArray(depth.buy) || !Array.isArray(depth.sell)) return null;

  const bestBid = Number((depth.buy[0] as { price?: unknown } | undefined)?.price);
  const bestAsk = Number((depth.sell[0] as { price?: unknown } | undefined)?.price);
  if (!Number.isFinite(bestBid) || !Number.isFinite(bestAsk) || bestBid <= 0 || bestAsk <= bestBid) return null;

  const midpoint = (bestBid + bestAsk) / 2;
  const spreadPct = ((bestAsk - bestBid) / midpoint) * 100;
  return Number.isFinite(spreadPct) ? { bestBid, bestAsk, spreadPct } : null;
}

export function isLivePeSpreadWithinLimit(
  spread: LivePeSpread | null,
  maxSpreadPct = LIVE_PE_MAX_SPREAD_PCT
): boolean {
  return Boolean(
    spread &&
      Number.isFinite(maxSpreadPct) &&
      maxSpreadPct >= 0 &&
      spread.spreadPct >= 0 &&
      spread.spreadPct <= maxSpreadPct
  );
}