export interface OptionScripRecord {
  token: string;
  symbol: string;
  name: string;
  expiry: string;
  strike: number;
  lotSize: number;
  instrumentType: string;
  exchange: string;
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function isValidIsoCalendarDate(year: number, monthIndex: number, day: number): boolean {
  if (monthIndex < 0 || monthIndex > 11 || day < 1 || day > 31 || year < 2000 || year > 2100) {
    return false;
  }
  const probe = new Date(Date.UTC(year, monthIndex, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === monthIndex &&
    probe.getUTCDate() === day
  );
}

/**
 * Normalizes any MStock ScripMaster expiry string (e.g. "29Dec2026", "29-DEC-2026",
 * "2026-12-29", "29DEC26", "20261229") to an IST YYYY-MM-DD date string without
 * relying on host-timezone Date.parse() quirks.
 */
export function parseMStockExpiryIsoDate(expiry: string): string | null {
  const s = String(expiry || '').trim().toUpperCase();
  if (!s) return null;

  const isoMatch = s.match(/^(\d{4})[-/](\d{2})[-/](\d{2})/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]) - 1;
    const day = Number(isoMatch[3]);
    if (isValidIsoCalendarDate(year, month, day)) {
      return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    return null;
  }

  const compactMatch = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compactMatch) {
    const year = Number(compactMatch[1]);
    const month = Number(compactMatch[2]) - 1;
    const day = Number(compactMatch[3]);
    if (isValidIsoCalendarDate(year, month, day)) {
      return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    return null;
  }

  const textMatch = s.match(/^(\d{1,2})[-\s]?([A-Z]{3})[-\s]?(\d{2,4})$/);
  if (textMatch) {
    const day = Number(textMatch[1]);
    const monIdx = MONTHS.indexOf(textMatch[2]);
    const yrRaw = Number(textMatch[3]);
    const year = yrRaw < 100 ? 2000 + yrRaw : yrRaw;
    if (isValidIsoCalendarDate(year, monIdx, day)) {
      return `${year}-${String(monIdx + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    return null;
  }

  const parsedMs = Date.parse(s);
  if (Number.isFinite(parsedMs)) {
    return new Date(parsedMs + 330 * 60 * 1000).toISOString().slice(0, 10);
  }
  return null;
}

export function normalizeOptionStrike(rawStrike: number, spotRef: number): number {
  if (!Number.isFinite(rawStrike) || rawStrike <= 0) return 0;
  if (spotRef > 0 && rawStrike > spotRef * 20) {
    return rawStrike / 100;
  }
  return rawStrike;
}

/**
 * Selects the nearest active expiry >= refIstDate.
 * Keeps expiry-day contracts valid through 15:30 IST and rolls forward cleanly
 * the next trading day regardless of weekday shifts (Tuesday/Thursday/holiday moves).
 */
export function selectNearestActiveExpiry(expiries: string[], refIstDate: string): string | null {
  const unique = Array.from(new Set(expiries.map(e => String(e || '').trim()).filter(Boolean)));
  if (unique.length === 0) return null;

  const parsed = unique
    .map(raw => ({ raw, iso: parseMStockExpiryIsoDate(raw) }))
    .filter((item): item is { raw: string; iso: string } => item.iso !== null)
    .sort((a, b) => a.iso.localeCompare(b.iso));

  const active = parsed.find(item => item.iso >= refIstDate);
  if (active) return active.raw;

  return parsed.length === 0 ? unique[0] : null;
}

export function findPeCandidatesForUnderlying<T extends OptionScripRecord>(
  records: T[],
  underlyingSymbol: string,
  optionsExchange: 'NFO' | 'BFO' = 'NFO'
): T[] {
  const symUpper = underlyingSymbol.trim().toUpperCase();
  if (!symUpper) return [];

  return records.filter(record => {
    if (record.exchange !== optionsExchange) return false;
    const symUp = record.symbol.toUpperCase();
    const nameUp = record.name.toUpperCase();
    const instUp = record.instrumentType.toUpperCase();
    const isPe = symUp.endsWith('PE') || nameUp.endsWith('PE');
    const matchesUnderlying =
      nameUp === symUpper ||
      symUp === symUpper ||
      (nameUp.startsWith(symUpper) && instUp.startsWith('OPT'));
    return isPe && matchesUnderlying && record.strike > 0 && Boolean(record.token);
  });
}

export function selectNearestAtmPeContract<T extends OptionScripRecord>(
  records: T[],
  underlyingSymbol: string,
  spotPrice: number,
  refIstDate: string,
  optionsExchange: 'NFO' | 'BFO' = 'NFO'
): { contract: T; targetExpiry: string; normalizedStrike: number } | null {
  if (!Number.isFinite(spotPrice) || spotPrice <= 0) return null;
  const peCandidates = findPeCandidatesForUnderlying(records, underlyingSymbol, optionsExchange);
  if (peCandidates.length === 0) return null;

  const targetExpiry = selectNearestActiveExpiry(
    peCandidates.map(c => c.expiry),
    refIstDate
  );
  if (!targetExpiry) return null;

  const expiryPool = peCandidates.filter(c => c.expiry === targetExpiry);
  if (expiryPool.length === 0) return null;

  const contract = expiryPool.reduce((best, cur) =>
    Math.abs(normalizeOptionStrike(cur.strike, spotPrice) - spotPrice) <
    Math.abs(normalizeOptionStrike(best.strike, spotPrice) - spotPrice)
      ? cur
      : best
  );

  return {
    contract,
    targetExpiry,
    normalizedStrike: normalizeOptionStrike(contract.strike, spotPrice)
  };
}

export function resolveNfoLotSize<T extends OptionScripRecord>(
  records: T[],
  symbol: string,
  refIstDate: string,
  preferredRecord?: T | null
): number | null {
  if (preferredRecord && preferredRecord.lotSize > 1) {
    return preferredRecord.lotSize;
  }
  const symUp = symbol.trim().toUpperCase();
  const candidates = records.filter(r => {
    if (r.exchange !== 'NFO' || r.lotSize <= 1) return false;
    const nameUp = r.name.toUpperCase();
    const rSymUp = r.symbol.toUpperCase();
    const inst = r.instrumentType.toUpperCase();
    const isDerivative =
      inst.startsWith('FUT') ||
      inst.startsWith('OPT') ||
      rSymUp.endsWith('FUT') ||
      rSymUp.endsWith('PE') ||
      rSymUp.endsWith('CE');
    return isDerivative && (nameUp === symUp || rSymUp === symUp || rSymUp.startsWith(`${symUp}2`) || nameUp.startsWith(`${symUp}-`));
  });
  if (candidates.length === 0) return null;

  const sorted = candidates
    .map(rec => ({ rec, iso: parseMStockExpiryIsoDate(rec.expiry) || '9999-99-99' }))
    .filter(item => item.iso >= refIstDate)
    .sort((a, b) => a.iso.localeCompare(b.iso));

  const chosen = sorted[0]?.rec || candidates[0];
  return chosen.lotSize > 1 ? chosen.lotSize : null;
}
