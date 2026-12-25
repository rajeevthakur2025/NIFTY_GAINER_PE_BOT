export type MStockMarketMoversExchange = 'NSE' | 'BSE';
export type MStockMarketMoversDirection = 'G' | 'L';

export interface MStockMarketMoverIndex {
  securityIdCode: number;
  nseName: string;
  bseName: string | null;
}

export interface MStockMarketMover {
  symbol: string;
  companyName: string;
  exchange: string;
  securityId: string;
  ltp: number | null;
  change: number | null;
  changePct: number | null;
  volume: number | null;
  series: string;
  isin: string;
}

export interface FnoMarketMoverInstrument {
  symbol: string;
  token: string;
}

export interface FnoMarketMoverCandidate {
  rank: number;
  symbol: string;
  instrumentToken: string;
  securityId: string;
  scanPrice: number | null;
  changePct: number;
}

export interface FnoMarketMoverRanking {
  ranked: FnoMarketMoverCandidate[];
  matchedFnoCount: number;
  invalidEligibleSymbols: string[];
}

export interface FnoPocMarketMover {
  rank: number;
  symbol: string;
  companyName: string;
  instrumentToken: string;
  securityId: string;
  ltp: number | null;
  changePct: number;
}

export interface FnoPocMarketMoverRanking {
  ranked: FnoPocMarketMover[];
  matchedFnoCount: number;
  invalidEligibleSymbols: string[];
}

export const MSTOCK_MARKET_MOVER_INDICES: MStockMarketMoverIndex[] = [
  { securityIdCode: 0, nseName: 'All stocks', bseName: 'All stocks' },
  { securityIdCode: 1, nseName: 'NIFTY MIDCAP 150', bseName: 'BSE DSI' },
  { securityIdCode: 2, nseName: 'NIFTY SMALLCAP 250', bseName: 'BSE EVI' },
  { securityIdCode: 3, nseName: 'NIFTY SMALLCAP 100', bseName: 'BSE LVI' },
  { securityIdCode: 4, nseName: 'NIFTY MIDSMALLCAP 400', bseName: 'BSE MOI' },
  { securityIdCode: 5, nseName: 'NIFTY100 EQUAL WEIGHT', bseName: 'SENSEX' },
  { securityIdCode: 6, nseName: 'NIFTY100 LOW VOLATILITY 30', bseName: 'BSE PBI' },
  { securityIdCode: 7, nseName: 'NIFTY ALPHA 50', bseName: 'ESG100' },
  { securityIdCode: 8, nseName: 'NIFTY 50', bseName: 'LCTMCI' },
  { securityIdCode: 9, nseName: 'NIFTY AUTO', bseName: 'LMI250' },
  { securityIdCode: 10, nseName: 'NIFTY PRIVATE BANK', bseName: 'MID150' },
  { securityIdCode: 11, nseName: 'NIFTY MID LIQ 15', bseName: 'MSL400' },
  { securityIdCode: 12, nseName: 'NIFTY 100', bseName: 'MIDCAP' },
  { securityIdCode: 13, nseName: 'NIFTY 200', bseName: 'BSE100' },
  { securityIdCode: 14, nseName: 'NIFTY 500', bseName: 'BSE200' },
  { securityIdCode: 15, nseName: 'NIFTY MIDCAP 50', bseName: 'BSE500' },
  { securityIdCode: 16, nseName: 'INDIA VIX', bseName: 'AUTO' },
  { securityIdCode: 17, nseName: 'NIFTY SMALLCAP 50', bseName: 'BANKEX' },
  { securityIdCode: 18, nseName: 'NIFTY BANK', bseName: 'BSE CD' },
  { securityIdCode: 19, nseName: 'FINNIFTY', bseName: 'BSE CG' },
  { securityIdCode: 20, nseName: 'NIFTY FMCG', bseName: 'BSE FMC' },
  { securityIdCode: 21, nseName: 'NIFTY IT', bseName: 'BSE HC' },
  { securityIdCode: 22, nseName: 'NIFTY MEDIA', bseName: 'BSE IT' },
  { securityIdCode: 23, nseName: 'NIFTY METAL', bseName: 'METAL' },
  { securityIdCode: 24, nseName: 'NIFTY PHARMA', bseName: 'OILGAS' },
  { securityIdCode: 25, nseName: 'NIFTY PSU BANK', bseName: 'POWER' },
  { securityIdCode: 26, nseName: 'NIFTY REALTY', bseName: 'BSE PSU' },
  { securityIdCode: 27, nseName: 'NIFTY100 LIQ 15', bseName: 'REALTY' },
  { securityIdCode: 28, nseName: 'NIFTY MIDCAP 100', bseName: 'TECK' },
  { securityIdCode: 29, nseName: 'NIFTY NEXT 50', bseName: 'BSEQUI' },
  { securityIdCode: 30, nseName: 'NIFTY COMMODITIES', bseName: 'SMLCAP' },
  { securityIdCode: 31, nseName: 'NIFTY CONSUMPTION', bseName: 'SNSX50' },
  { securityIdCode: 32, nseName: 'NIFTY PSE', bseName: 'ALLCAP' },
  { securityIdCode: 33, nseName: 'NIFTY ENERGY', bseName: 'INFRA' },
  { securityIdCode: 34, nseName: 'NIFTY INFRA', bseName: 'CPSE' },
  { securityIdCode: 35, nseName: 'NIFTY MNC', bseName: 'MFG' },
  { securityIdCode: 36, nseName: 'NIFTY CPSE', bseName: 'UTILS' },
  { securityIdCode: 37, nseName: 'NIFTY SERVICES SECTOR', bseName: 'TELCOM' },
  { securityIdCode: 38, nseName: 'NIFTY DIVIDEND OPPORTUNITIES 50', bseName: 'SMLSEL' },
  { securityIdCode: 39, nseName: 'NIFTY GROWTH SECTORS 15', bseName: 'BASMTR' },
  { securityIdCode: 40, nseName: 'NIFTY50 VALUE 20', bseName: 'ENERGY' },
  { securityIdCode: 41, nseName: 'NIFTY100 QUALITY 30', bseName: 'FIN' },
  { securityIdCode: 42, nseName: 'NIFTY MID SELECT', bseName: 'LRGCAP' },
  { securityIdCode: 43, nseName: 'NIFTY TATA GROUP 25 PERCENT CAP', bseName: 'MIDSEL' },
  { securityIdCode: 44, nseName: 'NIFTY500 MULTICAP INDIA MANUFACTURING 50:30:20', bseName: 'CDGS' },
  { securityIdCode: 45, nseName: 'NIFTY500 MULTICAP MANUFACTURING 50:30:20', bseName: 'INDSTR' },
  { securityIdCode: 46, nseName: 'NIFTY MIDSMALL HEALTHCARE', bseName: 'BHRT22' },
  { securityIdCode: 47, nseName: 'NIFTY INDIA DEFENCE', bseName: 'GREENX' },
  { securityIdCode: 48, nseName: 'NIFTY INDIA TOURISM', bseName: 'BSEIPO' },
  { securityIdCode: 49, nseName: 'NIFTY CAPITAL MARKETS', bseName: 'SMEIPO' },
  { securityIdCode: 50, nseName: 'NIFTY500 MOMENTUM 50', bseName: 'CARBON' },
  { securityIdCode: 51, nseName: 'NIFTY MIDSMALLCAP400 MOMENTUM QUALITY 100', bseName: 'DFRGRI' },
  { securityIdCode: 52, nseName: 'NIFTY SMALLCAP250 MOMENTUM QUALITY 100', bseName: 'SML250' },
  { securityIdCode: 53, nseName: 'NIFTY TOP 10 EQUAL WEIGHT', bseName: 'SNXT50' },
  { securityIdCode: 54, nseName: 'NIFTY BHARAT BOND INDEX - APRIL 2025', bseName: 'COMMODITIES' },
  { securityIdCode: 55, nseName: 'NIFTY BHARAT BOND INDEX - APRIL 2030', bseName: 'DOLLEX200' },
  { securityIdCode: 56, nseName: 'NIFTY BHARAT BOND INDEX - APRIL 2031', bseName: 'SERVICES' },
  { securityIdCode: 57, nseName: 'NIFTY BHARAT BOND INDEX - APRIL 2032', bseName: null },
  { securityIdCode: 58, nseName: 'NIFTY BHARAT BOND INDEX - APRIL 2033', bseName: null },
  { securityIdCode: 59, nseName: 'NIFTY CONSUMER DURABLES', bseName: null },
  { securityIdCode: 60, nseName: 'NIFTY FINANCIAL SERVICES', bseName: null },
  { securityIdCode: 61, nseName: 'NIFTY OIL AND GAS', bseName: null },
  { securityIdCode: 62, nseName: 'NIFTY HEALTHCARE INDEX', bseName: null },
  { securityIdCode: 63, nseName: 'NIFTY LARGEMIDCAP 250', bseName: null }
];

export interface MStockMarketMoversRequest {
  method: 'POST';
  path: '/openapi/typea/losergainer';
  body: {
    Exchange: 1 | 4;
    SecurityIdCode: number;
    segment: 1 | 2;
    TypeFlag: MStockMarketMoversDirection;
  };
}

export function buildMStockMarketMoversAuthorizationHeader(apiKey: string, accessToken: string): string {
  return `token ${apiKey}:${accessToken}`;
}

export function encodeMStockMarketMoversBody(body: MStockMarketMoversRequest['body']): string {
  return new URLSearchParams({
    Exchange: String(body.Exchange),
    SecurityIdCode: String(body.SecurityIdCode),
    segment: String(body.segment),
    TypeFlag: body.TypeFlag
  }).toString();
}

export function getMStockMarketMoverIndices(exchange: MStockMarketMoversExchange): Array<{ code: number; name: string }> {
  return MSTOCK_MARKET_MOVER_INDICES.flatMap(index => {
    const name = exchange === 'NSE' ? index.nseName : index.bseName;
    return name ? [{ code: index.securityIdCode, name }] : [];
  });
}

export function buildMStockMarketMoversRequest(
  exchange: string,
  securityIdCode: string | number,
  direction: string
): MStockMarketMoversRequest {
  const normalizedExchange = String(exchange || '').trim().toUpperCase();
  if (normalizedExchange !== 'NSE' && normalizedExchange !== 'BSE') {
    throw new Error(`Unsupported market movers exchange: ${exchange}`);
  }

  const parsedCode = Number(securityIdCode);
  if (!Number.isInteger(parsedCode) || !getMStockMarketMoverIndices(normalizedExchange).some(index => index.code === parsedCode)) {
    throw new Error(`Unsupported ${normalizedExchange} market movers index: ${securityIdCode}`);
  }

  const typeFlag = String(direction || '').trim().toUpperCase();
  if (typeFlag !== 'G' && typeFlag !== 'L') {
    throw new Error(`Unsupported market movers direction: ${direction}`);
  }

  const isNse = normalizedExchange === 'NSE';
  return {
    method: 'POST',
    path: '/openapi/typea/losergainer',
    body: {
      Exchange: isNse ? 1 : 4,
      SecurityIdCode: parsedCode,
      segment: isNse ? 1 : 2,
      TypeFlag: typeFlag
    }
  };
}

function parseFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function normalizeMStockMarketMoversResponse(payload: any): MStockMarketMover[] {
  if (payload?.status !== true) {
    const message = String(payload?.message || payload?.error || 'MStock did not return market movers.').trim();
    const errorCode = String(payload?.errorcode || '').trim();
    throw new Error(errorCode ? `${message} (${errorCode})` : message);
  }

  if (!Array.isArray(payload.data)) {
    throw new Error('MStock returned an invalid market movers response.');
  }

  return payload.data.flatMap((row: any) => {
    const symbol = String(row?.symbol || row?.trading_symbol || '').trim();
    if (!symbol) return [];
    return [{
      symbol,
      companyName: String(row?.symbol_name || row?.display_name || '').trim(),
      exchange: String(row?.exchange || '').trim().toUpperCase(),
      securityId: String(row?.security_id ?? row?.securityId ?? '').trim(),
      ltp: parseFiniteNumber(row?.ltp),
      change: parseFiniteNumber(row?.change),
      changePct: parseFiniteNumber(row?.per_change ?? row?.perChange),
      volume: parseFiniteNumber(row?.volume),
      series: String(row?.series || '').trim(),
      isin: String(row?.isin || '').trim()
    }];
  });
}

export function rankFnoMarketMoversForUniverse(
  movers: MStockMarketMover[],
  eligibleInstruments: FnoMarketMoverInstrument[]
): FnoMarketMoverRanking {
  const instrumentByToken = new Map(eligibleInstruments.map(instrument => [String(instrument.token).trim(), instrument]));
  const instrumentBySymbol = new Map(eligibleInstruments.map(instrument => [instrument.symbol.trim().toUpperCase(), instrument]));
  const matchedSymbols = new Set<string>();
  const invalidEligibleSymbols = new Set<string>();
  const candidates: Array<Omit<FnoMarketMoverCandidate, 'rank'>> = [];

  for (const mover of movers) {
    if (mover.exchange && mover.exchange !== 'NSE') continue;
    const instrument = instrumentByToken.get(String(mover.securityId).trim()) ||
      instrumentBySymbol.get(mover.symbol.trim().toUpperCase());
    if (!instrument) continue;
    matchedSymbols.add(instrument.symbol);
    if (mover.changePct === null || !Number.isFinite(mover.changePct)) {
      invalidEligibleSymbols.add(instrument.symbol);
      continue;
    }
    if (mover.changePct >= 0) continue;
    candidates.push({
      symbol: instrument.symbol,
      instrumentToken: instrument.token,
      securityId: mover.securityId,
      scanPrice: mover.ltp,
      changePct: mover.changePct
    });
  }

  candidates.sort((left, right) => left.changePct - right.changePct || left.symbol.localeCompare(right.symbol));
  const seenSymbols = new Set<string>();
  const ranked = candidates.flatMap(candidate => {
    if (seenSymbols.has(candidate.symbol)) return [];
    seenSymbols.add(candidate.symbol);
    return [{ ...candidate, rank: seenSymbols.size }];
  });

  return {
    ranked,
    matchedFnoCount: matchedSymbols.size,
    invalidEligibleSymbols: Array.from(invalidEligibleSymbols).sort()
  };
}

export function normalizeFnoPocProviderChangePct(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  return Math.round((parsed / 10) * 100) / 100;
}

export function rankFnoPocMarketMovers(
  movers: MStockMarketMover[],
  eligibleInstruments: FnoMarketMoverInstrument[],
  direction: MStockMarketMoversDirection
): FnoPocMarketMoverRanking {
  const instrumentByToken = new Map(eligibleInstruments.map(instrument => [String(instrument.token).trim(), instrument]));
  const instrumentBySymbol = new Map(eligibleInstruments.map(instrument => [instrument.symbol.trim().toUpperCase(), instrument]));
  const matchedSymbols = new Set<string>();
  const invalidEligibleSymbols = new Set<string>();
  const seenSymbols = new Set<string>();
  const candidates: Omit<FnoPocMarketMover, 'rank'>[] = [];

  for (const mover of movers) {
    if (mover.exchange && mover.exchange !== 'NSE') continue;
    const instrument = instrumentByToken.get(String(mover.securityId || '').trim()) ||
      instrumentBySymbol.get(String(mover.symbol || '').trim().toUpperCase());
    if (!instrument) continue;

    matchedSymbols.add(instrument.symbol);
    const changePct = normalizeFnoPocProviderChangePct(mover.changePct);
    if (changePct === null) {
      invalidEligibleSymbols.add(instrument.symbol);
      continue;
    }
    if ((direction === 'G' && changePct <= 0) || (direction === 'L' && changePct >= 0)) continue;
    if (seenSymbols.has(instrument.symbol)) continue;
    seenSymbols.add(instrument.symbol);

    candidates.push({
      symbol: instrument.symbol,
      companyName: mover.companyName || instrument.symbol,
      instrumentToken: instrument.token,
      securityId: mover.securityId,
      ltp: mover.ltp,
      changePct
    });
  }

  candidates.sort((a, b) => direction === 'G'
    ? b.changePct - a.changePct || a.symbol.localeCompare(b.symbol)
    : a.changePct - b.changePct || a.symbol.localeCompare(b.symbol));

  return {
    ranked: candidates.map((candidate, index) => ({ ...candidate, rank: index + 1 })),
    matchedFnoCount: matchedSymbols.size,
    invalidEligibleSymbols: Array.from(invalidEligibleSymbols).sort((a, b) => a.localeCompare(b))
  };
}