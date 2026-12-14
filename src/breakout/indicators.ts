import { BreakoutCandleBar, IndicatorSnapshot } from './types';

/**
 * Calculate Relative Volume (RVOL) for the current candle vs the average volume of previous bars.
 */
export function calculateRvol(candles: BreakoutCandleBar[], lookback = 20): number {
  if (candles.length < 2) return 1.0;
  const current = candles[candles.length - 1];
  const history = candles.slice(Math.max(0, candles.length - 1 - lookback), candles.length - 1);
  if (history.length === 0) return 1.0;
  const avgVol = history.reduce((sum, c) => sum + c.volume, 0) / history.length;
  if (avgVol <= 0) return 1.0;
  return Math.round((current.volume / avgVol) * 100) / 100;
}

/**
 * Calculate Volume Weighted Average Price (VWAP) across the session candles.
 */
export function calculateVwap(candles: BreakoutCandleBar[]): number {
  if (candles.length === 0) return 0;
  let cumulativeTypicalVol = 0;
  let cumulativeVol = 0;
  for (const c of candles) {
    if (c.vwap !== undefined && c.vwap > 0) {
      // If candle already has vwap, we can weight it or compute typical price
    }
    const typicalPrice = (c.high + c.low + c.close) / 3;
    cumulativeTypicalVol += typicalPrice * c.volume;
    cumulativeVol += c.volume;
  }
  if (cumulativeVol <= 0) {
    const last = candles[candles.length - 1];
    return (last.high + last.low + last.close) / 3;
  }
  return Math.round((cumulativeTypicalVol / cumulativeVol) * 100) / 100;
}

/**
 * Calculate Volume Acceleration (recent volume rate of change vs earlier volume rate of change).
 */
export function calculateVolumeAcceleration(candles: BreakoutCandleBar[]): number {
  if (candles.length < 5) return 1.0;
  const recentVol = candles[candles.length - 1].volume + candles[candles.length - 2].volume;
  const priorVol = candles[candles.length - 3].volume + candles[candles.length - 4].volume;
  if (priorVol <= 0) return 1.0;
  return Math.round((recentVol / priorVol) * 100) / 100;
}

/**
 * Calculate RSI (14) from candle closes.
 */
export function calculateRsi(candles: BreakoutCandleBar[], period = 14): number {
  if (candles.length < period + 1) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = candles.length - period; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  const rsi = 100 - (100 / (1 + rs));
  return Math.round(rsi * 100) / 100;
}

/**
 * Calculate Price Momentum (Rate of Change % over last N bars).
 */
export function calculateMomentum(candles: BreakoutCandleBar[], period = 5): number {
  if (candles.length < period + 1) return 0;
  const currentClose = candles[candles.length - 1].close;
  const priorClose = candles[candles.length - 1 - period].close;
  if (priorClose <= 0) return 0;
  return Math.round(((currentClose - priorClose) / priorClose) * 10000) / 100;
}

/**
 * Calculate Relative Strength vs Nifty benchmark over the session or lookback window.
 */
export function calculateRelativeStrength(stockCandles: BreakoutCandleBar[], niftyCandles: BreakoutCandleBar[]): number {
  if (stockCandles.length < 2 || niftyCandles.length < 2) return 0;
  const stockReturn = (stockCandles[stockCandles.length - 1].close - stockCandles[0].open) / stockCandles[0].open;
  const niftyReturn = (niftyCandles[niftyCandles.length - 1].close - niftyCandles[0].open) / niftyCandles[0].open;
  return Math.round((stockReturn - niftyReturn) * 10000) / 100; // in percentage points
}

/**
 * Calculate Candle Range Expansion vs median range of prior bars.
 */
export function calculateRangeExpansion(candles: BreakoutCandleBar[], lookback = 10): number {
  if (candles.length < 2) return 1.0;
  const current = candles[candles.length - 1];
  const currentRange = current.high - current.low;
  const ranges = candles
    .slice(Math.max(0, candles.length - 1 - lookback), candles.length - 1)
    .map(c => c.high - c.low)
    .sort((a, b) => a - b);
  if (ranges.length === 0) return 1.0;
  const medianRange = ranges[Math.floor(ranges.length / 2)] || 0.01;
  if (medianRange <= 0) return 1.0;
  return Math.round((currentRange / medianRange) * 100) / 100;
}

/**
 * Calculate Resistance Proximity % (how close current price is to session high or key resistance).
 */
export function calculateResistanceProximity(candles: BreakoutCandleBar[]): { proximityPct: number; resistanceLevel: number } {
  if (candles.length === 0) return { proximityPct: 100, resistanceLevel: 0 };
  const currentClose = candles[candles.length - 1].close;
  let sessionHigh = candles[0].high;
  for (const c of candles) {
    if (c.high > sessionHigh) sessionHigh = c.high;
  }
  if (sessionHigh <= 0) return { proximityPct: 100, resistanceLevel: currentClose };
  const distPct = Math.round(((sessionHigh - currentClose) / sessionHigh) * 10000) / 100;
  return { proximityPct: distPct, resistanceLevel: sessionHigh };
}

/**
 * Check Previous Day High (PDH) and Intraday High Breakout.
 */
export function checkBreakoutLevels(candles: BreakoutCandleBar[], previousDayHigh: number): { pdhBreakout: boolean; intradayHighBreakout: boolean } {
  if (candles.length === 0) return { pdhBreakout: false, intradayHighBreakout: false };
  const current = candles[candles.length - 1];
  let intradayHigh = candles[0].high;
  for (let i = 0; i < candles.length - 1; i++) {
    if (candles[i].high > intradayHigh) intradayHigh = candles[i].high;
  }
  const pdhBreak = previousDayHigh > 0 && current.close >= previousDayHigh;
  const intraBreak = intradayHigh > 0 && current.close >= intradayHigh;
  return { pdhBreakout: pdhBreak, intradayHighBreakout: intraBreak };
}

/**
 * Compute full indicator snapshot for a given stock candles array, Nifty benchmark candles, and prior day high.
 */
export function computeIndicatorSnapshot(
  stockCandles: BreakoutCandleBar[],
  niftyCandles: BreakoutCandleBar[],
  previousDayHigh = 0,
  liveBidAskImbalance: number | null = null
): IndicatorSnapshot {
  const rvol = calculateRvol(stockCandles);
  const vwap = calculateVwap(stockCandles);
  const volAccel = calculateVolumeAcceleration(stockCandles);
  const rsi = calculateRsi(stockCandles);
  const momentum = calculateMomentum(stockCandles);
  const relativeStrengthVsNifty = calculateRelativeStrength(stockCandles, niftyCandles);
  const candleRangeExpansion = calculateRangeExpansion(stockCandles);
  const { proximityPct } = calculateResistanceProximity(stockCandles);
  const { pdhBreakout, intradayHighBreakout } = checkBreakoutLevels(stockCandles, previousDayHigh);

  return {
    rvol,
    vwap,
    volAccel,
    rsi,
    momentum,
    relativeStrengthVsNifty,
    bidAskImbalance: liveBidAskImbalance,
    candleRangeExpansion,
    resistanceProximityPct: proximityPct,
    pdhBreakout,
    intradayHighBreakout
  };
}
