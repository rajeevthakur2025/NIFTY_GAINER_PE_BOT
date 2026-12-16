export function isValidMStockEquityQuote(
  quote: any,
  expectedToken: string,
  expectedSymbol: string
): boolean {
  if (!quote || !expectedToken || !expectedSymbol) return false;

  const exchange = String(quote.exchange ?? '').trim().toUpperCase();
  if (exchange !== 'NSE') return false;

  const token = String(quote.symbolToken ?? quote.symboltoken ?? quote.token ?? '').trim();
  if (token !== expectedToken) return false;

  const tradingSymbol = String(quote.tradingSymbol ?? quote.tradingsymbol ?? quote.symbol ?? '').trim();
  if (!tradingSymbol || tradingSymbol.toUpperCase().replace(/-EQ$/, '') !== expectedSymbol.toUpperCase()) {
    return false;
  }

  const ltp = Number(quote.ltp ?? quote.last_price);
  const open = Number(quote.open ?? quote.ohlc?.open);
  const high = Number(quote.high ?? quote.ohlc?.high);
  const low = Number(quote.low ?? quote.ohlc?.low);
  const close = Number(quote.close ?? quote.ohlc?.close);

  if (![ltp, open, high, low, close].every(value => Number.isFinite(value) && value > 0)) {
    return false;
  }

  return low <= open && low <= ltp && high >= open && high >= ltp && high >= low;
}

export interface VerifiedIntradayCandle {
  time: string;
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export const LIVE_CANDLE_MAX_AGE_MS = 2 * 60 * 1000;
export const LIVE_SCANNER_MIN_CANDLES = 21;

export function formatMStockProviderError(response: unknown): string | null {
  if (!response || typeof response !== 'object') return null;
  const body = response as Record<string, unknown>;
  const message = typeof body.message === 'string' ? body.message : '';
  const errorCode = typeof body.errorcode === 'string' ? body.errorcode : '';
  const clean = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400);
  const safeMessage = clean(message);
  const safeErrorCode = clean(errorCode);
  if (!safeMessage && !safeErrorCode) return null;
  return [safeErrorCode, safeMessage].filter(Boolean).join(': ');
}

function parseMStockIstTimestamp(value: unknown): { date: string; time: string; timestamp: number } | null {
  const raw = String(value ?? '').trim();
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i);
  if (!match) return null;

  const [, date, hourText, minuteText, secondText = '0', zone] = match;
  const [year, month, day] = date.split('-').map(Number);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const dateCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    dateCheck.getUTCFullYear() !== year || dateCheck.getUTCMonth() !== month - 1 || dateCheck.getUTCDate() !== day ||
    hour > 23 || minute > 59 || second > 59
  ) return null;

  const secondIso = secondText.padStart(2, '0');
  const normalizedZone = zone?.toUpperCase() === 'Z'
    ? 'Z'
    : zone?.replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
  const timestamp = zone
    ? Date.parse(`${date}T${hourText}:${minuteText}:${secondIso}${normalizedZone}`)
    : Date.UTC(year, month - 1, day, hour, minute, second) - 330 * 60 * 1000;
  if (!Number.isFinite(timestamp)) return null;
  const istDate = new Date(timestamp + 330 * 60 * 1000);
  const istTime = istDate.toISOString();

  return {
    date: istTime.slice(0, 10),
    time: istTime.slice(11, 19),
    timestamp
  };
}

export function getIstDateString(timestamp = Date.now()): string {
  return new Date(timestamp + 330 * 60 * 1000).toISOString().slice(0, 10);
}

export function isFreshMStockCandle(
  marketDate: unknown,
  timestamp: unknown,
  now = Date.now(),
  maxAgeMs = LIVE_CANDLE_MAX_AGE_MS
): boolean {
  const parsedTimestamp = Number(timestamp);
  return Boolean(
    typeof marketDate === 'string' &&
    marketDate === getIstDateString(now) &&
    Number.isFinite(parsedTimestamp) &&
    parsedTimestamp > 0 &&
    parsedTimestamp <= now &&
    now - parsedTimestamp <= maxAgeMs
  );
}

export function isFreshMStockCandleSeries(
  candles: Array<{ time: string; timestamp?: number }>,
  now = Date.now(),
  maxAgeMs = LIVE_CANDLE_MAX_AGE_MS
): boolean {
  if (!Array.isArray(candles) || !candles.length) return false;
  const expectedDate = getIstDateString(now);
  const validHistory = candles.every(candle => {
    if (!candle || typeof candle.time !== 'string') return false;
    const timestamp = Number(candle.timestamp);
    return Boolean(
      candle.time.slice(0, 10) === expectedDate &&
      Number.isFinite(timestamp) &&
      timestamp > 0 &&
      timestamp <= now
    );
  });
  const latest = candles[candles.length - 1];
  return validHistory && isFreshMStockCandle(latest.time.slice(0, 10), latest.timestamp, now, maxAgeMs);
}

export function getMStockCandleIstDate(value: unknown): string | null {
  return parseMStockIstTimestamp(value)?.date || null;
}

export function getMStockCandleIstDateTime(value: unknown): { date: string; time: string; timestamp: number } | null {
  return parseMStockIstTimestamp(value);
}

export function validateMStockIntradayCandles(
  rawCandles: unknown,
  expectedDate: string,
  now = Date.now(),
  maxAgeMs = LIVE_CANDLE_MAX_AGE_MS
): { candles: VerifiedIntradayCandle[]; lastCandle: VerifiedIntradayCandle | null; error: string | null } {
  if (!Array.isArray(rawCandles)) {
    return { candles: [], lastCandle: null, error: 'MStock intraday candle response is missing.' };
  }

  const parsed = rawCandles.flatMap((raw): VerifiedIntradayCandle[] => {
    if (!Array.isArray(raw) || raw.length < 6) return [];
    const parsedTime = parseMStockIstTimestamp(raw[0]);
    if (!parsedTime || parsedTime.date !== expectedDate) return [];

    const [open, high, low, close, volume] = raw.slice(1, 6).map(Number);
    if (
      ![open, high, low, close, volume].every(Number.isFinite) ||
      open <= 0 || high <= 0 || low <= 0 || close <= 0 || volume < 0 ||
      high < Math.max(open, close, low) || low > Math.min(open, close, high)
    ) return [];

    const minuteOfDay = Number(parsedTime.time.slice(0, 2)) * 60 + Number(parsedTime.time.slice(3, 5));
    if (minuteOfDay < 9 * 60 + 15 || minuteOfDay > 15 * 60 + 30 || parsedTime.timestamp > now) return [];

    return [{ time: parsedTime.time, timestamp: parsedTime.timestamp, open, high, low, close, volume }];
  });

  const uniqueByTimestamp = new Map<number, VerifiedIntradayCandle>();
  for (const candle of parsed) uniqueByTimestamp.set(candle.timestamp, candle);
  const candles = Array.from(uniqueByTimestamp.values()).sort((a, b) => a.timestamp - b.timestamp);
  const lastCandle = candles[candles.length - 1] || null;

  if (!lastCandle) {
    return { candles: [], lastCandle: null, error: `No valid MStock candles dated ${expectedDate} were returned.` };
  }
  if (now - lastCandle.timestamp > maxAgeMs) {
    return { candles: [], lastCandle: null, error: `Latest MStock candle is older than ${Math.round(maxAgeMs / 1000)} seconds.` };
  }

  return { candles, lastCandle, error: null };
}

export function mergeMStockSessionCandles(
  prefixCandles: VerifiedIntradayCandle[],
  liveCandles: VerifiedIntradayCandle[]
): VerifiedIntradayCandle[] {
  const byTimestamp = new Map<number, VerifiedIntradayCandle>();
  for (const candle of prefixCandles) {
    if (candle && Number.isFinite(candle.timestamp)) {
      byTimestamp.set(candle.timestamp, candle);
    }
  }
  for (const candle of liveCandles) {
    if (candle && Number.isFinite(candle.timestamp)) {
      byTimestamp.set(candle.timestamp, candle);
    }
  }
  return Array.from(byTimestamp.values()).sort((a, b) => a.timestamp - b.timestamp);
}

export function needsSessionPrefixBackfill(
  liveCandles: VerifiedIntradayCandle[],
  cachedPrefix?: VerifiedIntradayCandle[]
): boolean {
  if (!liveCandles.length) return false;
  if (liveCandles[0].time === '09:15:00') return false;
  if (!cachedPrefix || cachedPrefix.length === 0) return true;
  if (cachedPrefix[0].time !== '09:15:00') return true;
  const lastCachedTs = cachedPrefix[cachedPrefix.length - 1].timestamp;
  return liveCandles[0].timestamp - lastCachedTs > 120_000;
}