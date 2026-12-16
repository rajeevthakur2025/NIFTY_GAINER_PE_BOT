import { BreakoutScoreResult, IndicatorSnapshot } from './types';
import { DetectionResult } from './detector';

export interface ScorerWeights {
  rvol: number;                  // Default 20
  vwapStrength: number;          // Default 15
  volAccel: number;              // Default 15
  relativeStrength: number;      // Default 15
  resistanceBreakout: number;    // Default 15
  orderBookImbalance: number;    // Default 10
  momentum: number;              // Default 10
}

export const DEFAULT_SCORER_WEIGHTS: ScorerWeights = {
  rvol: 20,
  vwapStrength: 15,
  volAccel: 15,
  relativeStrength: 15,
  resistanceBreakout: 15,
  orderBookImbalance: 10,
  momentum: 10
};

/**
 * Compute explainable 0–100 breakout score and trace breakdown.
 */
export function calculateBreakoutScore(
  detection: DetectionResult,
  weights: ScorerWeights = DEFAULT_SCORER_WEIGHTS
): BreakoutScoreResult {
  const snap = detection.snapshot;
  const hasDepth = snap.bidAskImbalance !== null;

  // Adjust weights if depth imbalance is unavailable (e.g. historical backtest)
  let wRvol = weights.rvol;
  let wVwap = weights.vwapStrength;
  let wAccel = weights.volAccel;
  let wRs = weights.relativeStrength;
  let wBreakout = weights.resistanceBreakout;
  let wImb = weights.orderBookImbalance;
  let wMom = weights.momentum;

  if (!hasDepth) {
    const activeSum = wRvol + wVwap + wAccel + wRs + wBreakout + wMom;
    if (activeSum > 0) {
      const scale = 100 / activeSum;
      wRvol *= scale;
      wVwap *= scale;
      wAccel *= scale;
      wRs *= scale;
      wBreakout *= scale;
      wMom *= scale;
      wImb = 0;
    }
  }

  const breakdown: BreakoutScoreResult['breakdown'] = [];

  // 1. Relative Volume (0 to max weight)
  const rvolNorm = Math.min(1.0, Math.max(0, (snap.rvol - 1.0) / 3.0));
  const rvolPoints = Math.round(rvolNorm * wRvol * 100) / 100;
  breakdown.push({
    indicator: 'Relative Volume (RVOL)',
    raw: snap.rvol,
    normalized: Math.round(rvolNorm * 100),
    weight: Math.round(wRvol * 10) / 10,
    points: rvolPoints,
    reason: `RVOL ${snap.rvol}x vs baseline volume.`
  });

  // 2. VWAP Strength (Price vs VWAP)
  const vwapNorm = snap.vwap > 0 ? 1.0 : 0.5; // simplified positive alignment
  const vwapPoints = Math.round(vwapNorm * wVwap * 100) / 100;
  breakdown.push({
    indicator: 'VWAP Strength',
    raw: snap.vwap,
    normalized: Math.round(vwapNorm * 100),
    weight: Math.round(wVwap * 10) / 10,
    points: vwapPoints,
    reason: `VWAP baseline at ₹${snap.vwap.toFixed(2)}.`
  });

  // 3. Volume Acceleration
  const accelNorm = Math.min(1.0, Math.max(0, (snap.volAccel - 1.0) / 1.5));
  const accelPoints = Math.round(accelNorm * wAccel * 100) / 100;
  breakdown.push({
    indicator: 'Volume Acceleration',
    raw: snap.volAccel,
    normalized: Math.round(accelNorm * 100),
    weight: Math.round(wAccel * 10) / 10,
    points: accelPoints,
    reason: `Volume acceleration ratio ${snap.volAccel}x.`
  });

  // 4. Relative Strength vs Nifty
  const rsNorm = Math.min(1.0, Math.max(0, (snap.relativeStrengthVsNifty + 1.0) / 3.0));
  const rsPoints = Math.round(rsNorm * wRs * 100) / 100;
  breakdown.push({
    indicator: 'Relative Strength vs Nifty',
    raw: snap.relativeStrengthVsNifty,
    normalized: Math.round(rsNorm * 100),
    weight: Math.round(wRs * 10) / 10,
    points: rsPoints,
    reason: weights.relativeStrength <= 0
      ? 'Nifty benchmark candles unavailable; excluded from this score.'
      : `Outperforming Nifty by ${snap.relativeStrengthVsNifty}% points.`
  });

  // 5. Resistance Breakout Proximity
  const proxNorm = Math.max(0, 1.0 - snap.resistanceProximityPct / 2.0);
  const breakoutNorm = detection.category === 'BREAKOUT' || detection.category === 'BREAKOUT_CONFIRMATION' ? 1.0 : proxNorm;
  const breakoutPoints = Math.round(breakoutNorm * wBreakout * 100) / 100;
  breakdown.push({
    indicator: 'Resistance Breakout',
    raw: snap.resistanceProximityPct,
    normalized: Math.round(breakoutNorm * 100),
    weight: Math.round(wBreakout * 10) / 10,
    points: breakoutPoints,
    reason: `Proximity ${snap.resistanceProximityPct}% from resistance level ₹${detection.breakoutLevel.toFixed(2)}.`
  });

  // 6. Order Book Imbalance (if available)
  let imbPoints = 0;
  if (hasDepth && snap.bidAskImbalance !== null) {
    const imbNorm = Math.min(1.0, Math.max(0, (snap.bidAskImbalance + 1.0) / 2.0));
    imbPoints = Math.round(imbNorm * wImb * 100) / 100;
    breakdown.push({
      indicator: 'Bid/Ask Order Book Imbalance',
      raw: snap.bidAskImbalance,
      normalized: Math.round(imbNorm * 100),
      weight: Math.round(wImb * 10) / 10,
      points: imbPoints,
      reason: `Order book buy/sell imbalance ratio ${snap.bidAskImbalance.toFixed(2)}.`
    });
  } else {
    breakdown.push({
      indicator: 'Bid/Ask Order Book Imbalance',
      raw: 0,
      normalized: 50,
      weight: 0,
      points: 0,
      reason: weights.orderBookImbalance <= 0
        ? 'Verified order-book depth unavailable; excluded from this score.'
        : 'Order book depth unavailable (historical backtest mode; weight renormalized).'
    });
  }

  // 7. Momentum (RSI & ROC)
  const momNorm = Math.min(1.0, Math.max(0, snap.rsi / 100));
  const momPoints = Math.round(momNorm * wMom * 100) / 100;
  breakdown.push({
    indicator: 'Momentum (RSI-14)',
    raw: snap.rsi,
    normalized: Math.round(momNorm * 100),
    weight: Math.round(wMom * 10) / 10,
    points: momPoints,
    reason: `RSI-14 at ${snap.rsi}.`
  });

  const totalScore = Math.min(100, Math.max(0, Math.round(breakdown.reduce((sum, b) => sum + b.points, 0))));

  return {
    totalScore,
    category: detection.category,
    breakoutLevel: detection.breakoutLevel,
    breakdown
  };
}
