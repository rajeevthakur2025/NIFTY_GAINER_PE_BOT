import fs from 'fs';
import path from 'path';

const CACHE_DIR = path.resolve(process.cwd(), 'cache', 'candles');

export function getCachedCandlesPath(exchange: string, token: string, dateStr: string): string {
  const safeExch = exchange.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const safeToken = token.replace(/[^0-9]/g, '');
  const safeDate = dateStr.replace(/[^A-Za-z0-9_-]/g, '');
  return path.join(CACHE_DIR, safeExch, safeToken, `${safeDate}.json`);
}

export function readCachedCandles(exchange: string, token: string, dateStr: string): Array<any[]> | null {
  try {
    const filePath = getCachedCandlesPath(exchange, token, dateStr);
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch {
    // ignore cache read errors
  }
  return null;
}

export function writeCachedCandles(exchange: string, token: string, dateStr: string, candles: Array<any[]>): void {
  try {
    if (!Array.isArray(candles) || candles.length === 0) return;
    const filePath = getCachedCandlesPath(exchange, token, dateStr);
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(candles), 'utf-8');
  } catch {
    // ignore cache write errors
  }
}

const SCRIPMASTER_CACHE_DIR = path.resolve(process.cwd(), 'cache', 'scripmaster');

export function getIstDateStr(offsetDays = 0): string {
  const istMs = Date.now() + 5.5 * 60 * 60 * 1000 + offsetDays * 24 * 60 * 60 * 1000;
  return new Date(istMs).toISOString().split('T')[0];
}

export interface DailyScripMasterCache {
  dateStr: string;
  fetchedAt: number;
  apiType: string;
  recordCount: number;
  isToday: boolean;
  records: any[];
}

export function readDailyScripMaster(requireToday = false): DailyScripMasterCache | null {
  try {
    if (!fs.existsSync(SCRIPMASTER_CACHE_DIR)) return null;
    const todayStr = getIstDateStr();
    const todayPath = path.join(SCRIPMASTER_CACHE_DIR, `scripmaster_${todayStr}.json`);

    let chosenPath: string | null = null;
    let isToday = false;

    if (fs.existsSync(todayPath)) {
      chosenPath = todayPath;
      isToday = true;
    } else if (!requireToday) {
      const files = fs
        .readdirSync(SCRIPMASTER_CACHE_DIR)
        .filter(f => /^scripmaster_\d{4}-\d{2}-\d{2}\.json$/.test(f))
        .sort()
        .reverse();
      if (files.length > 0) {
        chosenPath = path.join(SCRIPMASTER_CACHE_DIR, files[0]);
        isToday = files[0] === `scripmaster_${todayStr}.json`;
      }
    }

    if (!chosenPath) return null;
    const raw = fs.readFileSync(chosenPath, 'utf-8');
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.records) && parsed.records.length > 0) {
      return {
        dateStr: String(parsed.dateStr || todayStr),
        fetchedAt: Number(parsed.fetchedAt || Date.now()),
        apiType: String(parsed.apiType || 'typeb'),
        recordCount: Number(parsed.recordCount || parsed.records.length),
        isToday,
        records: parsed.records
      };
    }
  } catch {
    // ignore corrupt/missing daily cache
  }
  return null;
}

export function writeDailyScripMaster(records: any[], apiType: string): DailyScripMasterCache | null {
  try {
    if (!Array.isArray(records) || records.length === 0) return null;
    const todayStr = getIstDateStr();
    fs.mkdirSync(SCRIPMASTER_CACHE_DIR, { recursive: true });
    const filePath = path.join(SCRIPMASTER_CACHE_DIR, `scripmaster_${todayStr}.json`);
    const payload = {
      dateStr: todayStr,
      fetchedAt: Date.now(),
      apiType,
      recordCount: records.length,
      records
    };
    fs.writeFileSync(filePath, JSON.stringify(payload), 'utf-8');

    // Prune daily snapshots older than the newest 2 files to minimize disk usage
    const files = fs
      .readdirSync(SCRIPMASTER_CACHE_DIR)
      .filter(f => /^scripmaster_\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort()
      .reverse();
    for (const oldFile of files.slice(2)) {
      try {
        fs.unlinkSync(path.join(SCRIPMASTER_CACHE_DIR, oldFile));
      } catch {
        // ignore unlink errors
      }
    }

    return { ...payload, isToday: true };
  } catch {
    return null;
  }
}
