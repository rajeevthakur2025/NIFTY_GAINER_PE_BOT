import { normalizeOptionStrike, parseMStockExpiryIsoDate } from './mstockOptionContract.ts';

export interface MStockOptionChainExpiry {
  epoch: number;
  date: string;
}

export interface MStockOptionChainInstrument {
  token: string;
  symbol: string;
  name: string;
  expiry: string;
  strike: number;
  lotSize: number;
  instrumentType: string;
  exchange: string;
}

export interface MStockOptionChainLeg {
  token: string;
  symbol: string;
  lotSize: number;
  ltp: number | null;
  openInterest: number | null;
  volume: number | null;
}

export interface MStockOptionChainRow {
  strike: number;
  call: MStockOptionChainLeg | null;
  put: MStockOptionChainLeg | null;
}

export function buildMStockOptionChainMasterRequest() {
  return {
    method: 'GET' as const,
    path: '/openapi/typeb/getoptionchainmaster/2'
  };
}

export function buildMStockOptionChainRequest(expiryEpoch: number, underlyingToken: string) {
  const token = String(underlyingToken || '').trim();
  if (!Number.isSafeInteger(expiryEpoch) || expiryEpoch <= 0) {
    throw new Error('Choose a valid option expiry.');
  }
  if (!/^\d{1,12}$/.test(token)) {
    throw new Error('Choose a valid underlying token from the MStock ScripMaster.');
  }
  return {
    method: 'GET' as const,
    path: `/openapi/typeb/GetOptionChain/2/${expiryEpoch}/${token}`
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function getProviderData(value: unknown): Record<string, unknown> | null {
  const root = asRecord(value);
  return asRecord(root?.data) || root;
}

function formatMStockExpiryDate(epoch: number): string | null {
  if (!Number.isSafeInteger(epoch) || epoch <= 0) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date(epoch * 1000));
  const dateParts = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return dateParts.year && dateParts.month && dateParts.day
    ? `${dateParts.year}-${dateParts.month}-${dateParts.day}`
    : null;
}

export function parseMStockOptionChainExpiries(
  response: unknown,
  underlyingToken: string,
  nowMs = Date.now()
): MStockOptionChainExpiry[] {
  const data = getProviderData(response);
  const expiryMap = asRecord(data?.dctExp);
  if (!data || !expiryMap || !/^\d{1,12}$/.test(String(underlyingToken || ''))) return [];

  const expiryIds = new Set<string>();
  for (const sectionName of ['OPTIDX', 'OFSTK']) {
    const section = data[sectionName];
    if (!Array.isArray(section)) continue;
    for (const row of section) {
      const fields = (Array.isArray(row) ? row : String(row || '').split(',')).map(value => String(value).trim());
      if (fields.length < 3 || fields[1] !== String(underlyingToken)) continue;
      for (const expiryId of fields.slice(2)) {
        if (/^\d+$/.test(expiryId)) expiryIds.add(expiryId);
      }
    }
  }

  const nowEpoch = Math.floor(nowMs / 1000);
  return Array.from(expiryIds)
    .map(id => ({ epoch: Number(expiryMap[id]), date: formatMStockExpiryDate(Number(expiryMap[id])) }))
    .filter((expiry): expiry is { epoch: number; date: string } =>
      Number.isSafeInteger(expiry.epoch) && expiry.epoch >= nowEpoch && Boolean(expiry.date)
    )
    .sort((a, b) => a.epoch - b.epoch);
}

function getProviderQuoteToken(quote: Record<string, unknown>): string {
  return String(quote.symboltoken ?? quote.symbol_token ?? quote.instrument_token ?? quote.token ?? '').trim();
}

function getNullableNumber(...values: unknown[]): number | null {
  for (const value of values) {
    const number = Number(value);
    if (value !== null && value !== undefined && value !== '' && Number.isFinite(number) && number >= 0) return number;
  }
  return null;
}

function getOptionType(instrument: MStockOptionChainInstrument): 'CE' | 'PE' | null {
  const symbol = String(instrument.symbol || '').trim().toUpperCase();
  if (symbol.endsWith('CE')) return 'CE';
  if (symbol.endsWith('PE')) return 'PE';
  return null;
}

function getQuoteMap(quotes: unknown): Map<string, Record<string, unknown>> {
  const list = Array.isArray(quotes) ? quotes : [];
  const byToken = new Map<string, Record<string, unknown>>();
  for (const item of list) {
    const quote = asRecord(item);
    if (!quote) continue;
    const token = getProviderQuoteToken(quote);
    if (/^\d{1,12}$/.test(token)) byToken.set(token, quote);
  }
  return byToken;
}

export function selectMStockOptionChainRows(
  response: unknown,
  spotPrice: number,
  underlyingSymbol: string,
  instruments: readonly MStockOptionChainInstrument[],
  quotes: unknown,
  expiryDate: string,
  maxRows = 21
): MStockOptionChainRow[] {
  if (!Number.isFinite(spotPrice) || spotPrice <= 0 || !String(underlyingSymbol || '').trim() || !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) return [];
  const data = getProviderData(response);
  if (!data) return [];

  const expectedUnderlying = underlyingSymbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const instrumentsByToken = new Map(instruments.map(instrument => [String(instrument.token), instrument]));
  const quotesByToken = getQuoteMap(quotes);
  const rowsByStrike = new Map<number, MStockOptionChainRow>();

  const addLegs = (field: 'call' | 'put', optionType: 'CE' | 'PE') => {
    const entries = data[field];
    if (!Array.isArray(entries)) return;
    for (const entry of entries) {
      const columns = (Array.isArray(entry) ? entry : String(entry || '').split(',')).map(value => String(value).trim());
      const token = columns[0] || '';
      const providerStrike = Number(columns[1]);
      if (!/^\d{1,12}$/.test(token) || !Number.isFinite(providerStrike) || providerStrike <= 0) continue;
      const instrument = instrumentsByToken.get(token);
      if (!instrument || instrument.exchange.toUpperCase() !== 'NFO' || !instrument.instrumentType.toUpperCase().startsWith('OPT')) continue;
      if (parseMStockExpiryIsoDate(instrument.expiry) !== expiryDate || getOptionType(instrument) !== optionType) continue;
      const instrumentName = String(instrument.name || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      const instrumentSymbol = String(instrument.symbol || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!instrumentName.startsWith(expectedUnderlying) && !instrumentSymbol.startsWith(expectedUnderlying)) continue;

      const strike = normalizeOptionStrike(instrument.strike, spotPrice);
      const chainStrike = normalizeOptionStrike(providerStrike, spotPrice);
      if (!Number.isFinite(strike) || strike <= 0 || Math.abs(strike - chainStrike) > Math.max(0.01, strike * 0.0001)) continue;

      const row = rowsByStrike.get(strike) || { strike, call: null, put: null };
      const quote = quotesByToken.get(token);
      const leg: MStockOptionChainLeg = {
        token,
        symbol: instrument.symbol,
        lotSize: Number(instrument.lotSize) || 0,
        ltp: quote ? getNullableNumber(quote.ltp, quote.last_price, quote.lastPrice) : null,
        openInterest: quote ? getNullableNumber(quote.oi, quote.open_interest, quote.openInterest) : null,
        volume: quote ? getNullableNumber(quote.volume, quote.traded_volume) : null
      };
      row[field] = leg;
      rowsByStrike.set(strike, row);
    }
  };

  addLegs('call', 'CE');
  addLegs('put', 'PE');
  const rows = Array.from(rowsByStrike.values()).sort((a, b) => a.strike - b.strike);
  const rowLimit = Math.max(1, Math.min(101, Math.floor(maxRows)));
  if (rows.length <= rowLimit) return rows;

  let atmIndex = 0;
  for (let index = 1; index < rows.length; index += 1) {
    if (Math.abs(rows[index].strike - spotPrice) < Math.abs(rows[atmIndex].strike - spotPrice)) atmIndex = index;
  }
  const start = Math.max(0, Math.min(atmIndex - Math.floor(rowLimit / 2), rows.length - rowLimit));
  return rows.slice(start, start + rowLimit);
}