import { BreakoutCandleBar, BreakoutSignalCategory, IndicatorSnapshot } from './types';
import { computeIndicatorSnapshot } from './indicators';

export interface DetectionResult {
  category: BreakoutSignalCategory;
  breakoutLevel: number;
  snapshot: IndicatorSnapshot;
  reason: string;
}

/**
 * Causal state-machine detector evaluating candles up to index `currentIndex`.
 * Zero look-ahead bias: only uses candles[0 .. currentIndex].
 */
export function detectBreakoutState(
  candles: BreakoutCandleBar[],
  niftyCandles: BreakoutCandleBar[],
  previousDayHigh = 0,
  liveBidAskImbalance: number | null = null,
  currentIndex = candles.length - 1
): DetectionResult {
  if (currentIndex < 0 || candles.length === 0) {
    return {
      category: 'PRE_BREAKOUT',
      breakoutLevel: 0,
      snapshot: computeIndicatorSnapshot([], niftyCandles, previousDayHigh, liveBidAskImbalance),
      reason: 'Insufficient candle history.'
    };
  }

  const subCandles = candles.slice(0, currentIndex + 1);
  const snapshot = computeIndicatorSnapshot(subCandles, niftyCandles, previousDayHigh, liveBidAskImbalance);

  // Determine key resistance (PDH or session intraday high excluding current bar)
  let resistance = previousDayHigh;
  if (subCandles.length > 1) {
    let intraHigh = subCandles[0].high;
    for (let i = 0; i < subCandles.length - 1; i++) {
      if (subCandles[i].high > intraHigh) intraHigh = subCandles[i].high;
    }
    if (intraHigh > resistance) resistance = intraHigh;
  } else if (subCandles.length === 1) {
    resistance = subCandles[0].high;
  }

  const currentBar = subCandles[subCandles.length - 1];
  const prevBar = subCandles.length >= 2 ? subCandles[subCandles.length - 2] : null;

  // 1. Check FAILED BREAKOUT: Was above resistance recently, now closed back below
  if (prevBar && prevBar.close >= resistance && currentBar.close < resistance && currentBar.volume > prevBar.volume) {
    return {
      category: 'FAILED_BREAKOUT',
      breakoutLevel: resistance,
      snapshot,
      reason: `Rejected at resistance ₹${resistance.toFixed(2)} with expanding volume (${currentBar.volume}).`
    };
  }

  // 2. Check BREAKOUT CONFIRMATION: Crossed breakout earlier and sustaining above VWAP & breakout level
  if (subCandles.length >= 3) {
    const crossedEarlier = subCandles.slice(0, -1).some(b => b.close >= resistance);
    const sustaining = currentBar.close >= resistance && currentBar.close >= snapshot.vwap && snapshot.rvol >= 1.2;
    if (crossedEarlier && sustaining) {
      return {
        category: 'BREAKOUT_CONFIRMATION',
        breakoutLevel: resistance,
        snapshot,
      reason: `Sustaining above breakout level ₹${resistance.toFixed(2)} with RVOL ${snapshot.rvol}x and VWAP support.`
      };
    }
  }

  // 3. Check BREAKOUT: Current bar closing above resistance with expansion & volume
  const isBreakingOut = currentBar.close >= resistance && snapshot.rvol >= 1.8 && snapshot.candleRangeExpansion >= 1.2;
  if (isBreakingOut) {
    return {
      category: 'BREAKOUT',
      breakoutLevel: resistance,
      snapshot,
      reason: `Confirmed breakout above ₹${resistance.toFixed(2)} with strong RVOL (${snapshot.rvol}x) and range expansion.`
    };
  }

  // 4. Default: PRE_BREAKOUT (Consolidating near resistance with buying pressure)
  return {
    category: 'PRE_BREAKOUT',
    breakoutLevel: resistance,
    snapshot,
    reason: `Consolidating within ${snapshot.resistanceProximityPct}% of resistance ₹${resistance.toFixed(2)} with RVOL ${snapshot.rvol}x.`
  };
}
