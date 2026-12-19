import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  MAX_TRADE_VERIFICATION_SNAPSHOTS,
  type TradeVerificationSnapshot,
  type TradeVerificationSnapshotSummary
} from '../utils/tradeVerificationSnapshots.ts';

const SNAPSHOT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidSnapshotResult(result: unknown): result is Record<string, any> {
  if (!result || typeof result !== 'object') return false;
  const value = result as Record<string, any>;
  return value.ok === true
    && typeof value.marketDate === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(value.marketDate)
    && typeof value.requestedAt === 'string'
    && Number.isFinite(Date.parse(value.requestedAt))
    && typeof value.dataSource === 'string'
    && Number.isInteger(value.totalSymbols)
    && Number.isInteger(value.signalCount)
    && Array.isArray(value.selectedRanks)
    && value.selectedRanks.every((rank: unknown) => Number.isInteger(rank) && Number(rank) >= 1 && Number(rank) <= 4)
    && Number.isFinite(value.openingDropThresholdPct)
    && Array.isArray(value.rows);
}

function summarizeSnapshot(snapshot: unknown): TradeVerificationSnapshotSummary | null {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const value = snapshot as Record<string, any>;
  if (
    typeof value.id !== 'string'
    || !SNAPSHOT_ID_PATTERN.test(value.id)
    || typeof value.marketDate !== 'string'
    || typeof value.requestedAt !== 'string'
    || typeof value.savedAt !== 'string'
    || typeof value.dataSource !== 'string'
    || !Number.isInteger(value.totalSymbols)
    || !Number.isInteger(value.signalCount)
    || !Array.isArray(value.selectedRanks)
    || !Number.isFinite(value.openingDropThresholdPct)
    || !isValidSnapshotResult(value.result)
  ) {
    return null;
  }
  return {
    id: value.id,
    marketDate: value.marketDate,
    requestedAt: value.requestedAt,
    savedAt: value.savedAt,
    dataSource: value.dataSource,
    totalSymbols: value.totalSymbols,
    signalCount: value.signalCount,
    selectedRanks: value.selectedRanks,
    openingDropThresholdPct: value.openingDropThresholdPct
  };
}

function isMissingFile(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT');
}

export function createTradeVerificationSnapshotStore(directory: string, now: () => Date = () => new Date()) {
  let writeQueue: Promise<void> = Promise.resolve();

  async function readSnapshot(id: string): Promise<TradeVerificationSnapshot | undefined> {
    if (!SNAPSHOT_ID_PATTERN.test(id)) return undefined;
    try {
      const raw = await fs.readFile(path.join(directory, `${id}.json`), 'utf8');
      const snapshot = JSON.parse(raw) as TradeVerificationSnapshot;
      return summarizeSnapshot(snapshot) ? snapshot : undefined;
    } catch (error) {
      if (isMissingFile(error) || error instanceof SyntaxError) return undefined;
      throw error;
    }
  }

  async function list(): Promise<TradeVerificationSnapshotSummary[]> {
    let entries: Array<{ name: string; isFile(): boolean }>;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (isMissingFile(error)) return [];
      throw error;
    }

    const snapshots = await Promise.all(entries
      .filter(entry => entry.isFile() && SNAPSHOT_ID_PATTERN.test(entry.name.replace(/\.json$/, '')) && entry.name.endsWith('.json'))
      .map(entry => readSnapshot(entry.name.slice(0, -5))));
    return snapshots
      .flatMap(snapshot => snapshot ? [summarizeSnapshot(snapshot)!] : [])
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt))
      .slice(0, MAX_TRADE_VERIFICATION_SNAPSHOTS);
  }

  async function prune(): Promise<void> {
    const summaries = await list();
    const retained = new Set(summaries.map(snapshot => snapshot.id));
    const entries = await fs.readdir(directory, { withFileTypes: true });
    await Promise.all(entries
      .filter(entry => entry.isFile() && entry.name.endsWith('.json'))
      .map(async entry => {
        const id = entry.name.slice(0, -5);
        if (SNAPSHOT_ID_PATTERN.test(id) && !retained.has(id)) {
          await fs.unlink(path.join(directory, entry.name)).catch(error => {
            if (!isMissingFile(error)) throw error;
          });
        }
      }));
  }

  async function save(result: unknown): Promise<TradeVerificationSnapshot> {
    if (!isValidSnapshotResult(result)) {
      throw new Error('Trade verification returned an invalid result; it was not saved.');
    }

    const write = writeQueue.then(async () => {
      await fs.mkdir(directory, { recursive: true });
      const id = randomUUID();
      const savedAt = now().toISOString();
      const snapshot: TradeVerificationSnapshot = {
        id,
        marketDate: result.marketDate,
        requestedAt: result.requestedAt,
        savedAt,
        dataSource: result.dataSource,
        totalSymbols: result.totalSymbols,
        signalCount: result.signalCount,
        selectedRanks: result.selectedRanks,
        openingDropThresholdPct: result.openingDropThresholdPct,
        result
      };
      const filePath = path.join(directory, `${id}.json`);
      const tempPath = path.join(directory, `.${id}.tmp`);
      try {
        await fs.writeFile(tempPath, JSON.stringify(snapshot), { encoding: 'utf8', flag: 'wx' });
        await fs.rename(tempPath, filePath);
      } catch (error) {
        await fs.unlink(tempPath).catch(unlinkError => {
          if (!isMissingFile(unlinkError)) throw unlinkError;
        });
        throw error;
      }
      await prune();
      return snapshot;
    });
    writeQueue = write.then(() => undefined, () => undefined);
    return write;
  }

  return { list, load: readSnapshot, save };
}