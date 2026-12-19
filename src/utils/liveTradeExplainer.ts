import { getOpeningDropPct, isQualifyingOpeningDrop } from './livePaperEntry.ts';

export interface LiveTradeScanCandle {
  time: string;
  timestamp: number | null;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface LiveTradeScanDiagnostic {
  symbol: string;
  status: 'ranked' | 'unavailable';
  reason: string | null;
  rank: number | null;
  instrumentToken: string | null;
  marketDate: string;
  previousCloseDate: string | null;
  previousClose: number | null;
  sessionOpen: number | null;
  sessionOpenSource: 'INTRADAY_09:15_CANDLE' | 'CACHED_09:15_CANDLE' | 'MSTOCK_OHLC_QUOTE' | null;
  openingCandleSource: 'INTRADAY_09:15_CANDLE' | 'CACHED_09:15_CANDLE' | null;
  gapPct: number | null;
  intradayChangePct: number | null;
  openingCandle: LiveTradeScanCandle | null;
  lastCandle: LiveTradeScanCandle | null;
  candles: LiveTradeScanCandle[];
}

export interface LiveTradeExplainerEvaluation {
  isFresh: boolean;
  rankSelected: boolean;
  openingDropPct: number | null;
  openingDropPassed: boolean;
  equitySignalPassed: boolean;
  reasons: string[];
}

function isOpeningCandleForDate(candle: LiveTradeScanCandle | null, marketDate: string): candle is LiveTradeScanCandle {
  if (!candle) return false;
  const time = candle.time.trim();
  const timeMatches = /(?:^|\s)09:15(?::00)?$/.test(time);
  const date = /^\d{4}-\d{2}-\d{2}\s/.test(time) ? time.slice(0, 10) : marketDate;
  return timeMatches && date === marketDate;
}

export function evaluateLiveTradeDiagnostic(
  diagnostic: LiveTradeScanDiagnostic,
  selectedRanks: number[],
  openingDropThresholdPct: number,
  expectedMarketDate: string,
  nowMs: number,
  maxAgeMs = 120_000
): LiveTradeExplainerEvaluation {
  const candleTimestamp = diagnostic.lastCandle?.timestamp;
  const isFresh = diagnostic.status === 'ranked'
    && diagnostic.marketDate === expectedMarketDate
    && Number.isFinite(candleTimestamp)
    && Number(candleTimestamp) > 0
    && Number(candleTimestamp) <= nowMs
    && nowMs - Number(candleTimestamp) <= maxAgeMs;
  const rankSelected = diagnostic.rank !== null && selectedRanks.includes(diagnostic.rank);
  const openingCandle = isOpeningCandleForDate(diagnostic.openingCandle, expectedMarketDate)
    ? diagnostic.openingCandle
    : null;
  const openingDropPct = openingCandle
    ? getOpeningDropPct(openingCandle.open, openingCandle.low)
    : null;
  const openingDropPassed = Boolean(
    openingCandle && isQualifyingOpeningDrop(openingCandle.open, openingCandle.low, openingDropThresholdPct)
  );
  const reasons: string[] = [];

  if (diagnostic.status === 'unavailable') {
    reasons.push(diagnostic.reason || 'MStock did not provide enough verified data to rank this symbol.');
  } else if (!isFresh) {
    reasons.push('The latest MStock candle is not from today or is outside the 120-second freshness window.');
  }
  if (!rankSelected) {
    reasons.push(diagnostic.rank === null
      ? 'No live rank is available, so it cannot match a target rank.'
      : `Rank #${diagnostic.rank} is not in the configured target ranks (${selectedRanks.map(rank => `#${rank}`).join(', ') || 'none'}).`);
  }
  if (!openingCandle) {
    reasons.push('A date-matched 09:15 one-minute candle is unavailable; the session-open quote alone cannot verify the opening-drop rule.');
  } else if (!openingDropPassed) {
    reasons.push(`The 09:15 open-to-low drop (${openingDropPct!.toFixed(2)}%) is below the ${openingDropThresholdPct.toFixed(2)}% threshold.`);
  }

  const equitySignalPassed = isFresh && rankSelected && openingDropPassed;
  if (equitySignalPassed) {
    reasons.push('The fresh-data, target-rank, and opening-drop equity gates pass. PE contract/candle, entry-window, and automation gates still apply.');
  }

  return { isFresh, rankSelected, openingDropPct, openingDropPassed, equitySignalPassed, reasons };
}