import { normalizeOptionStrike, parseMStockExpiryIsoDate } from './mstockOptionContract.ts';
import type { OptionScripRecord } from './mstockOptionContract.ts';

export const MSTOCK_INSTRUMENT_SEARCH_PAGE_SIZE = 25;

export interface MStockInstrumentSearchFilter {
  underlyingSymbol: string;
  spotPrice: number;
  expiryDate: string | null;
  minStrike: number;
  maxStrike: number;
}

export type MStockOptionUnderlyingResolution<T> =
  | { status: 'not-applicable' }
  | { status: 'unresolved' }
  | { status: 'ambiguous'; underlyingSymbols: string[] }
  | { status: 'resolved'; underlying: T; underlyingSymbol: string; contractAlias: string };

export interface MStockStructuredOptionSearch<T extends OptionScripRecord> {
  underlying: T;
  strike: number;
  otherTerms: string[];
  contracts: T[];
}

function normalizeInstrumentName(value: string): string {
  return String(value || '').replace(/-EQ$/i, '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
}

export function filterMStockInstrumentMasterSearch<T extends OptionScripRecord>(
  records: readonly T[],
  exchange: string,
  query: string
): T[] {
  const terms = query.split(/[\s*]+/).map(normalizeInstrumentName).filter(Boolean);
  if (terms.length === 0) return [];

  return records
    .filter(record => {
      if (record.exchange.toUpperCase() !== exchange.toUpperCase() || !/^\d{1,12}$/.test(record.token)) return false;
      const searchableText = normalizeInstrumentName([
        record.token,
        record.symbol,
        record.name,
        record.expiry,
        record.strike,
        record.lotSize,
        record.instrumentType,
        record.exchange
      ].join(' '));
      return terms.every(term => searchableText.includes(term));
    })
    .sort((a, b) => a.symbol.localeCompare(b.symbol) || a.expiry.localeCompare(b.expiry));
}

function isStockOption(record: OptionScripRecord): boolean {
  const instrumentType = String(record.instrumentType || '').trim().toUpperCase();
  const symbol = normalizeInstrumentName(record.symbol);
  const name = normalizeInstrumentName(record.name);
  return record.exchange.toUpperCase() === 'NFO' && instrumentType === 'OPTSTK' &&
    (symbol.endsWith('CE') || symbol.endsWith('PE') || name.endsWith('CE') || name.endsWith('PE'));
}

function getEquityAliases(record: OptionScripRecord): string[] {
  return Array.from(new Set([record.name, record.symbol]
    .map(normalizeInstrumentName)
    .filter(Boolean)));
}

export function parseMStockStructuredOptionSearch<T extends OptionScripRecord>(
  records: readonly T[],
  query: string
): MStockStructuredOptionSearch<T> | null {
  const rawTerms = query.split(/[\s*]+/).filter(Boolean);
  const terms = rawTerms.map(normalizeInstrumentName);
  const strikeTermIndexes = rawTerms.flatMap((term, index) => /^\d+(?:\.\d+)?$/.test(term) ? [index] : []);
  if (terms.length < 2 || strikeTermIndexes.length !== 1) return null;
  const strikeTermIndex = strikeTermIndexes[0];

  const equities = records.filter(record =>
    record.exchange.toUpperCase() === 'NSE' &&
    record.instrumentType.trim().toUpperCase() === 'EQ' &&
    /^\d{1,12}$/.test(record.token)
  );
  const equityMatches = equities.flatMap(underlying =>
    getEquityAliases(underlying)
      .filter(alias => terms.includes(alias))
      .map(alias => ({ underlying, alias }))
  );
  const uniqueUnderlyings = new Map(equityMatches.map(match => [match.underlying.token, match]));
  if (uniqueUnderlyings.size !== 1) return null;

  const { underlying, alias } = Array.from(uniqueUnderlyings.values())[0];
  const contracts = records.filter(record =>
    isStockOption(record) && findContractAlias(record, getEquityAliases(underlying)) === alias
  );
  if (contracts.length === 0) return null;

  return {
    underlying,
    strike: Number(rawTerms[strikeTermIndex]),
    otherTerms: terms.filter((term, index) => index !== strikeTermIndex && term !== alias),
    contracts
  };
}

export function filterMStockStructuredOptionSearch<T extends OptionScripRecord>(
  contracts: readonly T[],
  strike: number,
  spotPrice: number,
  otherTerms: readonly string[]
): T[] {
  const normalizedTerms = otherTerms.map(normalizeInstrumentName).filter(Boolean);
  return contracts.filter(contract => {
    const normalizedStrike = normalizeOptionStrike(Number(contract.strike), spotPrice);
    if (Math.abs(normalizedStrike - strike) > 0.0001) return false;
    const contractText = normalizeInstrumentName(`${contract.symbol} ${contract.name} ${contract.expiry}`);
    return normalizedTerms.every(term => contractText.includes(term));
  });
}

function findContractAlias(contract: OptionScripRecord, aliases: string[]): string | null {
  const contractNames = [contract.symbol, contract.name].map(normalizeInstrumentName).filter(Boolean);
  const sortedAliases = [...aliases].sort((a, b) => b.length - a.length || a.localeCompare(b));
  return sortedAliases.find(alias => contractNames.some(name =>
    name.startsWith(alias) && /^\d/.test(name.slice(alias.length))
  )) || null;
}

export function resolveMStockOptionUnderlying<T extends OptionScripRecord>(
  records: readonly T[],
  matchingContracts: readonly T[]
): MStockOptionUnderlyingResolution<T> {
  const optionMatches = matchingContracts.filter(isStockOption);
  if (optionMatches.length === 0) return { status: 'not-applicable' };

  const equities = records.filter(record =>
    record.exchange.toUpperCase() === 'NSE' &&
    record.instrumentType.trim().toUpperCase() === 'EQ' &&
    /^\d{1,12}$/.test(record.token)
  );
  const resolved = optionMatches.map(contract => {
    const matches = equities.flatMap(underlying => {
      const aliases = getEquityAliases(underlying);
      const contractAlias = findContractAlias(contract, aliases);
      return contractAlias ? [{ underlying, contractAlias }] : [];
    }).sort((a, b) => b.contractAlias.length - a.contractAlias.length || a.underlying.symbol.localeCompare(b.underlying.symbol));
    return matches[0] || null;
  });
  if (resolved.some(item => item === null)) return { status: 'unresolved' };

  const byToken = new Map<string, NonNullable<(typeof resolved)[number]>>();
  for (const item of resolved) {
    if (item) byToken.set(item.underlying.token, item);
  }
  if (byToken.size !== 1) {
    return {
      status: 'ambiguous',
      underlyingSymbols: Array.from(byToken.values()).map(item => item.underlying.symbol.replace(/-EQ$/i, '')).sort()
    };
  }

  const match = Array.from(byToken.values())[0];
  const underlyingSymbol = match.underlying.symbol.replace(/-EQ$/i, '') || match.underlying.name;
  return { status: 'resolved', underlying: match.underlying, underlyingSymbol, contractAlias: match.contractAlias };
}

export function filterMStockStockOptionContracts<T extends OptionScripRecord>(
  records: readonly T[],
  matchingContracts: readonly T[],
  underlyingSymbol: string,
  contractAlias: string,
  spotPrice: number,
  referenceDate: string
): { contracts: T[]; filter: MStockInstrumentSearchFilter } {
  const minStrike = spotPrice * 0.5;
  const maxStrike = spotPrice * 1.5;
  const normalizedAlias = normalizeInstrumentName(contractAlias || underlyingSymbol);
  const isForUnderlying = (record: T) => {
    if (!isStockOption(record)) return false;
    return [record.symbol, record.name].map(normalizeInstrumentName).some(name =>
      name.startsWith(normalizedAlias) && /^\d/.test(name.slice(normalizedAlias.length))
    );
  };
  const activeExpiryDates = records
    .filter(isForUnderlying)
    .map(record => parseMStockExpiryIsoDate(record.expiry))
    .filter((expiry): expiry is string => expiry !== null && expiry >= referenceDate)
    .sort();
  const expiryDate = activeExpiryDates[0] || null;
  const contracts = matchingContracts
    .filter(record => isForUnderlying(record) && parseMStockExpiryIsoDate(record.expiry) === expiryDate)
    .filter(record => {
      const strike = normalizeOptionStrike(Number(record.strike), spotPrice);
      return strike >= minStrike && strike <= maxStrike;
    })
    .sort((a, b) => {
      const strikeDifference = normalizeOptionStrike(Number(a.strike), spotPrice) - normalizeOptionStrike(Number(b.strike), spotPrice);
      if (strikeDifference !== 0) return strikeDifference;
      const aType = normalizeInstrumentName(a.symbol).endsWith('CE') ? 0 : 1;
      const bType = normalizeInstrumentName(b.symbol).endsWith('CE') ? 0 : 1;
      return aType - bType || a.symbol.localeCompare(b.symbol);
    });

  return {
    contracts,
    filter: { underlyingSymbol, spotPrice, expiryDate, minStrike, maxStrike }
  };
}

export function paginateMStockInstruments<T>(
  instruments: readonly T[],
  requestedPage: number,
  pageSize = MSTOCK_INSTRUMENT_SEARCH_PAGE_SIZE
): { instruments: T[]; page: number; pageSize: number; totalResults: number; totalPages: number } {
  const totalResults = instruments.length;
  const totalPages = Math.ceil(totalResults / pageSize);
  const page = totalPages === 0 ? 1 : Math.min(Math.max(1, Math.floor(requestedPage)), totalPages);
  const start = (page - 1) * pageSize;
  return {
    instruments: instruments.slice(start, start + pageSize),
    page,
    pageSize,
    totalResults,
    totalPages
  };
}