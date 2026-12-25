import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type {
  BreakoutCandleBar,
  BreakoutLiveScanArchiveSymbol,
  BreakoutLiveScanSnapshot,
  BreakoutLiveScanSummary,
  LiveBreakoutScanItem
} from '../breakout/types.ts';

export const MAX_BREAKOUT_LIVE_SCAN_SNAPSHOTS = 2_000;
export const BREAKOUT_LIVE_SCAN_RETENTION_DAYS = 30;

type ArchivedCandle = BreakoutCandleBar & { timestamp: number };

export interface BreakoutLiveScanSaveInput {
  marketDate: string;
  timestamp: string;
  isLiveMStockData: boolean;
  dataNotice: string;
  dataReceivedAt: string | null;
  totalScanned: number;
  candidates: LiveBreakoutScanItem[];
  symbols: BreakoutLiveScanArchiveSymbol[];
  candlesBySymbol: Record<string, ArchivedCandle[]>;
}

interface StoredBreakoutLiveScan extends Omit<BreakoutLiveScanSnapshot, 'candlesBySymbol' | 'candidateCount' | 'candleSymbolCount'> {}

interface StoredCandle {
  symbol: string;
  token: string;
  candle: ArchivedCandle;
  capturedAt: string;
}

const SNAPSHOT_ID_PATTERN = /^(\d{4}-\d{2}-\d{2})_([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
const MARKET_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isMissingFile(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT');
}

function isValidMarketDate(value: unknown): value is string {
  if (typeof value !== 'string' || !MARKET_DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isValidCandle(value: unknown): value is ArchivedCandle {
  if (!value || typeof value !== 'object') return false;
  const candle = value as Record<string, unknown>;
  return typeof candle.time === 'string'
    && Number.isFinite(candle.timestamp)
    && Number.isFinite(candle.open)
    && Number.isFinite(candle.high)
    && Number.isFinite(candle.low)
    && Number.isFinite(candle.close)
    && Number.isFinite(candle.volume);
}

function isValidStoredSnapshot(value: unknown): value is StoredBreakoutLiveScan {
  if (!value || typeof value !== 'object') return false;
  const snapshot = value as Record<string, any>;
  return typeof snapshot.id === 'string'
    && SNAPSHOT_ID_PATTERN.test(snapshot.id)
    && isValidMarketDate(snapshot.marketDate)
    && typeof snapshot.timestamp === 'string'
    && typeof snapshot.savedAt === 'string'
    && Number.isFinite(Date.parse(snapshot.savedAt))
    && typeof snapshot.isLiveMStockData === 'boolean'
    && typeof snapshot.dataNotice === 'string'
    && (snapshot.dataReceivedAt === null || typeof snapshot.dataReceivedAt === 'string')
    && Number.isInteger(snapshot.totalScanned)
    && Array.isArray(snapshot.candidates)
    && snapshot.candidates.every((candidate: any) => candidate && typeof candidate.symbol === 'string')
    && Array.isArray(snapshot.symbols)
    && snapshot.symbols.every((symbol: any) => symbol
      && typeof symbol.symbol === 'string'
      && typeof symbol.token === 'string'
      && Number.isFinite(symbol.lastCandleTimestamp)
      && typeof symbol.hasFullPrefix === 'boolean'
      && typeof symbol.receivedAt === 'string'
      && (symbol.ohlcQuote === null || (symbol.ohlcQuote && ['open', 'high', 'low'].every(key => Number.isFinite(symbol.ohlcQuote[key])))));
}

function toSummary(snapshot: StoredBreakoutLiveScan): BreakoutLiveScanSummary {
  return {
    id: snapshot.id,
    marketDate: snapshot.marketDate,
    timestamp: snapshot.timestamp,
    savedAt: snapshot.savedAt,
    isLiveMStockData: snapshot.isLiveMStockData,
    candidateCount: snapshot.candidates.length,
    candleSymbolCount: snapshot.symbols.length
  };
}

export function createBreakoutLiveScanStore(directory: string, now: () => Date = () => new Date()) {
  let writeQueue: Promise<void> = Promise.resolve();
  let lastPruneAt = 0;
  const candlesByDate = new Map<string, Map<string, Map<number, StoredCandle[]>>>();

  function getDateDirectory(marketDate: string): string {
    return path.join(directory, marketDate);
  }

  async function loadCandleIndex(marketDate: string): Promise<Map<string, Map<number, StoredCandle[]>>> {
    const cached = candlesByDate.get(marketDate);
    if (cached) return cached;

    const index = new Map<string, Map<number, StoredCandle[]>>();
    const filePath = path.join(getDateDirectory(marketDate), 'candles.jsonl');
    try {
      const contents = await fs.readFile(filePath, 'utf8');
      for (const line of contents.split(/\r?\n/)) {
        if (!line) continue;
        try {
          const record = JSON.parse(line) as StoredCandle;
          if (typeof record.symbol !== 'string'
            || typeof record.token !== 'string'
            || typeof record.capturedAt !== 'string'
            || !Number.isFinite(Date.parse(record.capturedAt))
            || !isValidCandle(record.candle)) continue;
          const symbolCandles = index.get(record.symbol) || new Map<number, StoredCandle[]>();
          const versions = symbolCandles.get(record.candle.timestamp) || [];
          versions.push(record);
          symbolCandles.set(record.candle.timestamp, versions);
          index.set(record.symbol, symbolCandles);
        } catch {
          // Ignore an incomplete final line if the process stopped during an append.
        }
      }
    } catch (error) {
      if (!isMissingFile(error)) throw error;
    }
    candlesByDate.set(marketDate, index);
    return index;
  }

  async function readStoredSnapshot(id: string): Promise<StoredBreakoutLiveScan | undefined> {
    const match = id.match(SNAPSHOT_ID_PATTERN);
    if (!match) return undefined;
    try {
      const raw = await fs.readFile(path.join(directory, match[1], `${id}.json`), 'utf8');
      const snapshot: unknown = JSON.parse(raw);
      return isValidStoredSnapshot(snapshot) && snapshot.id === id && snapshot.marketDate === match[1] ? snapshot : undefined;
    } catch (error) {
      if (isMissingFile(error) || error instanceof SyntaxError) return undefined;
      throw error;
    }
  }

  async function readAllSummaries(): Promise<BreakoutLiveScanSummary[]> {
    let dateEntries: Array<{ name: string; isDirectory(): boolean }>;
    try {
      dateEntries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (isMissingFile(error)) return [];
      throw error;
    }

    const snapshots: StoredBreakoutLiveScan[] = [];
    for (const dateEntry of dateEntries) {
      if (!dateEntry.isDirectory() || !isValidMarketDate(dateEntry.name)) continue;
      const entries = await fs.readdir(getDateDirectory(dateEntry.name), { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
        const id = entry.name.slice(0, -5);
        const snapshot = await readStoredSnapshot(id);
        if (snapshot) snapshots.push(snapshot);
      }
    }
    return snapshots
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt))
      .map(toSummary);
  }

  async function prune(currentTime: Date): Promise<void> {
    const currentDate = new Date(currentTime.getTime() - BREAKOUT_LIVE_SCAN_RETENTION_DAYS * 86_400_000 + 330 * 60_000)
      .toISOString()
      .slice(0, 10);
    const summaries = await readAllSummaries();
    const retainedIds = new Set(summaries.slice(0, MAX_BREAKOUT_LIVE_SCAN_SNAPSHOTS).map(snapshot => snapshot.id));
    let dateEntries: Array<{ name: string; isDirectory(): boolean }>;
    try {
      dateEntries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (isMissingFile(error)) return;
      throw error;
    }

    for (const dateEntry of dateEntries) {
      if (!dateEntry.isDirectory() || !isValidMarketDate(dateEntry.name)) continue;
      const dateDirectory = getDateDirectory(dateEntry.name);
      const entries = await fs.readdir(dateDirectory, { withFileTypes: true });
      if (dateEntry.name < currentDate) {
        await fs.rm(dateDirectory, { recursive: true, force: true });
        candlesByDate.delete(dateEntry.name);
        continue;
      }
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
        const id = entry.name.slice(0, -5);
        if (SNAPSHOT_ID_PATTERN.test(id) && !retainedIds.has(id)) await fs.unlink(path.join(dateDirectory, entry.name));
      }
      const remainingSnapshots = (await fs.readdir(dateDirectory)).some(name => name.endsWith('.json'));
      if (!remainingSnapshots) {
        await fs.rm(dateDirectory, { recursive: true, force: true });
        candlesByDate.delete(dateEntry.name);
      }
    }
  }

  async function pruneIfDue(): Promise<void> {
    const currentTime = now();
    if (currentTime.getTime() - lastPruneAt < 60 * 60_000) return;
    await prune(currentTime);
    lastPruneAt = currentTime.getTime();
  }

  async function save(input: BreakoutLiveScanSaveInput): Promise<BreakoutLiveScanSummary> {
    if (!isValidMarketDate(input.marketDate)
      || typeof input.timestamp !== 'string'
      || !Array.isArray(input.candidates)
      || !Array.isArray(input.symbols)
      || !input.candlesBySymbol
      || typeof input.candlesBySymbol !== 'object'
      || input.symbols.some(symbol => !Array.isArray(input.candlesBySymbol[symbol.symbol])
        || input.candlesBySymbol[symbol.symbol].some(candle => !isValidCandle(candle)))) {
      throw new Error('Live breakout scan data is invalid and was not archived.');
    }

    const write = writeQueue.then(async () => {
      const savedAt = now().toISOString();
      await fs.mkdir(getDateDirectory(input.marketDate), { recursive: true });
      const candleIndex = await loadCandleIndex(input.marketDate);
      const newCandleRecords: StoredCandle[] = [];
      for (const symbol of input.symbols) {
        const symbolCandles = candleIndex.get(symbol.symbol) || new Map<number, StoredCandle[]>();
        for (const candle of input.candlesBySymbol[symbol.symbol]) {
          const versions = symbolCandles.get(candle.timestamp) || [];
          const existing = versions.at(-1);
          if (!existing || existing.token !== symbol.token || JSON.stringify(existing.candle) !== JSON.stringify(candle)) {
            const record = { symbol: symbol.symbol, token: symbol.token, candle, capturedAt: savedAt };
            newCandleRecords.push(record);
            versions.push(record);
            symbolCandles.set(candle.timestamp, versions);
          }
        }
        candleIndex.set(symbol.symbol, symbolCandles);
      }
      if (newCandleRecords.length > 0) {
        const candleLines = `${newCandleRecords.map(record => JSON.stringify(record)).join('\n')}\n`;
        try {
          await fs.appendFile(path.join(getDateDirectory(input.marketDate), 'candles.jsonl'), candleLines, 'utf8');
        } catch (error) {
          candlesByDate.delete(input.marketDate);
          throw error;
        }
      }

      const id = `${input.marketDate}_${randomUUID()}`;
      const snapshot: StoredBreakoutLiveScan = {
        id,
        marketDate: input.marketDate,
        timestamp: input.timestamp,
        savedAt,
        isLiveMStockData: input.isLiveMStockData,
        dataNotice: input.dataNotice,
        dataReceivedAt: input.dataReceivedAt,
        totalScanned: input.totalScanned,
        candidates: input.candidates,
        symbols: input.symbols
      };
      const filePath = path.join(getDateDirectory(input.marketDate), `${id}.json`);
      const tempPath = path.join(getDateDirectory(input.marketDate), `.${id}.tmp`);
      try {
        await fs.writeFile(tempPath, JSON.stringify(snapshot), { encoding: 'utf8', flag: 'wx' });
        await fs.rename(tempPath, filePath);
      } catch (error) {
        await fs.unlink(tempPath).catch(unlinkError => {
          if (!isMissingFile(unlinkError)) throw unlinkError;
        });
        throw error;
      }

      await pruneIfDue();
      return toSummary(snapshot);
    });
    writeQueue = write.then(() => undefined, () => undefined);
    return write;
  }

  async function list(): Promise<BreakoutLiveScanSummary[]> {
    await pruneIfDue();
    return (await readAllSummaries()).slice(0, MAX_BREAKOUT_LIVE_SCAN_SNAPSHOTS);
  }

  async function load(id: string): Promise<BreakoutLiveScanSnapshot | undefined> {
    const snapshot = await readStoredSnapshot(id);
    if (!snapshot) return undefined;
    const candleIndex = await loadCandleIndex(snapshot.marketDate);
    const candlesBySymbol: BreakoutLiveScanSnapshot['candlesBySymbol'] = {};
    const snapshotSavedAt = Date.parse(snapshot.savedAt);
    for (const symbol of snapshot.symbols) {
      const cutoff = symbol.lastCandleTimestamp;
      candlesBySymbol[symbol.symbol] = Array.from(candleIndex.get(symbol.symbol)?.entries() || [])
        .filter(([timestamp]) => timestamp <= cutoff)
        .map(([, versions]) => versions.filter(record => Date.parse(record.capturedAt) <= snapshotSavedAt).at(-1))
        .filter((record): record is StoredCandle => Boolean(record))
        .sort((a, b) => a.candle.timestamp - b.candle.timestamp)
        .map(record => record.candle);
    }
    return { ...snapshot, ...toSummary(snapshot), candlesBySymbol };
  }

  return { list, load, save };
}