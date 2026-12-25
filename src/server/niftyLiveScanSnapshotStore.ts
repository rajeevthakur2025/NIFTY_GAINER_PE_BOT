import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type {
  NiftyLiveScanResult,
  NiftyLiveScanSnapshot,
  NiftyLiveScanSummary
} from '../utils/niftyLiveScanArchive.ts';

export const MAX_NIFTY_LIVE_SCAN_SNAPSHOTS = 1_000;
export const NIFTY_LIVE_SCAN_RETENTION_DAYS = 30;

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

function isValidScanResult(value: unknown): value is NiftyLiveScanResult {
  if (!value || typeof value !== 'object') return false;
  const result = value as Record<string, any>;
  return result.ok === true
    && isValidMarketDate(result.marketDate)
    && typeof result.dataReceivedAt === 'string'
    && Number.isFinite(Date.parse(result.dataReceivedAt))
    && result.isLiveMStockData === true
    && typeof result.dataNotice === 'string'
    && typeof result.readOnlyMode === 'boolean'
    && Number.isInteger(result.totalScanned)
    && Array.isArray(result.ranked)
    && Array.isArray(result.diagnostics);
}

function isValidSnapshot(value: unknown): value is NiftyLiveScanSnapshot {
  if (!value || typeof value !== 'object') return false;
  const snapshot = value as Record<string, any>;
  return typeof snapshot.id === 'string'
    && SNAPSHOT_ID_PATTERN.test(snapshot.id)
    && isValidMarketDate(snapshot.marketDate)
    && typeof snapshot.savedAt === 'string'
    && Number.isFinite(Date.parse(snapshot.savedAt))
    && isValidScanResult(snapshot);
}

function toSummary(snapshot: NiftyLiveScanSnapshot): NiftyLiveScanSummary {
  return {
    id: snapshot.id,
    marketDate: snapshot.marketDate,
    dataReceivedAt: snapshot.dataReceivedAt,
    savedAt: snapshot.savedAt,
    rankedCount: snapshot.ranked.length,
    diagnosticCount: snapshot.diagnostics.length
  };
}

export function createNiftyLiveScanSnapshotStore(directory: string, now: () => Date = () => new Date()) {
  let writeQueue: Promise<void> = Promise.resolve();
  let lastPruneAt = 0;

  function getDateDirectory(marketDate: string): string {
    return path.join(directory, marketDate);
  }

  async function loadSnapshot(id: string): Promise<NiftyLiveScanSnapshot | undefined> {
    const match = id.match(SNAPSHOT_ID_PATTERN);
    if (!match) return undefined;
    try {
      const raw = await fs.readFile(path.join(getDateDirectory(match[1]), `${id}.json`), 'utf8');
      const value: unknown = JSON.parse(raw);
      return isValidSnapshot(value) && value.id === id && value.marketDate === match[1] ? value : undefined;
    } catch (error) {
      if (isMissingFile(error) || error instanceof SyntaxError) return undefined;
      throw error;
    }
  }

  async function readAllSnapshots(): Promise<NiftyLiveScanSnapshot[]> {
    let dateEntries: Array<{ name: string; isDirectory(): boolean }>;
    try {
      dateEntries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (isMissingFile(error)) return [];
      throw error;
    }

    const snapshots: NiftyLiveScanSnapshot[] = [];
    for (const dateEntry of dateEntries) {
      if (!dateEntry.isDirectory() || !isValidMarketDate(dateEntry.name)) continue;
      const entries = await fs.readdir(getDateDirectory(dateEntry.name), { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
        const snapshot = await loadSnapshot(entry.name.slice(0, -5));
        if (snapshot) snapshots.push(snapshot);
      }
    }
    return snapshots.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }

  async function prune(currentTime: Date): Promise<void> {
    const cutoffDate = new Date(currentTime.getTime() - NIFTY_LIVE_SCAN_RETENTION_DAYS * 86_400_000 + 330 * 60_000)
      .toISOString()
      .slice(0, 10);
    const snapshots = await readAllSnapshots();
    const retainedIds = new Set(snapshots.slice(0, MAX_NIFTY_LIVE_SCAN_SNAPSHOTS).map(snapshot => snapshot.id));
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
      if (dateEntry.name < cutoffDate) {
        await fs.rm(dateDirectory, { recursive: true, force: true });
        continue;
      }
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
        const id = entry.name.slice(0, -5);
        if (SNAPSHOT_ID_PATTERN.test(id) && !retainedIds.has(id)) await fs.unlink(path.join(dateDirectory, entry.name));
      }
      if (!(await fs.readdir(dateDirectory)).some(name => name.endsWith('.json'))) {
        await fs.rm(dateDirectory, { recursive: true, force: true });
      }
    }
  }

  async function pruneIfDue(): Promise<void> {
    const currentTime = now();
    if (currentTime.getTime() - lastPruneAt < 60 * 60_000) return;
    await prune(currentTime);
    lastPruneAt = currentTime.getTime();
  }

  async function save(result: NiftyLiveScanResult): Promise<NiftyLiveScanSummary> {
    if (!isValidScanResult(result)) throw new Error('NIFTY live scan data is invalid and was not archived.');
    const write = writeQueue.then(async () => {
      const savedAt = now().toISOString();
      const id = `${result.marketDate}_${randomUUID()}`;
      const snapshot: NiftyLiveScanSnapshot = {
        ...result,
        id,
        savedAt,
        rankedCount: result.ranked.length,
        diagnosticCount: result.diagnostics.length
      };
      const dateDirectory = getDateDirectory(result.marketDate);
      await fs.mkdir(dateDirectory, { recursive: true });
      const filePath = path.join(dateDirectory, `${id}.json`);
      const tempPath = path.join(dateDirectory, `.${id}.tmp`);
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

  async function list(): Promise<NiftyLiveScanSummary[]> {
    await pruneIfDue();
    return (await readAllSnapshots()).slice(0, MAX_NIFTY_LIVE_SCAN_SNAPSHOTS).map(toSummary);
  }

  return { list, load: loadSnapshot, save };
}