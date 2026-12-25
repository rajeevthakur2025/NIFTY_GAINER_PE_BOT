export type BreakoutSignalCategory =
  | 'PRE_BREAKOUT'
  | 'BREAKOUT'
  | 'BREAKOUT_CONFIRMATION'
  | 'FAILED_BREAKOUT';

export interface IndicatorSnapshot {
  rvol: number;                  // Relative volume vs baseline
  vwap: number;                  // Volume Weighted Average Price
  volAccel: number;              // Volume acceleration ratio
  rsi: number;                   // RSI (14)
  momentum: number;              // Rate of change / momentum score
  relativeStrengthVsNifty: number; // Stock return % minus Nifty return %
  bidAskImbalance: number | null;// (totBuy - totSell) / (totBuy + totSell) [live quote only]
  candleRangeExpansion: number;  // (high - low) / average range
  resistanceProximityPct: number;// Distance % to resistance level
  pdhBreakout: boolean;          // Crossed previous day high
  intradayHighBreakout: boolean; // Crossed session intraday high
}

export interface BreakoutScoreResult {
  totalScore: number;            // 0 to 100
  category: BreakoutSignalCategory;
  breakoutLevel: number;
  breakdown: {
    indicator: string;
    raw: number;
    normalized: number; // 0 to 15/20
    weight: number;
    points: number;
    reason: string;
  }[];
}

export interface BreakoutCandleBar {
  time: string; // "09:15", "09:16", etc.
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  vwap?: number;
}

export interface PaperBreakoutTrade {
  id: string;
  symbol: string;
  signalTime: string;
  marketDate?: string;
  lastCandleTime?: string;
  category: BreakoutSignalCategory;
  signalPrice: number;
  breakoutLevel: number;
  currentPrice: number;
  currentPriceAsOfMs?: number;
  highestPriceSinceSignal: number;
  lowestPriceSinceSignal: number;
  mfe: number; // Maximum Favorable Excursion %
  mae: number; // Maximum Adverse Excursion %
  stopLossPrice: number;
  targetPrice: number;
  quantity: number;
  status: 'OPEN' | 'TARGET_HIT' | 'SL_HIT' | 'FAILED_BREAKOUT_EXIT' | 'SQUARED_OFF';
  exitPrice?: number;
  exitTime?: string;
  exitReason?: string;
  grossPnl: number;
  netPnl: number;
  pnlPct: number;
  commission: number;
  score: number;
  indicators: {
    rvol: number;
    vwap: number;
    volAccel: number;
    rsi: number;
    momentum: number;
    relativeStrengthVsNifty: number | null;
    bidAskImbalance: number | null;
  };
}

export interface LiveBreakoutScanItem {
  symbol: string;
  name: string;
  sector: string;
  instrumentToken: string;
  dataSource: 'MSTOCK_INTRADAY';
  marketDate: string;
  lastCandleTime: string;
  lastCandleTimestamp: number;
  dataReceivedAt: string;
  currentPrice: number;
  open: number;
  high: number;
  low: number;
  vwap: number;
  rvol: number;
  volumeAcceleration: number;
  rsi: number;
  relativeStrength: number | null;
  breakoutLevel: number;
  category: BreakoutSignalCategory;
  score: number;
  scoreBreakdown: Record<string, { weight: number; points: number; explanation: string }>;
  signalTime: string;
  bidAskImbalance: number | null;
}

export interface BreakoutLiveScanArchiveSymbol {
  symbol: string;
  token: string;
  lastCandleTimestamp: number;
  hasFullPrefix: boolean;
  ohlcQuote: { open: number; high: number; low: number } | null;
  receivedAt: string;
}

export interface BreakoutLiveScanSummary {
  id: string;
  marketDate: string;
  timestamp: string;
  savedAt: string;
  isLiveMStockData: boolean;
  candidateCount: number;
  candleSymbolCount: number;
}

export interface BreakoutLiveScanSnapshot extends BreakoutLiveScanSummary {
  dataNotice: string;
  dataReceivedAt: string | null;
  totalScanned: number;
  candidates: LiveBreakoutScanItem[];
  symbols: BreakoutLiveScanArchiveSymbol[];
  candlesBySymbol: Record<string, Array<BreakoutCandleBar & { timestamp: number }>>;
}

