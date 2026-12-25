import fixture from '../fixtures/pocFnoPaperReplay.json';

export const POC_FNO_PAPER_REPLAY_STORAGE_KEY = 'poc-fno-paper-visibility-replay-v1';

type FixtureEvent =
  | { type: 'SIGNAL'; time: string; spotLtp: number }
  | { type: 'ENTRY'; time: string; pePremium: number }
  | { type: 'MARK'; time: string; pePremium: number }
  | { type: 'EXIT'; time: string; pePremium: number; reason: string };

interface FixtureCandidate {
  rank: number;
  symbol: string;
  changePct: number;
  openingPrice: number;
  lastSpotLtp: number;
  peSymbol: string;
  lotSize: number;
  events: FixtureEvent[];
}

interface PocFnoPaperReplayFixture {
  fixtureId: string;
  marketDate: string;
  scanStartTime: string;
  scanEndTime: string;
  dataNotice: string;
  candidates: FixtureCandidate[];
}

export interface PocFnoReplayTrade {
  id: string;
  symbol: string;
  peSymbol: string;
  rank: number;
  changePct: number;
  quantity: number;
  entryAt: string;
  entryPrice: number;
  currentAt: string;
  currentPrice: number;
  status: 'OPEN' | 'CLOSED';
  exitAt: string | null;
  exitPrice: number | null;
  exitReason: string | null;
  pnl: number;
}

export interface PocFnoReplayCandidate {
  rank: number;
  symbol: string;
  changePct: number;
  openingPrice: number;
  lastSpotLtp: number;
  signal: boolean;
  trade: PocFnoReplayTrade | null;
}

export interface PocFnoPaperReplayState {
  fixtureId: string;
  marketDate: string;
  scanStartTime: string;
  scanEndTime: string;
  dataNotice: string;
  candidates: PocFnoReplayCandidate[];
  replayedAt: number;
}

type ReplayStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function isReplayTrade(value: unknown): value is PocFnoReplayTrade {
  if (!value || typeof value !== 'object') return false;
  const trade = value as PocFnoReplayTrade;
  return typeof trade.id === 'string' && typeof trade.symbol === 'string' &&
    typeof trade.peSymbol === 'string' && Number.isFinite(trade.rank) &&
    Number.isFinite(trade.changePct) && Number.isFinite(trade.quantity) &&
    typeof trade.entryAt === 'string' && Number.isFinite(trade.entryPrice) &&
    typeof trade.currentAt === 'string' && Number.isFinite(trade.currentPrice) &&
    (trade.status === 'OPEN' || trade.status === 'CLOSED') &&
    (trade.exitAt === null || typeof trade.exitAt === 'string') &&
    (trade.exitPrice === null || Number.isFinite(trade.exitPrice)) &&
    (trade.exitReason === null || typeof trade.exitReason === 'string') &&
    Number.isFinite(trade.pnl);
}

function isReplayCandidate(value: unknown): value is PocFnoReplayCandidate {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as PocFnoReplayCandidate;
  return Number.isFinite(candidate.rank) && typeof candidate.symbol === 'string' &&
    Number.isFinite(candidate.changePct) && Number.isFinite(candidate.openingPrice) &&
    Number.isFinite(candidate.lastSpotLtp) && typeof candidate.signal === 'boolean' &&
    (candidate.trade === null || isReplayTrade(candidate.trade));
}

function getStorage(storage?: ReplayStorage): ReplayStorage | undefined {
  try {
    return storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  } catch {
    return undefined;
  }
}

function getFixtureTimestamp(marketDate: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(marketDate) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const timestamp = Date.parse(`${marketDate}T${time}:00+05:30`);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function replayCandidate(fixtureData: PocFnoPaperReplayFixture, candidate: FixtureCandidate): PocFnoReplayCandidate {
  let signal = false;
  let trade: PocFnoReplayTrade | null = null;

  for (const event of candidate.events) {
    const eventAt = getFixtureTimestamp(fixtureData.marketDate, event.time);
    if (!eventAt) continue;
    if (event.type === 'SIGNAL') {
      signal ||= Number.isFinite(event.spotLtp) && event.spotLtp < candidate.openingPrice;
      continue;
    }
    if (event.type === 'ENTRY') {
      if (!signal || trade || !Number.isFinite(event.pePremium) || event.pePremium <= 0) continue;
      trade = {
        id: `${fixtureData.fixtureId}:${candidate.symbol}`,
        symbol: candidate.symbol,
        peSymbol: candidate.peSymbol,
        rank: candidate.rank,
        changePct: candidate.changePct,
        quantity: candidate.lotSize,
        entryAt: eventAt,
        entryPrice: event.pePremium,
        currentAt: eventAt,
        currentPrice: event.pePremium,
        status: 'OPEN',
        exitAt: null,
        exitPrice: null,
        exitReason: null,
        pnl: 0
      };
      continue;
    }
    if (!trade || trade.status !== 'OPEN' || !Number.isFinite(event.pePremium) || event.pePremium <= 0) continue;
    trade.currentAt = eventAt;
    trade.currentPrice = event.pePremium;
    trade.pnl = (event.pePremium - trade.entryPrice) * trade.quantity;
    if (event.type === 'EXIT') {
      trade.status = 'CLOSED';
      trade.exitAt = eventAt;
      trade.exitPrice = event.pePremium;
      trade.exitReason = event.reason;
    }
  }

  return {
    rank: candidate.rank,
    symbol: candidate.symbol,
    changePct: candidate.changePct,
    openingPrice: candidate.openingPrice,
    lastSpotLtp: candidate.lastSpotLtp,
    signal,
    trade
  };
}

export function createPocFnoPaperReplay(
  replayedAt = Date.now(),
  fixtureData = fixture as PocFnoPaperReplayFixture
): PocFnoPaperReplayState {
  return {
    fixtureId: fixtureData.fixtureId,
    marketDate: fixtureData.marketDate,
    scanStartTime: fixtureData.scanStartTime,
    scanEndTime: fixtureData.scanEndTime,
    dataNotice: fixtureData.dataNotice,
    candidates: fixtureData.candidates.map(candidate => replayCandidate(fixtureData, candidate)),
    replayedAt
  };
}

export function parsePocFnoPaperReplay(stored: string | null): PocFnoPaperReplayState | null {
  if (!stored) return null;
  try {
    const parsed = JSON.parse(stored) as PocFnoPaperReplayState;
    if (
      !parsed || parsed.fixtureId !== fixture.fixtureId ||
      typeof parsed.marketDate !== 'string' || typeof parsed.scanStartTime !== 'string' ||
      typeof parsed.scanEndTime !== 'string' || typeof parsed.dataNotice !== 'string' ||
      !Array.isArray(parsed.candidates) || !parsed.candidates.every(isReplayCandidate) ||
      !Number.isFinite(parsed.replayedAt)
    ) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function readPocFnoPaperReplay(storage?: ReplayStorage): PocFnoPaperReplayState | null {
  try {
    return parsePocFnoPaperReplay(getStorage(storage)?.getItem(POC_FNO_PAPER_REPLAY_STORAGE_KEY) ?? null);
  } catch {
    return null;
  }
}

export function savePocFnoPaperReplay(
  replay: PocFnoPaperReplayState,
  storage?: ReplayStorage
): boolean {
  try {
    const targetStorage = getStorage(storage);
    if (!targetStorage) return false;
    targetStorage.setItem(POC_FNO_PAPER_REPLAY_STORAGE_KEY, JSON.stringify(replay));
    return true;
  } catch {
    return false;
  }
}

export function clearPocFnoPaperReplay(storage?: ReplayStorage): boolean {
  try {
    const targetStorage = getStorage(storage);
    if (!targetStorage) return false;
    targetStorage.removeItem(POC_FNO_PAPER_REPLAY_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}