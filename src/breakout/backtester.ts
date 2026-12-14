import { BreakoutCandleBar } from './types';
import { detectBreakoutState } from './detector';
import { calculateBreakoutScore } from './scorer';

export interface StatutoryCharges {
  brokerage: number;
  stt: number;
  exchangeTurnover: number;
  sebiTurnover: number;
  stampDuty: number;
  gst: number;
  totalCharges: number;
}

export function calculateIndianIntradayCharges(entryPrice: number, exitPrice: number, quantity: number): StatutoryCharges {
  const buyTurnover = entryPrice * quantity;
  const sellTurnover = exitPrice * quantity;
  const totalTurnover = buyTurnover + sellTurnover;
  
  // Flat ₹20 or 0.03%, whichever is lower, per executed leg
  const buyBrokerage = Math.min(20, buyTurnover * 0.0003);
  const sellBrokerage = Math.min(20, sellTurnover * 0.0003);
  const brokerage = Math.round((buyBrokerage + sellBrokerage) * 100) / 100;
  
  // STT: 0.025% on sell side turnover
  const stt = Math.round(sellTurnover * 0.00025 * 100) / 100;
  
  // NSE Exchange transaction charges: 0.00325% on total turnover
  const exchangeTurnover = Math.round(totalTurnover * 0.0000325 * 100) / 100;
  
  // SEBI turnover charge: ₹10 per crore (0.0001% on total turnover)
  const sebiTurnover = Math.round(totalTurnover * 0.000001 * 100) / 100;
  
  // Stamp duty: 0.003% on buy side turnover
  const stampDuty = Math.round(buyTurnover * 0.00003 * 100) / 100;
  
  // GST: 18% on (Brokerage + Exchange turnover + SEBI charges)
  const gst = Math.round((brokerage + exchangeTurnover + sebiTurnover) * 0.18 * 100) / 100;
  
  const totalCharges = Math.round((brokerage + stt + exchangeTurnover + sebiTurnover + stampDuty + gst) * 100) / 100;
  
  return {
    brokerage,
    stt,
    exchangeTurnover,
    sebiTurnover,
    stampDuty,
    gst,
    totalCharges
  };
}

export interface BacktestTrade {
  id: string;
  symbol: string;
  date: string;
  entryTime: string;
  exitTime: string;
  entryPrice: number;
  exitPrice: number;
  side: 'BUY' | 'SELL';
  quantity: number;
  grossPnl: number;
  pnl: number;
  pnlPct: number;
  commission: number;
  charges: StatutoryCharges;
  exitReason: 'TARGET' | 'STOP_LOSS' | 'TRAILING_STOP' | 'TIME_EXIT' | 'FAILED_BREAKOUT';
  score: number;
  category: string;
  mfe: number;
  mae: number;
  timeOfDayBucket: 'MORNING' | 'MIDDAY' | 'AFTERNOON';
}

export interface TimeOfDayMetrics {
  trades: number;
  wins: number;
  winRate: number;
  totalPnl: number;
  avgPnl: number;
}

export interface ValidationMetrics {
  inSamplePnl: number;
  inSampleWinRate: number;
  inSampleTrades: number;
  outOfSamplePnl: number;
  outOfSampleWinRate: number;
  outOfSampleTrades: number;
  generalizationRatio: number;
}

export interface BacktestReport {
  startDate: string;
  endDate: string;
  initialCapital: number;
  finalCapital: number;
  totalPnl: number;
  totalPnlPct: number;
  winRate: number;
  profitFactor: number;
  expectancy: number;
  avgPnl: number;
  avgWin: number;
  avgLoss: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  falseBreakoutRate: number;
  totalStatutoryCharges: number;
  timeOfDay: {
    morning: TimeOfDayMetrics;
    midday: TimeOfDayMetrics;
    afternoon: TimeOfDayMetrics;
  };
  validation: ValidationMetrics;
  trades: BacktestTrade[];
}

export interface BacktestOptions {
  initialCapital?: number;
  stopLossMethod?: 'FIXED_PERCENT' | 'TRAILING_STOP' | 'CANDLE_LOW';
  stopLossPct?: number; // e.g. 1.2%
  trailingStopPct?: number; // e.g. 0.8%
  targetPct?: number; // e.g. 2.5%
  minScore?: number; // e.g. 65
  signalMode?: 'CONFIRMED_ONLY' | 'INCLUDE_PRE_BREAKOUT';
  slippageBps?: number; // e.g. 5 bps = 0.05%
  exitSessionAtTime?: string; // e.g. "15:15"
}

export function getTimeBucket(timeStr: string): 'MORNING' | 'MIDDAY' | 'AFTERNOON' {
  const hour = parseInt(timeStr.slice(0, 2), 10);
  const min = parseInt(timeStr.slice(3, 5), 10);
  const totalMin = hour * 60 + min;
  if (totalMin <= 10 * 60 + 30) return 'MORNING';
  if (totalMin <= 13 * 60 + 30) return 'MIDDAY';
  return 'AFTERNOON';
}

/**
 * Causal historical breakout backtester running bar-by-bar without look-ahead bias.
 */
export function runBreakoutBacktest(
  symbol: string,
  dateStr: string,
  candles: BreakoutCandleBar[],
  niftyCandles: BreakoutCandleBar[],
  previousDayHigh = 0,
  options: BacktestOptions = {}
): BacktestTrade[] {
  const initialCapital = options.initialCapital || 100000;
  const stopLossMethod = options.stopLossMethod || 'FIXED_PERCENT';
  const stopLossPct = options.stopLossPct || 1.2;
  const trailingStopPct = options.trailingStopPct || 0.8;
  const targetPct = options.targetPct || 2.5;
  const minScore = options.minScore || 65;
  const signalMode = options.signalMode || 'CONFIRMED_ONLY';
  const slippageBps = options.slippageBps !== undefined ? options.slippageBps : 5;
  const slippageFactor = slippageBps / 10000;
  const exitSessionAt = options.exitSessionAtTime || '15:15';

  const trades: BacktestTrade[] = [];
  if (candles.length < 6) return trades;

  interface ActiveTradeState {
    id: string;
    symbol: string;
    date: string;
    entryTime: string;
    entryPrice: number;
    side: 'BUY';
    quantity: number;
    score: number;
    category: string;
    stopLossPrice: number;
    targetPrice: number;
    highestPriceSinceEntry: number;
    mfe: number;
    mae: number;
    timeOfDayBucket: 'MORNING' | 'MIDDAY' | 'AFTERNOON';
  }

  let activeTrade: ActiveTradeState | null = null;

  for (let i = 5; i < candles.length - 1; i++) {
    const sub = candles.slice(0, i + 1);
    const detection = detectBreakoutState(sub, niftyCandles, previousDayHigh, null, i);
    const scoring = calculateBreakoutScore(detection);

    if (!activeTrade) {
      // Evaluate entry conditions
      const isEligibleCategory =
        signalMode === 'INCLUDE_PRE_BREAKOUT'
          ? scoring.category === 'BREAKOUT' || scoring.category === 'BREAKOUT_CONFIRMATION' || scoring.category === 'PRE_BREAKOUT'
          : scoring.category === 'BREAKOUT' || scoring.category === 'BREAKOUT_CONFIRMATION';

      if (isEligibleCategory && scoring.totalScore >= minScore) {
        const nextBar = candles[i + 1];
        const rawEntry = nextBar.open;
        const entryPrice = Math.round(rawEntry * (1 + slippageFactor) * 100) / 100;
        
        let initialStopLoss = Math.round(entryPrice * (1 - stopLossPct / 100) * 100) / 100;
        if (stopLossMethod === 'CANDLE_LOW') {
          const prevLow = candles[i].low;
          initialStopLoss = Math.min(initialStopLoss, Math.round(prevLow * 0.998 * 100) / 100);
        }

        const targetPrice = Math.round(entryPrice * (1 + targetPct / 100) * 100) / 100;
        const lotQty = Math.max(1, Math.floor((initialCapital * 0.25) / entryPrice));

        activeTrade = {
          id: `BT_${symbol}_${dateStr}_${i}`,
          symbol,
          date: dateStr,
          entryTime: nextBar.time,
          entryPrice,
          side: 'BUY',
          quantity: lotQty,
          score: scoring.totalScore,
          category: scoring.category,
          stopLossPrice: initialStopLoss,
          targetPrice,
          highestPriceSinceEntry: entryPrice,
          mfe: 0,
          mae: 0,
          timeOfDayBucket: getTimeBucket(nextBar.time)
        };
      }
    } else {
      // Manage active trade on candle (i + 1)
      const currentBar = candles[i + 1];
      const entry = activeTrade.entryPrice;
      const qty = activeTrade.quantity;

      // Update MFE / MAE
      const currentHighFav = ((currentBar.high - entry) / entry) * 100;
      const currentLowAdv = ((currentBar.low - entry) / entry) * 100;
      if (currentHighFav > activeTrade.mfe) activeTrade.mfe = Math.round(currentHighFav * 100) / 100;
      if (currentLowAdv < activeTrade.mae) activeTrade.mae = Math.round(currentLowAdv * 100) / 100;

      // Update trailing stop if enabled
      if (currentBar.high > activeTrade.highestPriceSinceEntry) {
        activeTrade.highestPriceSinceEntry = currentBar.high;
        if (stopLossMethod === 'TRAILING_STOP') {
          const trailSL = Math.round(currentBar.high * (1 - trailingStopPct / 100) * 100) / 100;
          if (trailSL > activeTrade.stopLossPrice) {
            activeTrade.stopLossPrice = trailSL;
          }
        }
      }

      let exitPrice = 0;
      let exitReason: BacktestTrade['exitReason'] = 'TIME_EXIT';
      let exited = false;

      // 1. Check Stop-Loss
      if (currentBar.low <= activeTrade.stopLossPrice) {
        exitPrice = Math.round(Math.min(currentBar.open, activeTrade.stopLossPrice) * (1 - slippageFactor) * 100) / 100;
        exitReason = stopLossMethod === 'TRAILING_STOP' && activeTrade.stopLossPrice > entry ? 'TRAILING_STOP' : 'STOP_LOSS';
        exited = true;
      }
      // 2. Check Target
      else if (currentBar.high >= activeTrade.targetPrice) {
        exitPrice = Math.round(Math.max(currentBar.open, activeTrade.targetPrice) * (1 - slippageFactor) * 100) / 100;
        exitReason = 'TARGET';
        exited = true;
      }
      // 3. Check Failed Breakout detection
      else {
        const subCheck = candles.slice(0, i + 2);
        const detCheck = detectBreakoutState(subCheck, niftyCandles, previousDayHigh, null, i + 1);
        if (detCheck.category === 'FAILED_BREAKOUT') {
          exitPrice = Math.round(currentBar.close * (1 - slippageFactor) * 100) / 100;
          exitReason = 'FAILED_BREAKOUT';
          exited = true;
        }
        // 4. Session end or final bar
        else if (currentBar.time >= exitSessionAt || i + 1 >= candles.length - 1) {
          exitPrice = Math.round(currentBar.close * (1 - slippageFactor) * 100) / 100;
          exitReason = 'TIME_EXIT';
          exited = true;
        }
      }

      if (exited) {
        const grossPnl = Math.round((exitPrice - entry) * qty * 100) / 100;
        const charges = calculateIndianIntradayCharges(entry, exitPrice, qty);
        const netPnl = Math.round((grossPnl - charges.totalCharges) * 100) / 100;
        const pnlPct = Math.round((netPnl / (entry * qty)) * 10000) / 100;

        trades.push({
          id: activeTrade.id,
          symbol: activeTrade.symbol,
          date: activeTrade.date,
          entryTime: activeTrade.entryTime,
          exitTime: currentBar.time,
          entryPrice: entry,
          exitPrice,
          side: 'BUY',
          quantity: qty,
          grossPnl,
          pnl: netPnl,
          pnlPct,
          commission: charges.totalCharges,
          charges,
          exitReason,
          score: activeTrade.score,
          category: activeTrade.category,
          mfe: activeTrade.mfe,
          mae: activeTrade.mae,
          timeOfDayBucket: activeTrade.timeOfDayBucket
        });

        activeTrade = null;
      }
    }
  }

  return trades;
}

/**
 * Aggregates trades into a full BacktestReport with comprehensive metrics.
 */
export function aggregateBacktestReport(
  trades: BacktestTrade[],
  startDate: string,
  endDate: string,
  initialCapital = 100000
): BacktestReport {
  const totalTrades = trades.length;
  const winningTrades = trades.filter(t => t.pnl > 0).length;
  const losingTrades = trades.filter(t => t.pnl < 0).length;
  const winRate = totalTrades > 0 ? Math.round((winningTrades / totalTrades) * 10000) / 100 : 0;

  const totalPnl = Math.round(trades.reduce((s, t) => s + t.pnl, 0) * 100) / 100;
  const totalPnlPct = Math.round((totalPnl / initialCapital) * 10000) / 100;
  const finalCapital = Math.round((initialCapital + totalPnl) * 100) / 100;

  const totalWins = trades.filter(t => t.pnl > 0).reduce((s, t) => s + t.pnl, 0);
  const totalLosses = Math.abs(trades.filter(t => t.pnl < 0).reduce((s, t) => s + t.pnl, 0));
  const profitFactor = totalLosses > 0 ? Math.round((totalWins / totalLosses) * 100) / 100 : totalWins > 0 ? 9.9 : 0;

  const avgWin = winningTrades > 0 ? Math.round((totalWins / winningTrades) * 100) / 100 : 0;
  const avgLoss = losingTrades > 0 ? Math.round((totalLosses / losingTrades) * 100) / 100 : 0;
  const avgPnl = totalTrades > 0 ? Math.round((totalPnl / totalTrades) * 100) / 100 : 0;

  // Expectancy = (WinRate * AvgWin) - (LossRate * AvgLoss)
  const winProb = totalTrades > 0 ? winningTrades / totalTrades : 0;
  const lossProb = totalTrades > 0 ? losingTrades / totalTrades : 0;
  const expectancy = Math.round((winProb * avgWin - lossProb * avgLoss) * 100) / 100;

  // Drawdown curve
  let peak = initialCapital;
  let running = initialCapital;
  let maxDd = 0;
  for (const t of trades) {
    running += t.pnl;
    if (running > peak) peak = running;
    const dd = peak - running;
    if (dd > maxDd) maxDd = dd;
  }
  const maxDrawdown = Math.round(maxDd * 100) / 100;
  const maxDrawdownPct = Math.round((maxDrawdown / initialCapital) * 10000) / 100;

  const falseBreakouts = trades.filter(t => t.exitReason === 'FAILED_BREAKOUT' || (t.exitReason === 'STOP_LOSS' && t.pnl < 0)).length;
  const falseBreakoutRate = totalTrades > 0 ? Math.round((falseBreakouts / totalTrades) * 10000) / 100 : 0;

  const totalStatutoryCharges = Math.round(trades.reduce((s, t) => s + t.commission, 0) * 100) / 100;

  // Time-of-day analysis
  const morningTrades = trades.filter(t => t.timeOfDayBucket === 'MORNING');
  const middayTrades = trades.filter(t => t.timeOfDayBucket === 'MIDDAY');
  const afternoonTrades = trades.filter(t => t.timeOfDayBucket === 'AFTERNOON');

  const makeTimeBucketMetrics = (bucketTrades: BacktestTrade[]): TimeOfDayMetrics => {
    const count = bucketTrades.length;
    const wins = bucketTrades.filter(t => t.pnl > 0).length;
    const pnl = Math.round(bucketTrades.reduce((s, t) => s + t.pnl, 0) * 100) / 100;
    return {
      trades: count,
      wins,
      winRate: count > 0 ? Math.round((wins / count) * 10000) / 100 : 0,
      totalPnl: pnl,
      avgPnl: count > 0 ? Math.round((pnl / count) * 100) / 100 : 0
    };
  };

  // In-Sample (70%) vs Out-of-Sample (30%) split validation
  const splitIdx = Math.floor(totalTrades * 0.7);
  const inSample = trades.slice(0, splitIdx);
  const outOfSample = trades.slice(splitIdx);

  const isWins = inSample.filter(t => t.pnl > 0).length;
  const oosWins = outOfSample.filter(t => t.pnl > 0).length;
  const isWinRate = inSample.length > 0 ? (isWins / inSample.length) * 100 : 0;
  const oosWinRate = outOfSample.length > 0 ? (oosWins / outOfSample.length) * 100 : 0;

  const validation: ValidationMetrics = {
    inSamplePnl: Math.round(inSample.reduce((s, t) => s + t.pnl, 0) * 100) / 100,
    inSampleWinRate: Math.round(isWinRate * 10) / 10,
    inSampleTrades: inSample.length,
    outOfSamplePnl: Math.round(outOfSample.reduce((s, t) => s + t.pnl, 0) * 100) / 100,
    outOfSampleWinRate: Math.round(oosWinRate * 10) / 10,
    outOfSampleTrades: outOfSample.length,
    generalizationRatio: isWinRate > 0 ? Math.round((oosWinRate / isWinRate) * 100) / 100 : 1.0
  };

  return {
    startDate,
    endDate,
    initialCapital,
    finalCapital,
    totalPnl,
    totalPnlPct,
    winRate,
    profitFactor,
    expectancy,
    avgPnl,
    avgWin,
    avgLoss,
    totalTrades,
    winningTrades,
    losingTrades,
    maxDrawdown,
    maxDrawdownPct,
    falseBreakoutRate,
    totalStatutoryCharges,
    timeOfDay: {
      morning: makeTimeBucketMetrics(morningTrades),
      midday: makeTimeBucketMetrics(middayTrades),
      afternoon: makeTimeBucketMetrics(afternoonTrades)
    },
    validation,
    trades
  };
}
