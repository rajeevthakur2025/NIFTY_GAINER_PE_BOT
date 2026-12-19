export interface TradeVerificationCandle {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface TradeVerificationDailyCandle {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface TradeVerificationSymbolInput {
  symbol: string;
  instrumentToken: string | null;
  dailyCandles: TradeVerificationDailyCandle[];
  candles: TradeVerificationCandle[];
  openingPriceFallback?: number | null;
  dataError?: string | null;
}

export interface TradeVerificationRow extends TradeVerificationSymbolInput {
  previousCloseDate: string | null;
  previousClose: number | null;
  openingTime: string | null;
  openingPrice: number | null;
  openingPriceSource: '09:15 ONE_MINUTE' | 'MStock OHLC quote fallback' | 'ONE_DAY fallback' | null;
  openingLow: number | null;
  openingGapPct: number | null;
  openingDropPct: number | null;
  rank: number | null;
  candleCount: number;
  firstCandleTime: string | null;
  lastCandleTime: string | null;
  signalEligible: boolean;
  rejectionReason: string;
}

function isValidOhlc(candle: { open: number; high: number; low: number; close: number }): boolean {
  return [candle.open, candle.high, candle.low, candle.close].every(Number.isFinite) &&
    candle.open > 0 && candle.high > 0 && candle.low > 0 && candle.close > 0 &&
    candle.high >= Math.max(candle.open, candle.close, candle.low) &&
    candle.low <= Math.min(candle.open, candle.close);
}

function getPreviousWeekdayDate(marketDate: string): string | null {
  const parsedDate = new Date(`${marketDate}T00:00:00Z`);
  if (!Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== marketDate) return null;

  do {
    parsedDate.setUTCDate(parsedDate.getUTCDate() - 1);
  } while (parsedDate.getUTCDay() === 0 || parsedDate.getUTCDay() === 6);

  return parsedDate.toISOString().slice(0, 10);
}

export function getMissingPreviousCloseDate(
  marketDate: string,
  dailyCandles: TradeVerificationDailyCandle[]
): string | null {
  const previousDate = getPreviousWeekdayDate(marketDate);
  if (!previousDate) return null;
  return dailyCandles.some(candle => candle.date === previousDate && isValidOhlc(candle))
    ? null
    : previousDate;
}

function candleTime(value: string): string {
  const match = String(value).match(/(?:\d{4}-\d{2}-\d{2}[ T])?(\d{2}:\d{2})/);
  return match?.[1] || '';
}

export function buildTradeVerificationRows(
  marketDate: string,
  inputs: TradeVerificationSymbolInput[],
  selectedRanks: number[],
  openingDropThresholdPct: number
): TradeVerificationRow[] {
  const prepared = inputs.map(input => {
    const dailyCandles = input.dailyCandles
      .filter(candle => candle.date <= marketDate && isValidOhlc(candle))
      .sort((a, b) => a.date.localeCompare(b.date));
    const requiredPreviousCloseDate = getPreviousWeekdayDate(marketDate);
    const previousCloseCandle = requiredPreviousCloseDate
      ? dailyCandles.find(candle => candle.date === requiredPreviousCloseDate)
      : undefined;
    const sessionDailyCandle = dailyCandles.find(candle => candle.date === marketDate);
    const candles = input.candles
      .filter(candle => isValidOhlc(candle) && Number.isFinite(candle.volume) && candle.volume >= 0)
      .slice()
      .sort((a, b) => candleTime(a.time).localeCompare(candleTime(b.time)));
    const openingCandle = candles.find(candle => candleTime(candle.time) === '09:15');
    const quoteOpenFallback = Number.isFinite(input.openingPriceFallback) && input.openingPriceFallback! > 0
      ? input.openingPriceFallback!
      : null;
    const openingPrice = openingCandle?.open ?? quoteOpenFallback ?? sessionDailyCandle?.open ?? null;
    let openingPriceSource: TradeVerificationRow['openingPriceSource'] = null;
    if (openingCandle) openingPriceSource = '09:15 ONE_MINUTE';
    else if (quoteOpenFallback !== null) openingPriceSource = 'MStock OHLC quote fallback';
    else if (sessionDailyCandle) openingPriceSource = 'ONE_DAY fallback';
    const previousClose = previousCloseCandle?.close ?? null;
    const openingGapPct = openingPrice !== null && previousClose !== null
      ? Math.round(((openingPrice - previousClose) / previousClose) * 10_000) / 100
      : null;
    const openingDropPct = openingCandle
      ? ((openingCandle.open - openingCandle.low) / openingCandle.open) * 100
      : null;

    return {
      ...input,
      dailyCandles,
      candles,
      previousCloseDate: previousCloseCandle?.date ?? null,
      previousClose,
      openingTime: openingCandle ? candleTime(openingCandle.time) : null,
      openingPrice,
      openingPriceSource,
      openingLow: openingCandle?.low ?? null,
      openingGapPct,
      openingDropPct,
      rank: null as number | null,
      candleCount: candles.length,
      firstCandleTime: candles.length ? candleTime(candles[0].time) : null,
      lastCandleTime: candles.length ? candleTime(candles[candles.length - 1].time) : null,
      signalEligible: false,
      rejectionReason: ''
    };
  });

  prepared
    .filter(row => row.openingGapPct !== null && row.candles.length > 0)
    .sort((a, b) => b.openingGapPct! - a.openingGapPct!)
    .forEach((row, index) => { row.rank = index + 1; });

  return prepared.map(row => {
    const rankSelected = row.rank !== null && selectedRanks.includes(row.rank);
    const dropPassed = row.openingDropPct !== null && row.openingDropPct >= openingDropThresholdPct;
    const signalEligible = rankSelected && row.openingTime !== null && dropPassed;
    let rejectionReason = '09:15 equity signal gates passed; option, entry-window, and execution gates remain separate.';

    if (!row.instrumentToken) {
      rejectionReason = 'NSE instrument token is unavailable in the current MStock Scrip Master.';
    } else if (row.previousClose === null) {
      const requiredDate = getPreviousWeekdayDate(marketDate);
      rejectionReason = `Previous-session close${requiredDate ? ` for ${requiredDate}` : ''} is unavailable. This trade cannot be verified without the correct prior-session close. Corrective action: confirm the previous NSE trading session, refresh/download or import its daily candle, then rerun verification.`;
    } else if (row.openingPrice === null) {
      rejectionReason = row.dataError || 'Session opening price is unavailable; rank could not be calculated.';
    } else if (row.candles.length === 0) {
      rejectionReason = row.dataError || 'No verified one-minute candles were returned; this stock cannot be included in the live rank universe.';
    } else if (!row.rank) {
      rejectionReason = 'This stock could not be ranked from verified opening-gap data.';
    } else if (!rankSelected) {
      rejectionReason = `Rank #${row.rank} is not selected (selected: ${selectedRanks.map(rank => `#${rank}`).join(', ')}).`;
    } else if (!row.openingTime || row.openingDropPct === null) {
      rejectionReason = row.dataError || 'The 09:15 one-minute candle is missing; opening-drop trigger cannot be verified.';
    } else if (!dropPassed) {
      rejectionReason = `09:15 opening-candle drop ${row.openingDropPct.toFixed(4)}% is below the ${openingDropThresholdPct.toFixed(4)}% threshold.`;
    }

    return { ...row, signalEligible, rejectionReason };
  });
}