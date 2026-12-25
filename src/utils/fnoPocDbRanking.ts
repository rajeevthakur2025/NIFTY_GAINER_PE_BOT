export interface FnoPocDbInstrument {
  symbol: string;
  token: string;
}

export interface FnoPocDbClose {
  symbol: string;
  close: number;
}

export interface FnoPocDbQuote {
  token: string;
  ltp: number;
}

export interface FnoPocDbMover {
  rank: number;
  symbol: string;
  instrumentToken: string;
  previousCloseDate: string;
  previousClose: number;
  ltp: number;
  change: number;
  changePct: number;
}

export interface FnoPocDbUnavailable {
  symbol: string;
  reason: string;
}

export interface FnoPocDbRanking {
  gainers: FnoPocDbMover[];
  losers: FnoPocDbMover[];
  availableCount: number;
  missingCloseCount: number;
  missingQuoteCount: number;
  unavailable: FnoPocDbUnavailable[];
}

function normalizedName(value: unknown): string {
  return String(value || '').trim().toUpperCase();
}

function roundToTwoDecimals(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function rankFnoPocDbMovers(
  eligibleInstruments: FnoPocDbInstrument[],
  closes: FnoPocDbClose[],
  quotes: FnoPocDbQuote[],
  previousCloseDate: string,
  quoteErrors: ReadonlyMap<string, string> = new Map()
): FnoPocDbRanking {
  const closeBySymbol = new Map<string, number>();
  const conflictingCloseSymbols = new Set<string>();
  for (const row of closes) {
    const symbol = normalizedName(row.symbol);
    const close = Number(row.close);
    if (!symbol || !Number.isFinite(close) || close <= 0) continue;
    const existing = closeBySymbol.get(symbol);
    if (existing !== undefined && existing !== close) {
      conflictingCloseSymbols.add(symbol);
      closeBySymbol.delete(symbol);
      continue;
    }
    if (!conflictingCloseSymbols.has(symbol)) closeBySymbol.set(symbol, close);
  }

  const ltpByToken = new Map<string, number>();
  for (const quote of quotes) {
    const token = String(quote.token || '').trim();
    const ltp = Number(quote.ltp);
    if (token && Number.isFinite(ltp) && ltp > 0 && !ltpByToken.has(token)) ltpByToken.set(token, ltp);
  }

  const unavailable: FnoPocDbUnavailable[] = [];
  const available: Omit<FnoPocDbMover, 'rank'>[] = [];
  let missingCloseCount = 0;
  let missingQuoteCount = 0;
  const seenSymbols = new Set<string>();

  for (const instrument of eligibleInstruments) {
    const symbol = normalizedName(instrument.symbol);
    const token = String(instrument.token || '').trim();
    if (!symbol || !token || seenSymbols.has(symbol)) continue;
    seenSymbols.add(symbol);

    const previousClose = conflictingCloseSymbols.has(symbol) ? undefined : closeBySymbol.get(symbol);
    const ltp = ltpByToken.get(token);
    if (previousClose === undefined) missingCloseCount++;
    if (ltp === undefined) missingQuoteCount++;

    if (previousClose === undefined || ltp === undefined) {
      const reasons = [
        previousClose === undefined
          ? `Exact NSE_EQ/EQ Bhavcopy close for ${previousCloseDate} is unavailable; no older close was used.`
          : null,
        ltp === undefined
          ? quoteErrors.get(symbol) || 'Current MStock LTP is unavailable.'
          : null
      ].filter((reason): reason is string => Boolean(reason));
      unavailable.push({ symbol, reason: reasons.join(' ') });
      continue;
    }

    const rawChange = ltp - previousClose;
    const change = roundToTwoDecimals(rawChange);
    const changePct = roundToTwoDecimals((rawChange / previousClose) * 100);
    available.push({ symbol, instrumentToken: token, previousCloseDate, previousClose, ltp, change, changePct });
  }

  const rank = (rows: typeof available, direction: 'G' | 'L'): FnoPocDbMover[] => rows
    .filter(row => direction === 'G' ? row.changePct > 0 : row.changePct < 0)
    .sort((left, right) => direction === 'G'
      ? right.changePct - left.changePct || left.symbol.localeCompare(right.symbol)
      : left.changePct - right.changePct || left.symbol.localeCompare(right.symbol))
    .map((row, index) => ({ ...row, rank: index + 1 }));

  return {
    gainers: rank(available, 'G'),
    losers: rank(available, 'L'),
    availableCount: available.length,
    missingCloseCount,
    missingQuoteCount,
    unavailable
  };
}