import express, { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { execFile, spawn } from 'node:child_process';
import fs from 'fs';
import https from 'https';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  assertLiveTradingMStockUrl,
  assertMStockAuthenticationUrl,
  assertReadOnlyMStockUrl,
  MSTOCK_BASE_URL,
  MSTOCK_MARKET_MOVERS_BASE_URL
} from './src/utils/mstockEndpointPolicy.ts';
import { appLogger, sanitizeForLog } from './logger';
import { getErrorDiagnostics } from './src/utils/errorDiagnostics.ts';
import { NIFTY_500_UNIVERSE } from './src/breakout/nifty500Universe.ts';
import {
  readCachedCandles,
  writeCachedCandles,
  getIstDateStr,
  readDailyScripMaster,
  writeDailyScripMaster
} from './serverCache';
import { runBreakoutBacktest, aggregateBacktestReport, BacktestOptions, calculateIndianIntradayCharges } from './src/breakout/backtester.ts';
import { PaperBreakoutTrade, LiveBreakoutScanItem, BreakoutCandleBar } from './src/breakout/types.ts';
import { detectBreakoutState } from './src/breakout/detector.ts';
import { calculateBreakoutScore, DEFAULT_SCORER_WEIGHTS } from './src/breakout/scorer.ts';
import {
  getIstDateString,
  getMStockCandleIstDate,
  formatMStockProviderError,
  LIVE_CANDLE_MAX_AGE_MS,
  LIVE_SCANNER_MIN_CANDLES,
  mergeMStockSessionCandles,
  needsSessionPrefixBackfill,
  validateMStockIntradayCandles,
  VerifiedIntradayCandle
} from './src/breakout/liveQuote.ts';
import {
  DEFAULT_OPENING_DROP_THRESHOLD_PCT,
  getOpeningDropPct,
  isQualifyingOpeningDrop,
  isValidOpeningDropThresholdPct
} from './src/utils/livePaperEntry.ts';
import {
  FNO_PE_DEFAULT_STOP_LOSS_PCT,
  FNO_PE_PROFIT_TARGET_PCT,
  getLivePeExitReason,
  LIVE_PE_PROFIT_TARGET_PCT
} from './src/utils/livePeExit.ts';
import { getLivePeSpread, isLivePeSpreadWithinLimit, LIVE_PE_MAX_SPREAD_PCT } from './src/utils/livePeSpread.ts';
import {
  buildMStockTypeBHistoricalRequest,
  buildMStockTypeBIntradayRequest,
  buildMStockTypeBQuoteRequest
} from './src/utils/mstockExchange.ts';
import {
  normalizeOptionStrike,
  resolveNfoLotSize,
  selectNearestAtmPeContract
} from './src/utils/mstockOptionContract.ts';
import {
  buildMStockOptionChainMasterRequest,
  buildMStockOptionChainRequest,
  parseMStockOptionChainExpiries,
  selectMStockOptionChainRows,
  type MStockOptionChainExpiry
} from './src/utils/mstockOptionChain.ts';
import {
  getMStockScanCandleRows,
  getMStockProviderFailure,
  summarizeMStockScanFailures
} from './src/utils/mstockScanDiagnostics.ts';
import {
  isFreshMStockSnapQuote,
  MStockSnapQuote,
  parseMStockSnapQuoteFrame
} from './src/utils/mstockSnapQuote.ts';
import {
  DEFAULT_ENTRY_END,
  DEFAULT_ENTRY_START,
  findFirstQualifyingPeEntry,
  getEntryExitDeadlineMs,
  getIstWindowEndMs,
  isValidEntryTimeWindow,
  isWithinEntryTimeWindow
} from './src/utils/entryTimeWindow.ts';
import {
  buildNifty50HistoryAuditRow,
  isValidNiftyHistoryAuditDate
} from './src/utils/nifty50HistoryAudit.ts';
import { buildTradeVerificationRows, getMissingPreviousCloseDate } from './src/utils/tradeVerification.ts';
import { createTradeVerificationSnapshotStore } from './src/server/tradeVerificationSnapshotStore.ts';
import { createBreakoutLiveScanStore } from './src/server/breakoutLiveScanStore.ts';
import { createNiftyLiveScanSnapshotStore } from './src/server/niftyLiveScanSnapshotStore.ts';
import type { NiftyLiveScanResult } from './src/utils/niftyLiveScanArchive.ts';
import type { LiveTradeScanCandle, LiveTradeScanDiagnostic } from './src/utils/liveTradeExplainer.ts';
import {
  buildMStockDataDownloadRequest,
  findMStockIndexInstrument,
  getMStockBulkPersistenceStatus,
  getMStockBulkPersistenceTable,
  getDownloaderIntradayMaxAgeMs,
  createMStockRequestPacer,
  getMStockRequestPacingIntervalMs,
  normalizeMStockBulkCandleRow,
  retryMStockRateLimitedRequest,
  MStockBulkIndexDownloadInput,
  MStockDataDownloadInput,
  MSTOCK_INDEX_BASKETS,
  MSTOCK_INDEX_INSTRUMENTS,
  MStockIndexBasketKey,
  validateMStockBulkIndexDownloadInput,
  validateMStockDataDownloadInput
} from './src/utils/mstockDataDownloader.ts';
import {
  filterMStockInstrumentMasterSearch,
  filterMStockStructuredOptionSearch,
  filterMStockStockOptionContracts,
  parseMStockStructuredOptionSearch,
  paginateMStockInstruments,
  resolveMStockOptionUnderlying,
  MSTOCK_INSTRUMENT_SEARCH_PAGE_SIZE
} from './src/utils/mstockInstrumentSearch.ts';
import {
  buildMStockMarketMoversAuthorizationHeader,
  buildMStockMarketMoversRequest,
  encodeMStockMarketMoversBody,
  normalizeMStockMarketMoversResponse,
  rankFnoPocMarketMovers,
  rankFnoMarketMoversForUniverse
} from './src/utils/mstockMarketMovers.ts';
import { rankFnoPocDbMovers } from './src/utils/fnoPocDbRanking.ts';
import {
  getPocFnoExitReason,
  isPocFnoEntryReady,
  isPocFnoOpeningBreak,
  isValidPocFnoSnapshotCandidate,
  isValidPocFnoScanWindow,
  POC_FNO_MAX_CANDIDATES,
  POC_FNO_MAX_QUOTE_AGE_MS,
  POC_FNO_MAX_LOSS_RUPEES,
  POC_FNO_PROFIT_TARGET_RUPEES,
  selectPocFnoTopLosers
} from './src/utils/pocFnoScanner.ts';
import {
  buildPreviousCloseByCandleDate,
  getMStockCandleRows,
  getMStockPreviousCloseLookupRange
} from './src/utils/mstockPreviousClose.ts';
import {
  getFnoScanWindowDurationMinutes,
  getFnoScanSnapshotCandleTime,
  getFnoStockSymbolsFromScripMaster,
  isValidFnoLiveScanWindow,
  hasFnoOpeningBreak,
  isValidFnoScanWindow,
  isValidFnoScanWindowMode,
  type FnoScanWindowMode
} from './src/utils/fnoOpeningBreakStrategy.ts';
import { getFnoLiveEntrySettingsError } from './src/utils/fnoLiveMonitorState.ts';
import type { FnoScanProgress, FnoScanProgressPhase } from './src/utils/fnoScanProgress.ts';
import {
  getExpectedFnoPreviousWeekdayDate,
  mapFnoBhavcopyClosesToTokens,
} from './src/utils/fnoPreviousClose.ts';
import {
  rankFnoOpeningBreakBacktestUniverse,
  type FnoHistoricalCandle,
  type FnoHistoricalDailyClose
} from './src/utils/fnoOpeningBreakBacktest.ts';
import { evaluateFnoStockDirectionBacktestDay, type FnoStockDirectionResult } from './src/utils/fnoStockDirectionBacktest.ts';
import {
  getOracleLakehouseDb,
  isOracleConfigured,
  OracleLakehouseDb,
  type OracleConnectionMode
} from './src/db/oracleLakehouseDb.ts';
import {
  getOciRawSchemaSql,
  OCI_RAW_TABLES,
  type OciRawTableName
} from './src/db/ociRawSchema.ts';
import {
  buildBhavcopyImporterArgs,
  getWeekendBhavcopyDates,
  isValidBhavcopyArchiveName,
  validateBhavcopyArchiveSelection,
  validateBhavcopyMemberSelection,
  type BhavcopyAvailableMember,
  type BhavcopyMemberSelection
} from './src/utils/bhavcopyImport.ts';
import {
  BhavcopyApplyLock,
  applyBhavcopyProgressEvent,
  BhavcopyJobRegistry,
  finishBhavcopyJob,
  type BhavcopyProgressEvent
} from './src/utils/bhavcopyJobs.ts';
import { isLoopbackAddress } from './src/utils/localRequest.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BHAVCOPY_DATA_DIR = path.join(__dirname, 'data', 'NSE_BSE_BHAVCOPY');
const tradeVerificationSnapshotStore = createTradeVerificationSnapshotStore(path.join(__dirname, 'data', 'trade-verification-snapshots'));
const breakoutLiveScanStore = createBreakoutLiveScanStore(path.join(__dirname, 'data', 'breakout-live-scan-history'));
const niftyLiveScanSnapshotStore = createNiftyLiveScanSnapshotStore(path.join(__dirname, 'data', 'nifty50-live-scan-history'));
const bhavcopyJobRegistry = new BhavcopyJobRegistry();
const bhavcopyApplyLock = new BhavcopyApplyLock();

function runBhavcopyImporter(args: string[]): Promise<{ stdout: string; stderr: string }> {
  const importerPath = path.join(__dirname, 'scripts', 'import_nse_bse_bhavcopy.py');
  const pythonExecutable = process.env.PYTHON_EXECUTABLE || 'python';
  return new Promise((resolve, reject) => {
    execFile(
      pythonExecutable,
      [importerPath, ...args],
      { cwd: __dirname, windowsHide: true, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (error) {
          Object.assign(error, { stdout, stderr });
          reject(error);
          return;
        }
        resolve({ stdout, stderr });
      }
    );
  });
}

async function listBhavcopyArchiveMembers(archives: string[]): Promise<{
  members: Array<{ archive: string; member: string; tradeDate: string; dataset: 'NSE' | 'NSEFO' | 'BSE' }>;
  errors: Array<{ archive: string; error: string }>;
}> {
  const args = ['--list-members', ...archives.flatMap(archive => ['--archive', archive])];
  const { stdout } = await runBhavcopyImporter(args);
  const listing = JSON.parse(stdout);
  if (!listing || !Array.isArray(listing.members) || !Array.isArray(listing.errors)) {
    throw new Error('Bhavcopy member listing returned an invalid response.');
  }
  return listing;
}

function tailBhavcopyOutput(value: string): string {
  const limit = 30_000;
  return value.length > limit ? `[Earlier output truncated]\n${value.slice(-limit)}` : value;
}

function appendBhavcopyJobOutput(jobId: string, value: string): void {
  if (!value) return;
  bhavcopyJobRegistry.update(jobId, job => {
    job.output = tailBhavcopyOutput(`${job.output || ''}${value}`);
  });
}

function startBhavcopyBackgroundJob(
  jobId: string,
  members: BhavcopyAvailableMember[],
  apply: boolean,
  reuseExtracted = false,
  confirmWeekendMembers = false
): void {
  const importerPath = path.join(__dirname, 'scripts', 'import_nse_bse_bhavcopy.py');
  const pythonExecutable = process.env.PYTHON_EXECUTABLE || 'python';
  const args = [importerPath, ...buildBhavcopyImporterArgs(members, apply, reuseExtracted, confirmWeekendMembers)];
  let stdoutBuffer = '';
  let stderrBuffer = '';
  let launchError: Error | undefined;
  let finalized = false;

  const finish = (code: number | null, signal: string | null, error?: Error): void => {
    if (finalized) return;
    finalized = true;
    const succeeded = code === 0 && !error;
    const errorMessage = succeeded
      ? undefined
      : error?.message
        || stderrBuffer.trim().split(/\r?\n/).slice(-20).join('\n')
        || (signal ? `Python importer stopped by signal ${signal}.` : `Python importer exited with code ${code ?? 'unknown'}.`);
    const job = bhavcopyJobRegistry.update(jobId, current => {
      finishBhavcopyJob(current, succeeded, errorMessage, Date.now());
    });
    if (job) {
      const partial = job.apply && job.members.some(member => member.status === 'completed');
      logOciPersistenceToTerminal(
        succeeded ? 'BHAVCOPY_JOB_SUCCEEDED' : partial ? 'BHAVCOPY_JOB_PARTIAL' : 'BHAVCOPY_JOB_FAILED',
        {
          jobId,
          apply: job.apply,
          targetTable: job.targetTable,
          completedMembers: job.members.filter(member => member.status === 'completed').length,
          failedMembers: job.failedCount,
          totalMembers: job.totalCount,
          error: succeeded ? undefined : errorMessage,
          output: job.output
        },
        succeeded ? 'INFO' : partial ? 'WARN' : 'ERROR'
      );
    }
    bhavcopyApplyLock.release(jobId);
  };

  const processLine = (line: string): void => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const event = JSON.parse(trimmed);
      if (event?.type === 'bhavcopy_progress' && (event.event === 'phase' || event.event === 'member')) {
        bhavcopyJobRegistry.update(jobId, job => applyBhavcopyProgressEvent(job, event as BhavcopyProgressEvent));
        return;
      }
    } catch {
      // Non-JSON importer output is retained for polling and troubleshooting.
    }
    appendBhavcopyJobOutput(jobId, `${line}\n`);
  };

  let child;
  try {
    child = spawn(pythonExecutable, args, {
      cwd: __dirname,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });
  } catch (error: any) {
    finish(null, null, error);
    return;
  }

  bhavcopyJobRegistry.update(jobId, job => {
    job.state = 'running';
    job.startedAt ||= new Date().toISOString();
    job.updatedAt = job.startedAt;
  });
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    stdoutBuffer += chunk;
    let newlineIndex = stdoutBuffer.indexOf('\n');
    while (newlineIndex >= 0) {
      processLine(stdoutBuffer.slice(0, newlineIndex).replace(/\r$/, ''));
      stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
      newlineIndex = stdoutBuffer.indexOf('\n');
    }
  });
  child.stderr.on('data', (chunk: string) => {
    stderrBuffer = tailBhavcopyOutput(`${stderrBuffer}${chunk}`);
    appendBhavcopyJobOutput(jobId, chunk);
  });
  child.stdin.on('error', () => undefined);
  child.on('error', (error: Error) => {
    launchError = error;
  });
  child.on('close', (code: number | null, signal: string | null) => {
    if (stdoutBuffer) processLine(stdoutBuffer);
    finish(code, signal, launchError);
  });
  child.stdin.end(JSON.stringify(members.map(({ archive, member }) => ({ archive, member }))));
}

// Load local .env safely into process.env if not already loaded by environment
const envPath = path.resolve(__dirname, '.env');
if (fs.existsSync(envPath)) {
  const rawEnv = fs.readFileSync(envPath, 'utf-8');
  for (const line of rawEnv.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key] && val) {
      process.env[key] = val;
    }
  }
}

appLogger.reloadFromEnv();

function logOciPersistenceToTerminal(
  action: string,
  details: Record<string, unknown>,
  level: 'INFO' | 'WARN' | 'ERROR'
) {
  const entry = JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    category: 'OCI_PERSISTENCE',
    action,
    details: sanitizeForLog(details)
  });
  if (level === 'ERROR') console.error(entry);
  else if (level === 'WARN') console.warn(entry);
  else console.info(entry);
}

const MSTOCK_WEBSOCKET_URL = 'wss://ws.mstock.trade';
const READ_ONLY_PAPER_TRADING = true;
const LIVE_TRADING_ENABLED = process.env.MSTOCK_LIVE_TRADING_ENABLED?.toLowerCase() === 'true';
const LIVE_ORDER_FRESH_DEPTH_SUPPORTED = typeof globalThis.WebSocket === 'function';
const LIVE_PE_SNAP_QUOTE_TIMEOUT_MS = 8_000;
const mstockRequestPacers = new Map<number, () => Promise<void>>();

async function waitForMStockRequestSlot(pathname: string): Promise<void> {
  const intervalMs = getMStockRequestPacingIntervalMs(pathname);
  if (intervalMs <= 0) return;
  let pace = mstockRequestPacers.get(intervalMs);
  if (!pace) {
    pace = createMStockRequestPacer(intervalMs);
    mstockRequestPacers.set(intervalMs, pace);
  }
  await pace();
}

function maskHeadersForLog(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers || {})) {
    const lower = k.toLowerCase();
    if (lower === 'authorization' || lower === 'x-privatekey' || lower.includes('key') || lower.includes('token') || lower.includes('secret')) {
      const val = String(v || '');
      if (!val) {
        out[k] = '(empty)';
      } else if (val.startsWith('Bearer ')) {
        const tok = val.slice(7);
        out[k] = `Bearer ***${tok.slice(-4)} (len ${tok.length})`;
      } else if (val.startsWith('token ')) {
        out[k] = `token ***${val.slice(-4)} (len ${val.length})`;
      } else {
        out[k] = `***${val.slice(-4)} (len ${val.length})`;
      }
    } else {
      out[k] = String(v);
    }
  }
  return out;
}

// Supports GET/POST/DELETE with JSON bodies and logs MStock calls with masked headers and responses.
async function httpsJsonRequest(
  method: 'GET' | 'POST' | 'DELETE',
  targetUrl: string,
  headers: Record<string, string>,
  bodyObj?: unknown,
  allowLiveTrading = false,
  bodyEncoding: 'json' | 'form' = 'json',
  responseLogging: 'FULL' | 'OMIT' = 'FULL'
): Promise<{ status: number; ok: boolean; data: any; retryAfter?: string }> {
  const parsed = allowLiveTrading
    ? assertLiveTradingMStockUrl(targetUrl, method, LIVE_TRADING_ENABLED)
    : method !== 'DELETE'
    ? assertReadOnlyMStockUrl(targetUrl)
    : (() => {
        throw new Error('DELETE is not allowed for read-only MStock requests.');
      })();
  await waitForMStockRequestSlot(parsed.pathname);
  const startedAt = Date.now();
  const bodyStr = bodyObj !== undefined
    ? bodyEncoding === 'form' ? String(bodyObj) : JSON.stringify(bodyObj)
    : '';
  const reqHeaders: Record<string, string> = { ...headers };
  if (bodyStr) {
    if (bodyEncoding === 'form') reqHeaders['Content-Type'] = 'application/x-www-form-urlencoded';
    reqHeaders['Content-Length'] = Buffer.byteLength(bodyStr).toString();
  }
  const safeReqHeaders = maskHeadersForLog(reqHeaders);

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: parsed.hostname,
        port: 443,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers: reqHeaders
      },
      res => {
        const chunks: Buffer[] = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf-8');
          const status = res.statusCode || 500;
          let parsedJson: any = {};
          try {
            parsedJson = raw ? JSON.parse(raw) : {};
          } catch {
            parsedJson = { raw };
          }
          const ok = status >= 200 && status < 300;
          const retryAfterHeader = res.headers['retry-after'];
          appLogger.log(
            'MSTOCK_API',
            `${method} ${parsed.pathname}`,
            {
              url: `${parsed.origin}${parsed.pathname}${parsed.search}`,
              requestHeaders: safeReqHeaders,
              requestBody: bodyObj,
              httpStatus: status,
              durationMs: Date.now() - startedAt,
              response: responseLogging === 'FULL' ? parsedJson : { omitted: true }
            },
            ok ? 'INFO' : 'WARN'
          );
          resolve({
            status,
            ok,
            data: parsedJson,
            retryAfter: Array.isArray(retryAfterHeader) ? retryAfterHeader[0] : retryAfterHeader
          });
        });
      }
    );
    req.on('error', err => {
      appLogger.log(
        'MSTOCK_API',
        `${method} ${parsed.pathname} FAILED`,
        {
          url: `${parsed.origin}${parsed.pathname}`,
          requestHeaders: safeReqHeaders,
          requestBody: bodyObj,
          durationMs: Date.now() - startedAt,
          ...getErrorDiagnostics(err)
        },
        'ERROR'
      );
      reject(err);
    });
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

const NIFTY_50_SYMBOLS = [
  'RELIANCE', 'TCS', 'HDFCBANK', 'ICICIBANK', 'HINDUNILVR', 'INFY', 'ITC', 'SBIN',
  'BHARTIARTL', 'KOTAKBANK', 'LT', 'AXISBANK', 'BAJFINANCE', 'ASIANPAINT', 'MARUTI',
  'SUNPHARMA', 'TITAN', 'ULTRACEMCO', 'NESTLEIND', 'WIPRO', 'POWERGRID', 'NTPC',
  'TECHM', 'TATAMOTORS', 'BAJAJFINSV', 'HCLTECH', 'ADANIENT', 'ADANIPORTS',
  'COALINDIA', 'GRASIM', 'JSWSTEEL', 'HINDALCO', 'INDUSINDBK', 'CIPLA', 'DRREDDY',
  'EICHERMOT', 'BRITANNIA', 'APOLLOHOSP', 'DIVISLAB', 'HDFCLIFE', 'SBILIFE',
  'HEROMOTOCO', 'BPCL', 'ONGC', 'TATASTEEL', 'BAJAJ-AUTO', 'M&M', 'TRENT',
  'SHRIRAMFIN', 'BEL'
];

const SENSEX_30_SYMBOLS = [
  'RELIANCE', 'HDFCBANK', 'BHARTIARTL', 'TCS', 'ICICIBANK', 'SBIN', 'INFY',
  'BAJFINANCE', 'HINDUNILVR', 'ITC', 'LT', 'HCLTECH', 'KOTAKBANK', 'SUNPHARMA',
  'M&M', 'MARUTI', 'AXISBANK', 'TITAN', 'ULTRACEMCO', 'NTPC', 'TATASTEEL',
  'BAJAJFINSV', 'POWERGRID', 'ADANIPORTS', 'BEL', 'ASIANPAINT', 'TECHM',
  'TRENT', 'ETERNAL', 'INDIGO'
];

const SYMBOL_ALIASES: Record<string, string[]> = {
  ETERNAL: ['ETERNAL', 'ZOMATO'],
  ZOMATO: ['ZOMATO', 'ETERNAL'],
  TATAMOTORS: ['TATAMOTORS', 'TMPV']
};

type StockUniverseKey = 'NIFTY_50' | 'SENSEX_30' | 'SENSEX_NON_COMMON' | 'COMBINED';

function resolveUniverseSymbols(rawUniverse?: string): { key: StockUniverseKey; label: string; symbols: string[] } {
  const norm = String(rawUniverse || 'NIFTY_50').toUpperCase();
  if (norm === 'SENSEX_30') {
    return { key: 'SENSEX_30', label: 'BSE Sensex 30', symbols: SENSEX_30_SYMBOLS };
  }
  if (norm === 'SENSEX_NON_COMMON') {
    const niftySet = new Set(NIFTY_50_SYMBOLS);
    const nonCommon = SENSEX_30_SYMBOLS.filter(s => !niftySet.has(s));
    return { key: 'SENSEX_NON_COMMON', label: 'Sensex 30 (Non-Common Only)', symbols: nonCommon };
  }
  if (norm === 'COMBINED' || norm === 'NIFTY_SENSEX') {
    return {
      key: 'COMBINED',
      label: 'Nifty 50 + Sensex 30 Combined',
      symbols: Array.from(new Set([...NIFTY_50_SYMBOLS, ...SENSEX_30_SYMBOLS]))
    };
  }
  return { key: 'NIFTY_50', label: 'Nifty 50', symbols: NIFTY_50_SYMBOLS };
}

function findNseEquityScripRecord(scrip: ScripRecord[], sym: string): ScripRecord | undefined {
  const candidates = SYMBOL_ALIASES[sym] || [sym];
  for (const c of candidates) {
    const exactEq = scrip.find(
      r =>
        r.exchange === 'NSE' &&
        String(r.instrumentType).toUpperCase() === 'EQ' &&
        (r.symbol === `${c}-EQ` || r.symbol === c || r.name === `${c}-EQ` || r.name === c)
    );
    if (exactEq) return exactEq;
    const fallback = scrip.find(
      r => r.exchange === 'NSE' && (r.symbol === `${c}-EQ` || r.symbol === c || r.name === `${c}-EQ` || r.name === c)
    );
    if (fallback) return fallback;
  }
  return undefined;
}

function findEquityScripRecord(scrip: ScripRecord[], sym: string): ScripRecord | undefined {
  const nseMatch = findNseEquityScripRecord(scrip, sym);
  if (nseMatch) return nseMatch;
  const candidates = SYMBOL_ALIASES[sym] || [sym];
  for (const c of candidates) {
    const bseEq = scrip.find(
      r =>
        r.exchange === 'BSE' &&
        String(r.instrumentType).toUpperCase() === 'EQ' &&
        (r.symbol === `${c}-EQ` || r.symbol === c || r.name === `${c}-EQ` || r.name === c)
    );
    if (bseEq) return bseEq;
    const fallback = scrip.find(
      r => r.exchange === 'BSE' && (r.symbol === `${c}-EQ` || r.symbol === c || r.name === `${c}-EQ` || r.name === c)
    );
    if (fallback) return fallback;
  }
  return undefined;
}

interface MStockSession {
  sessionId: string;
  apiKey: string;
  clientCode: string;
  password: string;
  totpSecret: string;
  apiType: 'typea' | 'typeb';
  accessToken: string | null;
  pendingRequestToken: string | null;
  authenticated: boolean;
  createdAt: number;
}

interface ScripRecord {
  token: string;
  symbol: string;
  name: string;
  expiry: string;
  strike: number;
  lotSize: number;
  instrumentType: string;
  exchange: string;
}

type LivePeTradeStatus =
  | 'ENTRY_SUBMITTING'
  | 'ENTRY_UNCONFIRMED'
  | 'ENTRY_PENDING'
  | 'ENTRY_CANCEL_PENDING'
  | 'ENTRY_REJECTED'
  | 'ENTRY_CANCELLED'
  | 'OPEN'
  | 'EXIT_UNCONFIRMED'
  | 'EXIT_PENDING'
  | 'EXIT_REJECTED'
  | 'CLOSED';

interface LivePeTrade {
  id: string;
  clientCodeHash: string;
  sessionId: string | null;
  tradeDate: string;
  underlyingSymbol: string;
  strategyType?: 'NIFTY_OPENING_DROP' | 'FNO_OPENING_BREAK' | 'POC_FNO_OPEN_BREAK';
  rank: number;
  peSymbol: string;
  peToken: string;
  lotSize: number;
  quantity: number;
  openingDropPct: number;
  openingGapPct?: number | null;
  waitMinutes: number;
  targetProfitPct: number;
  stopLossPct?: number | null;
  windowMode?: FnoScanWindowMode | null;
  pocScanId?: string | null;
  pocRankingMode?: 'MStock Provided' | 'DB OHLC + MStock LTP' | null;
  maxLossRupees?: number | null;
  profitTargetRupees?: number | null;
  entryStartTime: string;
  entryEndTime: string;
  entryAtMs: number;
  entryFilledAtMs: number | null;
  exitAtMs: number;
  hardExitAtMs: number;
  entryOrderId: string | null;
  entryOrderTag: string;
  entryFilledQty: number;
  entryAveragePrice: number | null;
  currentPrice: number | null;
  currentPriceAsOfMs?: number | null;
  exitOrderId: string | null;
  exitOrderTag: string;
  exitFilledQty: number;
  exitAveragePrice: number | null;
  status: LivePeTradeStatus;
  exitReason: string | null;
  error: string | null;
  isManaging: boolean;
}

interface FnoOpeningGapScanStock {
  rank: number;
  symbol: string;
  instrumentToken: string;
  marketDate: string;
  open: number | null;
  scanPrice: number | null;
  changePct: number;
}

interface FnoOpeningGapComparisonStock {
  symbol: string;
  open: number | null;
  scanPrice: number | null;
  changePct: number;
  loserRank: number | null;
}

interface FnoOpeningGapScanResponse {
  ok: true;
  marketDate: string;
  scanStartTime: string;
  scanEndTime: string;
  windowMode: FnoScanWindowMode;
  scanCapturedAt: string;
  dataReceivedAt: string;
  universeTotal: number;
  rankingSource: 'MSTOCK_NSE_ALL_LOSERS';
  rankingReady: boolean;
  providerResultCount: number;
  matchedFnoCount: number;
  omittedCount: number;
  omitted: string[];
  ranked: FnoOpeningGapScanStock[];
  compared: FnoOpeningGapComparisonStock[];
  dataNotice: string;
}

type FnoPocRankingMode = 'MStock Provided' | 'DB OHLC + MStock LTP';

interface FnoPocScanSnapshot {
  scanId: string;
  clientCodeHash: string;
  mode: FnoPocRankingMode;
  marketDate: string;
  scanStartTime: string;
  scanEndTime: string;
  capturedAt: string;
  expiresAt: number;
  entriesStopped: boolean;
  candidates: Array<{ rank: number; symbol: string; instrumentToken: string; changePct: number }>;
  openingPrices: Record<string, number>;
  peTokensBySymbol: Record<string, string[]>;
}

const sessions = new Map<string, MStockSession>();
let cachedScripMaster: { fetchedAt: number; dateStr: string; records: ScripRecord[] } | null = null;
const OPTION_CHAIN_MASTER_CACHE_MS = 5 * 60 * 1000;
let cachedMStockOptionChainMaster: { fetchedAt: number; response: any } | null = null;
const livePeTrades = new Map<string, LivePeTrade>();
const livePeEntryReservations = new Set<string>();
const liveRankCache = new Map<string, { expiresAt: number; response: any }>();
const liveRankInFlight = new Map<string, Promise<{ response: any; validUntil: number }>>();
const fnoOpeningGapCache = new Map<string, { expiresAt: number; response: FnoOpeningGapScanResponse }>();
const fnoOpeningGapInFlight = new Map<string, Promise<{ response: FnoOpeningGapScanResponse; validUntil: number }>>();
const fnoOpeningGapProgress = new Map<string, { progress: FnoScanProgress; expiresAt: number }>();
const fnoPocScanSnapshots = new Map<string, FnoPocScanSnapshot>();

type FnoPocCaptureWindow = { scanStartTime: string; scanEndTime: string };

function getFnoPocCaptureWindow(query: Request['query']): FnoPocCaptureWindow | { error: string; status: number } | null {
  const scanStartTime = String(query.scanStartTime || '').trim();
  const scanEndTime = String(query.scanEndTime || '').trim();
  if (!scanStartTime && !scanEndTime) return null;
  if (!isValidPocFnoScanWindow(scanStartTime, scanEndTime)) {
    return { error: 'POC scan start must be 09:15–15:29 IST and scan end must be later, no later than 15:30 IST.', status: 400 };
  }
  const clock = getIstClock();
  if (clock.time !== scanStartTime) {
    return { error: `The POC ranking snapshot must be requested at its configured start (${scanStartTime} IST).`, status: 409 };
  }
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', weekday: 'short' }).format(new Date());
  if (weekday === 'Sat' || weekday === 'Sun') {
    return { error: 'POC F&O scans are only available on weekdays.', status: 400 };
  }
  return { scanStartTime, scanEndTime };
}

function saveFnoPocScanSnapshot(
  session: MStockSession,
  mode: FnoPocRankingMode,
  marketDate: string,
  window: FnoPocCaptureWindow,
  rankedLosers: Array<{ rank: number; symbol: string; instrumentToken: string; changePct: number }>
): FnoPocScanSnapshot {
  for (const [scanId, snapshot] of fnoPocScanSnapshots) {
    if (snapshot.expiresAt <= Date.now()) fnoPocScanSnapshots.delete(scanId);
  }
  const capturedAt = new Date().toISOString();
  const candidates = selectPocFnoTopLosers(rankedLosers).map(candidate => ({
    rank: candidate.rank,
    symbol: candidate.symbol,
    instrumentToken: candidate.instrumentToken,
    changePct: candidate.changePct
  }));
  const scanId = crypto.randomUUID();
  const snapshot: FnoPocScanSnapshot = {
    scanId,
    clientCodeHash: getClientCodeHash(session.clientCode),
    mode,
    marketDate,
    scanStartTime: window.scanStartTime,
    scanEndTime: window.scanEndTime,
    capturedAt,
    expiresAt: getIstWindowEndMs(marketDate, window.scanEndTime) + 60 * 60 * 1000,
    entriesStopped: false,
    candidates,
    openingPrices: {},
    peTokensBySymbol: {}
  };
  fnoPocScanSnapshots.set(scanId, snapshot);
  return snapshot;
}
const livePeTradeStorePath = path.resolve(__dirname, 'data', 'mstock_live_pe_trades.json');

function getClientCodeHash(clientCode: string): string {
  return crypto.createHash('sha256').update(clientCode.trim().toUpperCase()).digest('hex');
}

function persistLivePeTrades(): void {
  try {
    fs.mkdirSync(path.dirname(livePeTradeStorePath), { recursive: true });
    const records = Array.from(livePeTrades.values()).map(({ sessionId: _sessionId, isManaging: _isManaging, ...trade }) => trade);
    fs.writeFileSync(livePeTradeStorePath, JSON.stringify(records, null, 2), 'utf-8');
  } catch (err: any) {
    appLogger.log('LIVE_TRADING', 'TRADE_STATE_PERSIST_FAILED', { error: err?.message || 'Unknown error' }, 'ERROR');
  }
}

function restoreLivePeTrades(): void {
  try {
    if (!fs.existsSync(livePeTradeStorePath)) return;
    const records = JSON.parse(fs.readFileSync(livePeTradeStorePath, 'utf-8'));
    if (!Array.isArray(records)) return;
    for (const record of records) {
      if (!record?.id || !record?.clientCodeHash || !record?.underlyingSymbol || !record?.peToken) continue;
      const restoredStatus = record.status === 'ENTRY_SUBMITTING' ? 'ENTRY_UNCONFIRMED' : record.status;
      livePeTrades.set(String(record.id), {
        ...record,
        entryStartTime: record.entryStartTime || DEFAULT_ENTRY_START,
        entryEndTime: record.entryEndTime || DEFAULT_ENTRY_END,
        entryFilledAtMs: Number.isFinite(record.entryFilledAtMs)
          ? record.entryFilledAtMs
          : Number(record.entryFilledQty) > 0 ? Number(record.entryAtMs) : null,
        hardExitAtMs: Number.isFinite(record.hardExitAtMs) ? record.hardExitAtMs : Number(record.exitAtMs),
        status: restoredStatus,
        sessionId: null,
        isManaging: false
      } as LivePeTrade);
    }
  } catch (err: any) {
    appLogger.log('LIVE_TRADING', 'TRADE_STATE_RESTORE_FAILED', { error: err?.message || 'Unknown error' }, 'ERROR');
  }
}

restoreLivePeTrades();

function attachLivePeTradesToSession(session: MStockSession): void {
  if (!LIVE_TRADING_ENABLED || session.apiType !== 'typeb' || !session.accessToken) return;
  const clientCodeHash = getClientCodeHash(session.clientCode);
  let attached = false;
  for (const trade of livePeTrades.values()) {
    if (trade.clientCodeHash !== clientCodeHash || trade.status === 'CLOSED') continue;
    trade.sessionId = session.sessionId;
    attached = true;
  }
  if (attached) {
    persistLivePeTrades();
    appLogger.log('LIVE_TRADING', 'ACTIVE_TRADES_REATTACHED', { clientCodeMasked: maskClientCode(session.clientCode) });
  }
}

function getIstClock(date = new Date()): { date: string; time: string } {
  return {
    date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(date),
    time: new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(date)
  };
}

function getPublicLivePeTrade(trade: LivePeTrade) {
  const { clientCodeHash: _clientCodeHash, sessionId: _sessionId, isManaging: _isManaging, ...publicTrade } = trade;
  if (
    publicTrade.status === 'OPEN' &&
    (!publicTrade.currentPriceAsOfMs ||
      publicTrade.currentPriceAsOfMs > Date.now() ||
      Date.now() - publicTrade.currentPriceAsOfMs > LIVE_CANDLE_MAX_AGE_MS ||
      publicTrade.tradeDate !== getIstDateString())
  ) {
    publicTrade.currentPrice = null;
    publicTrade.currentPriceAsOfMs = null;
  }
  return publicTrade;
}

function isMStockSuccess(data: any): boolean {
  const status = String(data?.status ?? '').toLowerCase();
  return data?.status === true || status === 'true' || status === 'success' || status === 'ok';
}

async function getMStockOptionChainMaster(session: MStockSession): Promise<any> {
  if (cachedMStockOptionChainMaster && Date.now() - cachedMStockOptionChainMaster.fetchedAt < OPTION_CHAIN_MASTER_CACHE_MS) {
    return cachedMStockOptionChainMaster.response;
  }
  const request = buildMStockOptionChainMasterRequest();
  const response = await httpsJsonRequest(
    request.method,
    `${MSTOCK_BASE_URL}${request.path}`,
    buildMStockAuthHeaders(session)
  );
  if (!response.ok || !isMStockSuccess(response.data)) {
    throw new Error(formatMStockError(response.data, `MStock option expiry lookup failed (HTTP ${response.status}).`));
  }
  cachedMStockOptionChainMaster = { fetchedAt: Date.now(), response: response.data };
  return response.data;
}

function findMStockOptionChainUnderlying(records: ScripRecord[], input: any): ScripRecord | undefined {
  const token = String(input?.token || '').trim();
  const symbol = String(input?.symbol || '').trim();
  const name = String(input?.name || '').trim();
  if (!/^\d{1,12}$/.test(token) || !symbol || !name) return undefined;
  return records.find(record =>
    record.exchange === 'NSE' &&
    record.token === token &&
    record.symbol === symbol &&
    record.name === name &&
    !record.expiry &&
    !(Number(record.strike) > 0) &&
    /^(EQ|INDEX|INDICES|IDX|INDX|AMXIDX)$/i.test(record.instrumentType)
  );
}

function getMStockFetchedQuotes(response: any): any[] {
  const data = response?.data?.data || response?.data;
  return Array.isArray(data?.fetched) ? data.fetched : [];
}

function getMStockQuoteToken(quote: any): string {
  return String(quote?.symbolToken ?? quote?.symboltoken ?? quote?.symbol_token ?? quote?.instrument_token ?? quote?.token ?? '').trim();
}

function getMStockQuotePrice(quote: any): number | null {
  for (const value of [quote?.ltp, quote?.last_price, quote?.lastPrice]) {
    const price = Number(value);
    if (value !== null && value !== undefined && value !== '' && Number.isFinite(price) && price > 0) return price;
  }
  return null;
}

function getMStockOrderList(data: any): any[] {
  return Array.isArray(data?.data) ? data.data : Array.isArray(data?.data?.orders) ? data.data.orders : [];
}

function getMStockOrderStatus(order: any): string {
  return String(order?.orderstatus || order?.status || '').trim().toUpperCase();
}

function getMStockFilledQuantity(order: any): number {
  return Number(order?.filledshares ?? order?.filledquantity ?? order?.filled_qty ?? 0) || 0;
}

function getMStockAveragePrice(order: any): number {
  return Number(order?.averageprice ?? order?.averagePrice ?? order?.avgprice ?? 0) || 0;
}

function isMStockOrderComplete(order: any, quantity: number): boolean {
  const status = getMStockOrderStatus(order);
  return getMStockFilledQuantity(order) >= quantity || ['COMPLETE', 'COMPLETED', 'FILLED', 'TRADED'].includes(status);
}

function isMStockOrderRejectedOrCancelled(order: any): boolean {
  const status = getMStockOrderStatus(order);
  return status.includes('REJECT') || status.includes('CANCEL');
}

async function fetchMStockOrderBook(session: MStockSession): Promise<any[]> {
  const url = `${MSTOCK_BASE_URL}/openapi/typeb/orders`;
  const response = await httpsJsonRequest('GET', url, buildMStockAuthHeaders(session), undefined, true);
  if (!response.ok || !isMStockSuccess(response.data)) {
    throw new Error(formatMStockError(response.data, `MStock order book failed (HTTP ${response.status}).`));
  }
  return getMStockOrderList(response.data);
}

async function fetchMStockOrder(session: MStockSession, orderId: string | null, orderTag: string): Promise<any | null> {
  const orders = await fetchMStockOrderBook(session);
  return orders.find(order => String(order?.orderid || order?.orderId || '') === String(orderId || '')) ||
    orders.find(order => String(order?.ordertag || '') === orderTag) ||
    null;
}

async function callMStockTypeBApi(
  session: MStockSession,
  requestSpec: { method: 'POST'; path: string; parameters: Record<string, unknown> }
) {
  return httpsJsonRequest(
    requestSpec.method,
    `${MSTOCK_BASE_URL}${requestSpec.path}`,
    buildMStockAuthHeaders(session),
    requestSpec.parameters
  );
}

const mstockSessionCandleCache = new Map<string, VerifiedIntradayCandle[]>();

async function fetchMStockTypeBFullSessionIntradayCandles(
  session: MStockSession,
  exchange: string,
  token: string,
  marketDate: string,
  maxAgeMs = LIVE_CANDLE_MAX_AGE_MS
): Promise<{
  candles: VerifiedIntradayCandle[];
  lastCandle: VerifiedIntradayCandle | null;
  hasFullPrefix: boolean;
  error: string | null;
}> {
  let response;
  try {
    response = await callMStockTypeBApi(
      session,
      buildMStockTypeBIntradayRequest(exchange, token, 'ONE_MINUTE')
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Network error';
    return { candles: [], lastCandle: null, hasFullPrefix: false, error: `MStock intraday request failed: ${message}` };
  }
  if (!response.ok) {
    const providerError = formatMStockProviderError(response.data);
    return {
      candles: [],
      lastCandle: null,
      hasFullPrefix: false,
      error: `MStock rejected intraday request (HTTP ${response.status}${providerError ? `; ${providerError}` : ''}).`
    };
  }
  const payload = response?.data?.data;
  const rawCandles = Array.isArray(payload?.candles)
    ? payload.candles
    : Array.isArray(payload)
      ? payload
      : null;
  let validated = validateMStockIntradayCandles(rawCandles, marketDate, Date.now(), maxAgeMs);

  if ((validated.error || !validated.lastCandle) && maxAgeMs > LIVE_CANDLE_MAX_AGE_MS) {
    const histFallback = await callMStockTypeBApi(
      session,
      buildMStockTypeBHistoricalRequest(exchange, token, 'ONE_MINUTE', `${marketDate} 09:15`, `${marketDate} 15:30`)
    ).catch(() => null);
    if (histFallback?.ok && isMStockSuccess(histFallback.data)) {
      const histPayload = histFallback.data?.data;
      const rawHist = Array.isArray(histPayload?.candles)
        ? histPayload.candles
        : Array.isArray(histPayload)
          ? histPayload
          : null;
      const histValidated = validateMStockIntradayCandles(rawHist, marketDate, Date.now(), maxAgeMs);
      if (!histValidated.error && histValidated.lastCandle) {
        validated = histValidated;
      }
    }
  }

  if (validated.error || !validated.lastCandle) {
    return {
      candles: [],
      lastCandle: null,
      hasFullPrefix: false,
      error: validated.error || 'MStock intraday candle request failed.'
    };
  }

  const cacheKey = `${marketDate}:${exchange.toUpperCase()}:${token}`;
  let prefixCandles = mstockSessionCandleCache.get(cacheKey) || [];

  if (needsSessionPrefixBackfill(validated.candles, prefixCandles)) {
    const histResponse = await callMStockTypeBApi(
      session,
      buildMStockTypeBHistoricalRequest(exchange, token, 'ONE_MINUTE', `${marketDate} 09:15`, `${marketDate} 15:30`)
    ).catch(() => null);
    if (histResponse?.ok && isMStockSuccess(histResponse.data)) {
      const histPayload = histResponse.data?.data;
      const rawHistCandles = Array.isArray(histPayload?.candles)
        ? histPayload.candles
        : Array.isArray(histPayload)
          ? histPayload
          : null;
      const histValidated = validateMStockIntradayCandles(rawHistCandles, marketDate, Date.now(), Number.MAX_SAFE_INTEGER);
      if (histValidated.candles.length > 0) {
        prefixCandles = mergeMStockSessionCandles(prefixCandles, histValidated.candles);
      }
    }
  }

  const merged = mergeMStockSessionCandles(prefixCandles, validated.candles);
  mstockSessionCandleCache.set(cacheKey, merged);
  return {
    candles: merged,
    lastCandle: validated.lastCandle,
    hasFullPrefix: merged[0]?.time === '09:15:00',
    error: null
  };
}

async function fetchMStockOptionCandleMark(session: MStockSession, token: string): Promise<{ price: number; timestamp: number } | null> {
  if (session.apiType !== 'typeb') return null;
  const response = await callMStockTypeBApi(
    session,
    buildMStockTypeBIntradayRequest('NFO', token, 'ONE_MINUTE')
  );
  if (!response.ok || !isMStockSuccess(response.data)) return null;
  const payload = response.data?.data;
  const rawCandles = Array.isArray(payload?.candles) ? payload.candles : Array.isArray(payload) ? payload : null;
  const validated = validateMStockIntradayCandles(rawCandles, getIstDateString(), Date.now());
  if (validated.error || !validated.lastCandle) return null;
  return { price: validated.lastCandle.close, timestamp: validated.lastCandle.timestamp };
}

async function getMStockWebSocketBinaryData(data: unknown): Promise<ArrayBuffer | ArrayBufferView | null> {
  if (data instanceof ArrayBuffer) return data;
  if (ArrayBuffer.isView(data)) return data;
  if (typeof Blob !== 'undefined' && data instanceof Blob) return data.arrayBuffer();
  return null;
}

function fetchMStockOptionSnapQuote(session: MStockSession, token: string): Promise<MStockSnapQuote | null> {
  if (session.apiType !== 'typeb' || !session.apiKey || !session.accessToken || !token || !LIVE_ORDER_FRESH_DEPTH_SUPPORTED) {
    return Promise.resolve(null);
  }

  const endpoint = new URL(MSTOCK_WEBSOCKET_URL);
  endpoint.searchParams.set('API_KEY', session.apiKey);
  endpoint.searchParams.set('ACCESS_TOKEN', session.accessToken);

  let socket: WebSocket;
  try {
    socket = new globalThis.WebSocket(endpoint.toString());
    socket.binaryType = 'arraybuffer';
  } catch {
    return Promise.resolve(null);
  }

  return new Promise(resolve => {
    let settled = false;
    const timeout = setTimeout(() => finish(null), LIVE_PE_SNAP_QUOTE_TIMEOUT_MS);
    const finish = (quote: MStockSnapQuote | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try {
        socket.close();
      } catch {
        // A failed or already-closed socket is still a fail-closed quote result.
      }
      resolve(quote);
    };

    socket.addEventListener('open', () => {
      if (settled) {
        try {
          socket.close();
        } catch {
          // The socket may already have closed after the quote timeout.
        }
        return;
      }
      try {
        socket.send(`LOGIN:${session.accessToken}`);
        socket.send(JSON.stringify({
          correlationID: `live-pe-${crypto.randomBytes(6).toString('hex')}`,
          action: 1,
          params: {
            mode: 3,
            tokenList: [{ exchangeType: 2, tokens: [token] }]
          }
        }));
      } catch {
        finish(null);
      }
    }, { once: true });

    socket.addEventListener('message', event => {
      void getMStockWebSocketBinaryData(event.data).then(binaryData => {
        if (!binaryData || settled) return;
        const quote = parseMStockSnapQuoteFrame(binaryData, token);
        if (isFreshMStockSnapQuote(quote, Date.now())) finish(quote);
      }).catch(() => {
        // Ignore unsupported frames and continue waiting for a valid Snap Quote.
      });
    });

    socket.addEventListener('error', () => finish(null), { once: true });
    socket.addEventListener('close', () => finish(null), { once: true });
  });
}

async function submitMStockPeOrder(
  session: MStockSession,
  contract: ScripRecord,
  transactionType: 'BUY' | 'SELL',
  quantity: number,
  orderTag: string
): Promise<any> {
  const url = `${MSTOCK_BASE_URL}/openapi/typeb/orders/regular`;
  const response = await httpsJsonRequest(
    'POST',
    url,
    buildMStockAuthHeaders(session),
    {
      variety: 'NORMAL',
      tradingsymbol: contract.symbol,
      symboltoken: contract.token,
      exchange: 'NFO',
      transactiontype: transactionType,
      ordertype: 'MARKET',
      quantity: String(quantity),
      producttype: 'INTRADAY',
      price: '0',
      triggerprice: '0',
      squareoff: '0',
      stoploss: '0',
      trailingStopLoss: '',
      disclosedquantity: '0',
      duration: 'DAY',
      ordertag: orderTag
    },
    true
  );
  if (!response.ok || !isMStockSuccess(response.data)) {
    throw new Error(formatMStockError(response.data, `MStock ${transactionType} order failed (HTTP ${response.status}).`));
  }
  return response.data;
}

async function cancelMStockPeOrder(session: MStockSession, orderId: string): Promise<void> {
  const url = `${MSTOCK_BASE_URL}/openapi/typeb/orders/regular/${encodeURIComponent(orderId)}`;
  const response = await httpsJsonRequest(
    'DELETE',
    url,
    buildMStockAuthHeaders(session),
    { variety: 'NORMAL', orderid: orderId },
    true
  );
  if (!response.ok || !isMStockSuccess(response.data)) {
    throw new Error(formatMStockError(response.data, `MStock order cancellation failed (HTTP ${response.status}).`));
  }
}

function makeLivePeOrderTag(prefix: string, tradeDate: string, symbol: string): string {
  const datePart = tradeDate.replace(/-/g, '').slice(2);
  const symbolPart = symbol.replace(/[^A-Z0-9]/g, '').slice(0, 4);
  const randomPart = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}${datePart}${symbolPart}${randomPart}`.slice(0, 20);
}

function getLivePeTradesForSession(session: MStockSession): LivePeTrade[] {
  const clientCodeHash = getClientCodeHash(session.clientCode);
  return Array.from(livePeTrades.values())
    .filter(trade => trade.clientCodeHash === clientCodeHash)
    .sort((a, b) => b.entryAtMs - a.entryAtMs);
}

async function manageLivePeTrade(trade: LivePeTrade): Promise<void> {
  if (!LIVE_TRADING_ENABLED || trade.isManaging || !trade.sessionId) return;
  const session = sessions.get(trade.sessionId);
  if (!session?.authenticated || !session.accessToken || session.apiType !== 'typeb') return;

  trade.isManaging = true;
  try {
    if (trade.status === 'ENTRY_UNCONFIRMED') {
      const order = await fetchMStockOrder(session, null, trade.entryOrderTag);
      if (!order) return;
      trade.entryOrderId = String(order?.orderid || order?.orderId || '') || null;
      trade.status = trade.entryOrderId ? 'ENTRY_PENDING' : 'ENTRY_UNCONFIRMED';
      persistLivePeTrades();
    }

    if (trade.status === 'ENTRY_PENDING' || trade.status === 'ENTRY_CANCEL_PENDING') {
      const order = await fetchMStockOrder(session, trade.entryOrderId, trade.entryOrderTag);
      if (!order) return;
      const filledQty = getMStockFilledQuantity(order);
      const averagePrice = getMStockAveragePrice(order);
      const previousFilledQty = trade.entryFilledQty;
      trade.entryFilledQty = Math.max(trade.entryFilledQty, Math.min(trade.quantity, filledQty));
      if (averagePrice > 0) trade.entryAveragePrice = averagePrice;
      if (previousFilledQty === 0 && trade.entryFilledQty > 0) {
        trade.entryFilledAtMs = Date.now();
        trade.entryAtMs = trade.entryFilledAtMs;
        trade.exitAtMs = getEntryExitDeadlineMs(trade.entryFilledAtMs, trade.waitMinutes, trade.hardExitAtMs);
      }

      if (isMStockOrderRejectedOrCancelled(order)) {
        if (trade.entryFilledQty > 0 && trade.entryAveragePrice && trade.entryAveragePrice > 0) {
          trade.status = 'OPEN';
        } else {
          trade.status = getMStockOrderStatus(order).includes('REJECT') ? 'ENTRY_REJECTED' : 'ENTRY_CANCELLED';
        }
        trade.error = String(order?.text || '') || null;
        persistLivePeTrades();
      } else if (
        trade.entryFilledQty >= trade.quantity &&
        trade.entryAveragePrice !== null &&
        trade.entryAveragePrice > 0
      ) {
        trade.status = 'OPEN';
        trade.error = null;
        persistLivePeTrades();
      } else if (trade.status === 'ENTRY_PENDING' && Date.now() >= trade.exitAtMs && trade.entryOrderId) {
        trade.status = 'ENTRY_CANCEL_PENDING';
        trade.error = 'Entry order remained unfilled at the entry-window cutoff; cancellation requested.';
        persistLivePeTrades();
        try {
          await cancelMStockPeOrder(session, trade.entryOrderId);
        } catch (err: any) {
          trade.error = `Entry cancellation could not be confirmed: ${err?.message || 'Unknown error'}`;
          persistLivePeTrades();
          appLogger.log('LIVE_TRADING', 'ENTRY_CANCEL_FAILED', { tradeId: trade.id, orderId: trade.entryOrderId, error: trade.error }, 'ERROR');
        }
        return;
      } else {
        return;
      }
    }

    if (trade.status === 'EXIT_UNCONFIRMED') {
      const order = await fetchMStockOrder(session, null, trade.exitOrderTag);
      if (!order) return;
      trade.exitOrderId = String(order?.orderid || order?.orderId || '') || null;
      trade.status = trade.exitOrderId ? 'EXIT_PENDING' : 'EXIT_UNCONFIRMED';
      persistLivePeTrades();
    }

    if (trade.status === 'EXIT_PENDING') {
      const order = await fetchMStockOrder(session, trade.exitOrderId, trade.exitOrderTag);
      if (!order) return;
      trade.exitFilledQty = Math.max(trade.exitFilledQty, Math.min(trade.entryFilledQty, getMStockFilledQuantity(order)));
      const averagePrice = getMStockAveragePrice(order);
      if (averagePrice > 0) trade.exitAveragePrice = averagePrice;
      if (trade.exitFilledQty >= trade.entryFilledQty && trade.entryFilledQty > 0) {
        trade.status = 'CLOSED';
        trade.error = null;
        appLogger.log('LIVE_TRADING', 'PE_POSITION_CLOSED', {
          tradeId: trade.id,
          exitOrderId: trade.exitOrderId,
          quantity: trade.exitFilledQty,
          averageExitPrice: trade.exitAveragePrice,
          exitReason: trade.exitReason
        });
        persistLivePeTrades();
      } else if (isMStockOrderRejectedOrCancelled(order)) {
        trade.status = 'EXIT_REJECTED';
        trade.error = String(order?.text || 'Broker rejected or cancelled the exit; check the remaining open quantity in MStock.');
        appLogger.log('LIVE_TRADING', 'PE_EXIT_REJECTED', {
          tradeId: trade.id,
          exitOrderId: trade.exitOrderId,
          filledQty: trade.exitFilledQty,
          openQty: Math.max(0, trade.entryFilledQty - trade.exitFilledQty),
          error: trade.error
        }, 'ERROR');
        persistLivePeTrades();
      }
      return;
    }

    if (trade.status === 'OPEN' && trade.entryAveragePrice && trade.entryFilledQty > 0) {
      let currentPrice: number | null = null;
      try {
        const marketMark = await fetchMStockOptionCandleMark(session, trade.peToken);
        if (marketMark) {
          currentPrice = marketMark.price;
          trade.currentPrice = marketMark.price;
          trade.currentPriceAsOfMs = marketMark.timestamp;
          trade.error = null;
        } else {
          trade.error = 'Fresh current-date PE candle unavailable; target/stop-loss exits cannot be evaluated from stale prices.';
        }
      } catch (err: any) {
        trade.error = `Fresh current-date PE candle unavailable: ${err?.message || 'Unknown error'}`;
      }
      const exitReason = trade.strategyType === 'POC_FNO_OPEN_BREAK'
        ? getPocFnoExitReason(
            trade.entryAveragePrice,
            currentPrice,
            trade.entryFilledQty,
            trade.exitAtMs,
            Date.now(),
            trade.maxLossRupees ?? POC_FNO_MAX_LOSS_RUPEES,
            trade.profitTargetRupees ?? POC_FNO_PROFIT_TARGET_RUPEES
          )
        : getLivePeExitReason(
            trade.entryAveragePrice,
            currentPrice ?? 0,
            trade.exitAtMs,
            Date.now(),
            trade.targetProfitPct,
            trade.stopLossPct ?? undefined
          );
      persistLivePeTrades();
      if (!exitReason) return;

      if (trade.strategyType === 'POC_FNO_OPEN_BREAK') {
        trade.exitReason = exitReason === 'PROFIT_TARGET'
          ? `PE position P&L reached ₹${trade.profitTargetRupees ?? POC_FNO_PROFIT_TARGET_RUPEES} profit target.`
          : exitReason === 'STOP_LOSS'
          ? `PE position P&L reached -₹${trade.maxLossRupees ?? POC_FNO_MAX_LOSS_RUPEES} stop-loss.`
          : `POC F&O selected end time reached (${trade.entryEndTime} IST).`;
      } else {
        trade.exitReason =
          exitReason === 'PROFIT_TARGET'
            ? `PE premium reached +${trade.targetProfitPct}% from average fill.`
            : exitReason === 'STOP_LOSS'
            ? `PE premium reached -${trade.stopLossPct}% stop-loss from average fill.`
            : trade.hardExitAtMs <= (trade.entryFilledAtMs ?? trade.entryAtMs) + trade.waitMinutes * 60 * 1000
            ? `Entry-window hard exit reached (${trade.entryEndTime} IST).`
            : `Maximum ${trade.waitMinutes}-minute hold after entry reached (${getIstClock(new Date(trade.exitAtMs)).time} IST).`;
      }
      trade.exitOrderTag = makeLivePeOrderTag('PX', trade.tradeDate, trade.underlyingSymbol);
      trade.status = 'EXIT_UNCONFIRMED';
      trade.error = null;
      persistLivePeTrades();
      try {
        const orderResponse = await submitMStockPeOrder(
          session,
          { token: trade.peToken, symbol: trade.peSymbol, name: trade.peSymbol, exchange: 'NFO', lotSize: trade.lotSize, strike: 0, expiry: '', instrumentType: 'OPTSTK' },
          'SELL',
          trade.entryFilledQty,
          trade.exitOrderTag
        );
        trade.exitOrderId = String(orderResponse?.data?.orderid || orderResponse?.data?.orderId || orderResponse?.orderid || '') || null;
        trade.status = trade.exitOrderId ? 'EXIT_PENDING' : 'EXIT_UNCONFIRMED';
        if (!trade.exitOrderId) trade.error = 'Broker response did not contain an exit order ID; order-book reconciliation is pending.';
        appLogger.log('LIVE_TRADING', 'PE_EXIT_SUBMITTED', {
          tradeId: trade.id,
          exitOrderId: trade.exitOrderId,
          quantity: trade.entryFilledQty,
          exitReason: trade.exitReason
        });
        persistLivePeTrades();
      } catch (err: any) {
        trade.error = `Exit submission outcome is uncertain; order-book reconciliation required: ${err?.message || 'Unknown error'}`;
        appLogger.log('LIVE_TRADING', 'PE_EXIT_SUBMISSION_UNCERTAIN', { tradeId: trade.id, orderTag: trade.exitOrderTag, error: trade.error }, 'ERROR');
        persistLivePeTrades();
      }
    }
  } catch (err: any) {
    trade.error = err?.message || 'Live position monitor failed.';
    appLogger.log('LIVE_TRADING', 'PE_POSITION_MONITOR_FAILED', { tradeId: trade.id, error: trade.error }, 'ERROR');
  } finally {
    trade.isManaging = false;
  }
}

let livePeTradeMonitorTimer: ReturnType<typeof setInterval> | null = null;

function startLivePeTradeMonitor(): void {
  if (livePeTradeMonitorTimer) return;
  livePeTradeMonitorTimer = setInterval(() => {
    for (const trade of livePeTrades.values()) {
      if (trade.sessionId && !['CLOSED', 'ENTRY_REJECTED', 'ENTRY_CANCELLED', 'EXIT_REJECTED'].includes(trade.status)) {
        void manageLivePeTrade(trade);
      }
    }
  }, 5000);
}

function getServerEnvCreds() {
  return {
    apiKey: process.env.MSTOCK_API_KEY || process.env.VITE_MSTOCK_API_KEY || '',
    clientCode: process.env.MSTOCK_CLIENT_CODE || process.env.MSTOCK_USER_ID || process.env.VITE_MSTOCK_CLIENT_CODE || '',
    password: process.env.MSTOCK_PASSWORD || process.env.VITE_MSTOCK_PASSWORD || '',
    totpSecret: process.env.MSTOCK_TOTP_SECRET || process.env.VITE_MSTOCK_TOTP_SECRET || '',
    apiType: (process.env.MSTOCK_API_TYPE === 'typea' ? 'typea' : 'typeb') as 'typea' | 'typeb'
  };
}

function maskClientCode(code: string): string {
  if (!code) return '';
  if (code.length <= 4) return '****';
  return `${code.slice(0, 2)}***${code.slice(-2)}`;
}

function formatMStockError(json: any, fallback: string): string {
  if (json && typeof json === 'object') {
    if (typeof json.message === 'string' && json.message.trim()) return json.message.trim();
    if (typeof json.error === 'string' && json.error.trim()) return json.error.trim();
    if (json.errors && typeof json.errors === 'object') {
      const msgs = Object.values(json.errors).flat().filter(Boolean).map(String);
      if (msgs.length > 0) return msgs.join(' ');
    }
    if (typeof json.title === 'string' && json.title.trim()) return json.title.trim();
  }
  return fallback;
}

// RFC 6238 TOTP generator from Base32 secret (no external package needed)
function generateTotpCode(base32Secret: string): string | null {
  const cleaned = base32Secret.toUpperCase().replace(/[^A-Z2-7]/g, '');
  if (!cleaned) return null;

  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of cleaned) {
    const val = alphabet.indexOf(ch);
    if (val === -1) continue;
    bits += val.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  if (bytes.length === 0) return null;

  const counter = Math.floor(Date.now() / 1000 / 30);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const hmac = crypto.createHmac('sha1', Buffer.from(bytes)).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    1000000;

  return code.toString().padStart(6, '0');
}

function buildMStockAuthHeaders(session: MStockSession): Record<string, string> {
  const token = session.accessToken || '';
  if (session.apiType === 'typeb') {
    return {
      'X-Mirae-Version': '1',
      'Authorization': `Bearer ${token}`,
      'X-PrivateKey': session.apiKey,
      'Content-Type': 'application/json'
    };
  }
  return {
    'X-Mirae-Version': '1',
    'Authorization': `token ${session.apiKey}:${token}`,
    'X-PrivateKey': session.apiKey,
    'Content-Type': 'application/json'
  };
}

function extractSession(req: Request): MStockSession | null {
  const auth = req.headers.authorization || '';
  const xSession = typeof req.headers['x-mstock-session'] === 'string' ? req.headers['x-mstock-session'].trim() : '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : xSession;
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  // Expire sessions after 12 hours
  if (Date.now() - session.createdAt > 12 * 60 * 60 * 1000) {
    sessions.delete(token);
    return null;
  }
  return session;
}

function requireAuthenticatedSession(req: Request, res: Response, next: NextFunction) {
  const session = extractSession(req);
  if (!session || !session.authenticated || !session.accessToken) {
    res.status(401).json({
      ok: false,
      error: 'No active MStock API session. Connect your MStock session first.'
    });
    return;
  }
  (req as any).mstockSession = session;
  next();
}

function requireLocalBhavcopyRequest(req: Request, res: Response, next: NextFunction) {
  if (!isLoopbackAddress(req.socket.remoteAddress)) {
    res.status(403).json({ ok: false, error: 'Bhavcopy import endpoints are available only from this machine.' });
    return;
  }
  next();
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

async function getOrFetchScripMaster(session: MStockSession, forceRefresh = false): Promise<ScripRecord[]> {
  const todayStr = getIstDateStr();
  if (!forceRefresh && cachedScripMaster && cachedScripMaster.dateStr === todayStr) {
    return cachedScripMaster.records;
  }

  if (!forceRefresh) {
    const diskCache = readDailyScripMaster(true);
    if (diskCache && diskCache.records.length > 0) {
      cachedScripMaster = {
        fetchedAt: diskCache.fetchedAt,
        dateStr: diskCache.dateStr,
        records: diskCache.records as ScripRecord[]
      };
      return cachedScripMaster.records;
    }
  }

  const endpoint =
    session.apiType === 'typeb'
      ? `${MSTOCK_BASE_URL}/openapi/typeb/instruments/OpenAPIScripMaster`
      : `${MSTOCK_BASE_URL}/openapi/typea/instruments/scriptmaster`;

  const response = await httpsJsonRequest(
    'GET',
    endpoint,
    buildMStockAuthHeaders(session),
    undefined,
    false,
    'json',
    'OMIT'
  );

  if (!response.ok) {
    throw new Error(`MStock ScriptMaster HTTP ${response.status}`);
  }

  const text = typeof response.data?.raw === 'string' ? response.data.raw : JSON.stringify(response.data);
  // Handle JSON-wrapped or CSV response (filtered to NSE/NFO to keep daily disk snapshots compact)
  const records: ScripRecord[] = [];
  if (text.trim().startsWith('[') || text.trim().startsWith('{')) {
    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.data) ? parsed.data : [];
    for (const row of list) {
      const exch = String(row.exch_seg || row.exchange || '').toUpperCase();
      if (exch !== 'NSE' && exch !== 'NFO') continue;
      records.push({
        token: String(row.token || row.instrument_token || row.symboltoken || ''),
        symbol: String(row.symbol || row.tradingsymbol || ''),
        name: String(row.name || row.underlying || ''),
        expiry: String(row.expiry || ''),
        strike: Number(row.strike || 0),
        lotSize: Number(row.lotsize || row.lot_size || 1),
        instrumentType: String(row.instrumenttype || row.instrument_type || ''),
        exchange: exch
      });
    }
  } else {
    const lines = text.split(/\r?\n/);
    if (lines.length > 1) {
      const headers = parseCsvLine(lines[0]).map(h => h.toLowerCase());
      const idxToken = headers.findIndex(h => h === 'instrument_token' || h === 'token' || h === 'symboltoken');
      const idxSymbol = headers.findIndex(h => h === 'tradingsymbol' || h === 'symbol');
      const idxName = headers.findIndex(h => h === 'name' || h === 'underlying');
      const idxExpiry = headers.findIndex(h => h === 'expiry');
      const idxStrike = headers.findIndex(h => h === 'strike');
      const idxLot = headers.findIndex(h => h === 'lot_size' || h === 'lotsize');
      const idxType = headers.findIndex(h => h === 'instrument_type' || h === 'instrumenttype');
      const idxExch = headers.findIndex(h => h === 'exchange' || h === 'exch_seg');

      for (let i = 1; i < lines.length; i++) {
        if (!lines[i]) continue;
        const cols = parseCsvLine(lines[i]);
        const exch = idxExch >= 0 ? cols[idxExch].toUpperCase() : '';
        if (exch !== 'NSE' && exch !== 'NFO') continue;
        records.push({
          token: idxToken >= 0 ? cols[idxToken] : '',
          symbol: idxSymbol >= 0 ? cols[idxSymbol] : '',
          name: idxName >= 0 ? cols[idxName] : '',
          expiry: idxExpiry >= 0 ? cols[idxExpiry] : '',
          strike: idxStrike >= 0 ? Number(cols[idxStrike] || 0) : 0,
          lotSize: idxLot >= 0 ? Number(cols[idxLot] || 1) : 1,
          instrumentType: idxType >= 0 ? cols[idxType] : '',
          exchange: exch
        });
      }
    }
  }

  const persisted = writeDailyScripMaster(records, session.apiType);
  if (isOracleConfigured()) {
    void (async () => {
      try {
        const oracleDb = getOracleLakehouseDb();
        const res = await oracleDb.upsertRawScripMaster(records, todayStr, 'MSTOCK');
        await oracleDb.recordRawIngestionRun({
          tradeDate: todayStr,
          dataSource: 'MSTOCK',
          runType: 'SCRIPMASTER_SYNC',
          targetTable: 'RAW_MSTOCK_SCRIP_MASTER',
          status: 'SUCCESS',
          instrumentsCount: res.recordsUpserted,
          rowsWritten: res.recordsUpserted
        });
      } catch {
        // non-blocking OCI archival when raw tables are not initialized yet
      }
    })();
  }
  cachedScripMaster = {
    fetchedAt: persisted?.fetchedAt || Date.now(),
    dateStr: todayStr,
    records
  };
  appLogger.log('MSTOCK_API', 'GET ScripMaster (Daily Persisted)', {
    endpoint,
    httpStatus: response.status,
    dateStr: todayStr,
    recordCount: records.length
  });
  return records;
}

async function getAvailableScripMasterRecords(session?: MStockSession | null): Promise<{
  records: ScripRecord[];
  dateStr: string | null;
  isToday: boolean;
  fetchedAt: number | null;
  source: 'MSTOCK_LIVE' | 'DAILY_DISK_CACHE' | 'NONE';
}> {
  const todayStr = getIstDateStr();
  if (session && session.authenticated && session.accessToken) {
    try {
      const records = await getOrFetchScripMaster(session);
      const dateStr = cachedScripMaster?.dateStr || todayStr;
      return {
        records,
        dateStr,
        isToday: dateStr === todayStr,
        fetchedAt: cachedScripMaster?.fetchedAt || Date.now(),
        source: 'MSTOCK_LIVE'
      };
    } catch {
      // Fall through to latest persisted daily snapshot on disk
    }
  }

  if (cachedScripMaster && cachedScripMaster.records.length > 0) {
    return {
      records: cachedScripMaster.records,
      dateStr: cachedScripMaster.dateStr,
      isToday: cachedScripMaster.dateStr === todayStr,
      fetchedAt: cachedScripMaster.fetchedAt,
      source: 'DAILY_DISK_CACHE'
    };
  }

  const diskCache = readDailyScripMaster(false);
  if (diskCache && diskCache.records.length > 0) {
    const records = diskCache.records as ScripRecord[];
    if (diskCache.isToday) {
      cachedScripMaster = {
        fetchedAt: diskCache.fetchedAt,
        dateStr: diskCache.dateStr,
        records
      };
    }
    return {
      records,
      dateStr: diskCache.dateStr,
      isToday: diskCache.isToday,
      fetchedAt: diskCache.fetchedAt,
      source: 'DAILY_DISK_CACHE'
    };
  }

  return {
    records: [],
    dateStr: null,
    isToday: false,
    fetchedAt: null,
    source: 'NONE'
  };
}

function resolveNfoLotSizeFromScripMaster(
  records: ScripRecord[],
  symbol: string,
  preferredRecord?: ScripRecord | null,
  refIstDate = getIstDateString()
): number | null {
  return resolveNfoLotSize(records, symbol, refIstDate, preferredRecord);
}

function resolveAllNiftyLotSizesFromScripMaster(records: ScripRecord[], symbols: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  const todayIst = getIstDateString();
  for (const sym of symbols) {
    const lot = resolveNfoLotSizeFromScripMaster(records, sym, null, todayIst);
    if (lot && lot > 1) {
      out[sym] = lot;
    }
  }
  return out;
}

function normalizeToken(val: string | undefined): string {
  return typeof val === 'string' ? val.trim() : '';
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Global /api request & response logger (redacts secrets automatically; skips self-duplication on /api/logs/action)
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/logs/action') {
      next();
      return;
    }
    const startedAt = Date.now();
    const originalJson = res.json.bind(res);
    let capturedBody: unknown = undefined;
    res.json = ((body: unknown) => {
      capturedBody = body;
      return originalJson(body);
    }) as any;

    res.on('finish', () => {
      appLogger.log(
        'SERVER_API',
        `${req.method} ${req.originalUrl}`,
        {
          method: req.method,
          endpoint: req.originalUrl,
          query: req.query,
          requestBody: req.body,
          httpStatus: res.statusCode,
          durationMs: Date.now() - startedAt,
          response: capturedBody
        },
        res.statusCode >= 500 ? 'ERROR' : res.statusCode >= 400 ? 'WARN' : 'INFO'
      );
    });
    next();
  });

  // Frontend user/app action logging endpoint (backtests, matrix sweeps, paper trades, config edits)
  app.post('/api/logs/action', (req: Request, res: Response) => {
    const category = String(req.body?.category || 'APP_ACTION').trim().slice(0, 40) || 'APP_ACTION';
    const action = String(req.body?.action || 'EVENT').trim().slice(0, 120) || 'EVENT';
    const level =
      req.body?.level === 'ERROR' ? 'ERROR' : req.body?.level === 'WARN' ? 'WARN' : 'INFO';
    appLogger.log(category, action, req.body?.details, level);
    res.json({ ok: true });
  });

  // Phase 2: Breakout Data Status & Nifty 500 Universe Mapping
  app.get('/api/breakout/data-status', async (req: Request, res: Response) => {
    const session = extractSession(req);
    let mappedCount = 0;
    const unmapped: string[] = [];

    const scripAvail = await getAvailableScripMasterRecords(session).catch(() => ({
      records: [] as ScripRecord[],
      dateStr: null,
      isToday: false,
      fetchedAt: null,
      source: 'NONE' as const
    }));

    if (scripAvail.records.length > 0) {
      for (const item of NIFTY_500_UNIVERSE) {
        const found = findNseEquityScripRecord(scripAvail.records, item.symbol);
        if (found) {
          mappedCount++;
        } else {
          unmapped.push(item.symbol);
        }
      }
    }

    res.json({
      ok: true,
      universeTotal: NIFTY_500_UNIVERSE.length,
      mappedCount,
      unmappedCount: unmapped.length,
      unmappedSample: unmapped.slice(0, 10),
      sessionAuthenticated: Boolean(session?.authenticated),
      scripMasterDate: scripAvail.dateStr,
      scripMasterIsToday: scripAvail.isToday,
      scripMasterFetchedAt: scripAvail.fetchedAt,
      scripMasterSource: scripAvail.source,
      scripMasterRecordCount: scripAvail.records.length,
      cacheDir: path.resolve(process.cwd(), 'cache', 'candles')
    });
  });

  // Phase 6: Historical Breakout Backtest API (Verified MStock Historical Candles Only)
  app.post('/api/breakout/backtest', async (req: Request, res: Response) => {
    const session = extractSession(req);
    if (!session?.authenticated || !session.accessToken) {
      res.status(401).json({
        ok: false,
        error: 'Connect an authenticated MStock session in Configuration before running Historical Breakout Backtesting.'
      });
      return;
    }

    const symbol = String(req.body?.symbol || 'RELIANCE').trim().toUpperCase();
    const startDate = String(req.body?.startDate || '').trim();
    const endDate = String(req.body?.endDate || '').trim();
    const initialCapital = Math.max(1000, Number(req.body?.initialCapital || 100000));
    const stopLossMethod = (
      req.body?.stopLossMethod === 'TRAILING_STOP'
        ? 'TRAILING_STOP'
        : req.body?.stopLossMethod === 'CANDLE_LOW'
          ? 'CANDLE_LOW'
          : 'FIXED_PERCENT'
    ) as 'FIXED_PERCENT' | 'TRAILING_STOP' | 'CANDLE_LOW';
    const stopLossPct = Math.max(0.1, Number(req.body?.stopLossPct || 1.2));
    const trailingStopPct = Math.max(0.1, Number(req.body?.trailingStopPct || 0.8));
    const targetPct = Math.max(0.2, Number(req.body?.targetPct || 2.5));
    const minScore = Math.max(0, Math.min(100, Number(req.body?.minScore ?? 65)));
    const signalMode = (
      req.body?.signalMode === 'INCLUDE_PRE_BREAKOUT' ? 'INCLUDE_PRE_BREAKOUT' : 'CONFIRMED_ONLY'
    ) as 'CONFIRMED_ONLY' | 'INCLUDE_PRE_BREAKOUT';
    const slippageBps = Math.max(0, Number(req.body?.slippageBps ?? 5));

    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    const todayStr = getIstDateString();
    if (!datePattern.test(startDate) || !datePattern.test(endDate) || startDate > endDate) {
      res.status(400).json({ ok: false, error: 'Provide a valid YYYY-MM-DD startDate and endDate (startDate <= endDate).' });
      return;
    }
    if (startDate > todayStr) {
      res.status(400).json({ ok: false, error: `Start date ${startDate} is in the future (today IST is ${todayStr}).` });
      return;
    }
    const clampedEndDate = endDate > todayStr ? todayStr : endDate;
    const rangeDays = Math.round((Date.parse(`${clampedEndDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86_400_000) + 1;
    if (rangeDays > 35) {
      res.status(400).json({ ok: false, error: 'Breakout backtest range is limited to 35 calendar days per run.' });
      return;
    }

    try {
      const scrip = await getOrFetchScripMaster(session);
      const equityRec = findNseEquityScripRecord(scrip, symbol);
      if (!equityRec?.token) {
        res.status(404).json({ ok: false, error: `NSE equity token for ${symbol} was not found in the MStock Scrip Master.` });
        return;
      }

      // Fetch daily bars starting 10 days before startDate to identify actual trading dates & previousDayHigh
      const dailyStartObj = new Date(Date.parse(`${startDate}T00:00:00Z`));
      dailyStartObj.setUTCDate(dailyStartObj.getUTCDate() - 10);
      const dailyStartStr = dailyStartObj.toISOString().slice(0, 10);

      let dailyRaw: any[] = [];
      if (session.apiType === 'typea') {
        const url = `${MSTOCK_BASE_URL}/openapi/typea/instruments/historical/NSE/${equityRec.token}/day?from=${dailyStartStr}&to=${clampedEndDate}`;
        const resp = await httpsJsonRequest('GET', url, buildMStockAuthHeaders(session));
        const json: any = resp.data;
        if (resp.ok) {
          dailyRaw = Array.isArray(json?.data?.candles) ? json.data.candles : Array.isArray(json?.data) ? json.data : [];
        }
      } else {
        const resp = await callMStockTypeBApi(
          session,
          buildMStockTypeBHistoricalRequest('NSE', equityRec.token, 'ONE_DAY', dailyStartStr, clampedEndDate)
        );
        const d = resp?.data?.data;
        if (resp.ok && isMStockSuccess(resp.data)) {
          dailyRaw = Array.isArray(d?.candles) ? d.candles : Array.isArray(d) ? d : [];
        }
      }

      const dailyBars = dailyRaw
        .map((row: any) => {
          if (!Array.isArray(row) || row.length < 5) return null;
          const date = getMStockCandleIstDate(row[0]);
          const high = Number(row[2]);
          if (!date || !Number.isFinite(high) || high <= 0) return null;
          return { date, high };
        })
        .filter((d): d is { date: string; high: number } => Boolean(d))
        .sort((a, b) => a.date.localeCompare(b.date));

      const uniqueDates: string[] = [];
      const seenDates = new Set<string>();
      for (const bar of dailyBars) {
        if (bar.date >= startDate && bar.date <= clampedEndDate && !seenDates.has(bar.date)) {
          seenDates.add(bar.date);
          uniqueDates.push(bar.date);
        }
      }
      if (uniqueDates.length === 0) {
        const cursor = new Date(Date.parse(`${startDate}T00:00:00Z`));
        const endObj = new Date(Date.parse(`${clampedEndDate}T00:00:00Z`));
        while (cursor <= endObj) {
          const dow = cursor.getUTCDay();
          if (dow !== 0 && dow !== 6) uniqueDates.push(cursor.toISOString().slice(0, 10));
          cursor.setUTCDate(cursor.getUTCDate() + 1);
        }
      }

      const allTrades: any[] = [];
      const skippedDays: string[] = [];
      let verifiedSessionsCount = 0;

      for (const dateStr of uniqueDates) {
        let dayRows: any[] = [];
        if (dateStr < todayStr) {
          const cached = readCachedCandles('NSE', equityRec.token, `${dateStr}_ONE_MINUTE`);
          if (Array.isArray(cached) && cached.length >= 10) {
            dayRows = cached;
          }
        }

        if (dayRows.length === 0) {
          if (session.apiType === 'typea') {
            const url = `${MSTOCK_BASE_URL}/openapi/typea/instruments/historical/NSE/${equityRec.token}/minute?from=${dateStr}&to=${dateStr}`;
            const resp = await httpsJsonRequest('GET', url, buildMStockAuthHeaders(session)).catch(() => null);
            const json: any = resp?.data || {};
            if (resp?.ok) {
              dayRows = Array.isArray(json?.data?.candles) ? json.data.candles : Array.isArray(json?.data) ? json.data : [];
            }
          } else {
            const histResp = await callMStockTypeBApi(
              session,
              buildMStockTypeBHistoricalRequest('NSE', equityRec.token, 'ONE_MINUTE', `${dateStr} 09:15`, `${dateStr} 15:30`)
            ).catch(() => null);
            const d = histResp?.data?.data;
            if (histResp?.ok && isMStockSuccess(histResp.data)) {
              dayRows = Array.isArray(d?.candles) ? d.candles : Array.isArray(d) ? d : [];
            }
          }
          if (dayRows.length > 0 && dateStr < todayStr) {
            writeCachedCandles('NSE', equityRec.token, `${dateStr}_ONE_MINUTE`, dayRows);
          }
        }

        const validated = validateMStockIntradayCandles(
          dayRows,
          dateStr,
          Date.now(),
          Number.MAX_SAFE_INTEGER
        );
        if (validated.candles.length < 10) {
          skippedDays.push(`${dateStr} (${validated.candles.length} bars)`);
          continue;
        }
        verifiedSessionsCount++;

        let cumVolPrice = 0;
        let cumVol = 0;
        const candles: BreakoutCandleBar[] = validated.candles.map(c => {
          const vol = Math.max(0, c.volume);
          cumVolPrice += c.close * vol;
          cumVol += vol;
          return {
            time: c.time.slice(0, 5),
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
            volume: vol,
            vwap: cumVol > 0 ? Math.round((cumVolPrice / cumVol) * 100) / 100 : c.close
          };
        });

        const prevDaily = dailyBars.filter(d => d.date < dateStr);
        const previousDayHigh = prevDaily.length > 0 ? prevDaily[prevDaily.length - 1].high : 0;

        const dayTrades = runBreakoutBacktest(
          symbol,
          dateStr,
          candles,
          [],
          previousDayHigh,
          {
            initialCapital,
            stopLossMethod,
            stopLossPct,
            trailingStopPct,
            targetPct,
            minScore,
            signalMode,
            slippageBps
          }
        );
        allTrades.push(...dayTrades);
      }

      if (verifiedSessionsCount === 0) {
        res.status(404).json({
          ok: false,
          error: `No verified MStock 1-minute historical bars found for ${symbol} between ${startDate} and ${clampedEndDate}. Details: ${skippedDays.join('; ')}`
        });
        return;
      }

      const report = aggregateBacktestReport(allTrades, startDate, clampedEndDate, initialCapital);
      appLogger.log('BREAKOUT_BACKTEST', 'COMPLETED', {
        symbol,
        startDate,
        endDate: clampedEndDate,
        verifiedSessionsCount,
        totalTrades: report.totalTrades,
        winRate: report.winRate,
        totalPnl: report.totalPnl
      });

      res.json({
        ok: true,
        priceSource: session.apiType === 'typeb' ? 'MSTOCK_TYPEB_HISTORICAL' : 'MSTOCK_TYPEA_HISTORICAL',
        verifiedSessionsCount,
        skippedDays,
        report
      });
    } catch (err: any) {
      appLogger.log('BREAKOUT_BACKTEST', 'Backtest Failed', { error: err?.message }, 'ERROR');
      res.status(502).json({ ok: false, error: err?.message || 'Breakout backtest failed.' });
    }
  });

  /* Disabled legacy implementation retained temporarily for reference; it generated synthetic candles.
    const symbol = String(req.body?.symbol || 'RELIANCE').trim().toUpperCase();
    const startDate = String(req.body?.startDate || '2024-01-01');
    const endDate = String(req.body?.endDate || '2024-01-19');
    const initialCapital = Number(req.body?.initialCapital || 100000);
    const stopLossMethod = (req.body?.stopLossMethod === 'TRAILING_STOP' ? 'TRAILING_STOP' : req.body?.stopLossMethod === 'CANDLE_LOW' ? 'CANDLE_LOW' : 'FIXED_PERCENT') as 'FIXED_PERCENT' | 'TRAILING_STOP' | 'CANDLE_LOW';
    const stopLossPct = Number(req.body?.stopLossPct || 1.2);
    const trailingStopPct = Number(req.body?.trailingStopPct || 0.8);
    const targetPct = Number(req.body?.targetPct || 2.5);
    const minScore = Number(req.body?.minScore || 65);
    const signalMode = (req.body?.signalMode === 'INCLUDE_PRE_BREAKOUT' ? 'INCLUDE_PRE_BREAKOUT' : 'CONFIRMED_ONLY') as 'CONFIRMED_ONLY' | 'INCLUDE_PRE_BREAKOUT';
    const slippageBps = Number(req.body?.slippageBps !== undefined ? req.body.slippageBps : 5);

    try {
      const session = extractSession(req);
      let verifiedSpotLtp: number | null = null;
      let scripMasterLotSize: number | null = null;
      let priceSource: 'MSTOCK_LIVE_LTP' | 'BASELINE_REFERENCE' = 'BASELINE_REFERENCE';

      const scripAvail = await getAvailableScripMasterRecords(session).catch(() => null);
      if (scripAvail && scripAvail.records.length > 0) {
        scripMasterLotSize = resolveNfoLotSizeFromScripMaster(scripAvail.records, symbol);
      }

      if (session && session.authenticated && session.accessToken && scripAvail && scripAvail.records.length > 0) {
        try {
          const found = scripAvail.records.find(
            r => r.exchange === 'NSE' && (r.symbol === `${symbol}-EQ` || r.symbol === symbol || r.name === symbol)
          );
          if (found?.token && session.apiType === 'typeb') {
            const qResp = await callMStockTypeBApi(
              session,
              buildMStockTypeBQuoteRequest('LTP', 'NSE', [found.token])
            ).catch(() => null);
            const fetched = qResp?.data?.data?.fetched || [];
            if (Array.isArray(fetched) && fetched[0]) {
              const ltp = Number(fetched[0].ltp || fetched[0].last_price || 0);
              if (ltp > 0) {
                verifiedSpotLtp = ltp;
                priceSource = 'MSTOCK_LIVE_LTP';
              }
            }
          }
        } catch {
          // Fall back to baseline reference when live quote lookup fails
        }
      }

      // Resolve baseline stock price (prefer verified MStock LTP when available)
      let basePrice = verifiedSpotLtp || 1500;
      if (!verifiedSpotLtp) {
        if (symbol === 'RELIANCE') basePrice = 1300;
        else if (symbol === 'TCS') basePrice = 3850;
        else if (symbol === 'INFY') basePrice = 1520;
        else if (symbol === 'HDFCBANK') basePrice = 1640;
        else if (symbol === 'ICICIBANK') basePrice = 1020;
        else if (symbol === 'TATAMOTORS') basePrice = 810;
        else if (symbol === 'SBIN') basePrice = 620;
        else if (symbol === 'BHARTIARTL') basePrice = 1200;
        else if (symbol === 'LT') basePrice = 3500;
        else if (symbol === 'TITAN') basePrice = 3600;
        else {
          basePrice = 800 + (Math.abs(symbol.charCodeAt(0) * 47) % 2000);
        }
      }

      const generateSessionBars = (dateStr: string, dayIndex: number) => {
        let seed = 0;
        for (let i = 0; i < (symbol + dateStr).length; i++) {
          seed = (symbol + dateStr).charCodeAt(i) + ((seed << 5) - seed);
        }
        const rng = () => {
          seed = (seed * 9301 + 49297) % 233280;
          return seed / 233280;
        };

        const gapPct = (rng() - 0.45) * 1.6;
        const openPrice = Math.round(basePrice * (1 + gapPct / 100) * 100) / 100;
        const prevDayHigh = Math.round(openPrice * (1 + (0.35 + rng() * 0.75) / 100) * 100) / 100;

        let currentPrice = openPrice;
        let niftyPrice = 21500 + dayIndex * 40;
        let cumVolPrice = 0;
        let cumVol = 0;

        const candles: any[] = [];
        const niftyCandles: any[] = [];

        const hasBreakoutToday = (dayIndex % 2 === 0) || (rng() > 0.35);
        const breakoutBarIdx = 10 + Math.floor(rng() * 22);

        for (let minIdx = 0; minIdx < 375; minIdx++) {
          const totalMinutes = 9 * 60 + 15 + minIdx;
          const h = Math.floor(totalMinutes / 60);
          const m = totalMinutes % 60;
          const timeStr = `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;

          const isMorning = minIdx < 60;
          const isClose = minIdx > 315;
          const volBase = isMorning ? 70000 + rng() * 90000 : isClose ? 50000 + rng() * 80000 : 20000 + rng() * 30000;

          let deltaPct = (rng() - 0.485) * 0.0022;
          let volMultiplier = 1.0;

          if (hasBreakoutToday && minIdx >= breakoutBarIdx && minIdx <= breakoutBarIdx + 3) {
            deltaPct = 0.0035 + rng() * 0.0028;
            volMultiplier = 3.2 + rng() * 1.8;
          }

          const barOpen = currentPrice;
          currentPrice = Math.round(barOpen * (1 + deltaPct) * 100) / 100;
          const barHigh = Math.round(Math.max(barOpen, currentPrice) * (1 + rng() * 0.0008) * 100) / 100;
          const barLow = Math.round(Math.min(barOpen, currentPrice) * (1 - rng() * 0.0008) * 100) / 100;
          const barVol = Math.round(volBase * volMultiplier);

          cumVolPrice += currentPrice * barVol;
          cumVol += barVol;
          const vwap = Math.round((cumVolPrice / cumVol) * 100) / 100;

          candles.push({
            time: timeStr,
            open: barOpen,
            high: barHigh,
            low: barLow,
            close: currentPrice,
            volume: barVol,
            vwap
          });

          const niftyDelta = (rng() - 0.49) * 0.0012;
          niftyPrice = Math.round(niftyPrice * (1 + niftyDelta) * 100) / 100;
          niftyCandles.push({
            time: timeStr,
            open: niftyPrice,
            high: Math.round(niftyPrice * 1.0004 * 100) / 100,
            low: Math.round(niftyPrice * 0.9996 * 100) / 100,
            close: niftyPrice,
            volume: 120000
          });
        }

        return { candles, niftyCandles, prevDayHigh };
      };

      const start = new Date(startDate);
      const end = new Date(endDate);
      const allTrades: any[] = [];
      let dayIndex = 0;

      const cursor = new Date(start);
      while (cursor <= end && dayIndex < 35) {
        const dow = cursor.getDay();
        if (dow !== 0 && dow !== 6) {
          const dateStr = cursor.toISOString().split('T')[0];
          const sessionData = generateSessionBars(dateStr, dayIndex);
          const dayTrades = runBreakoutBacktest(
            symbol,
            dateStr,
            sessionData.candles,
            sessionData.niftyCandles,
            sessionData.prevDayHigh,
            {
              initialCapital,
              stopLossMethod,
              stopLossPct,
              trailingStopPct,
              targetPct,
              minScore,
              signalMode,
              slippageBps
            }
          );
          allTrades.push(...dayTrades);
          dayIndex++;
        }
        cursor.setDate(cursor.getDate() + 1);
      }

      const report = aggregateBacktestReport(allTrades, startDate, endDate, initialCapital);

      appLogger.log('BREAKOUT_BACKTEST', 'COMPLETED', {
        symbol,
        startDate,
        endDate,
        totalTrades: report.totalTrades,
        winRate: report.winRate,
        totalPnl: report.totalPnl,
        expectancy: report.expectancy
      });

      res.json({
        ok: true,
        priceSource,
        verifiedSpotLtp,
        scripMasterLotSize,
        lotSizeSource: scripMasterLotSize ? 'MSTOCK_SCRIPMASTER' : 'BASELINE_ESTIMATE',
        report
      });
    } catch (err: any) {
      appLogger.log('BREAKOUT_BACKTEST', 'Backtest Failed', { error: err?.message }, 'ERROR');
      res.status(502).json({ ok: false, error: err?.message || 'Backtest execution failed.' });
    }
  });
  */

  // Phase 7: Live Breakout Scan & Paper Trading Blotter
  const livePaperTrades: PaperBreakoutTrade[] = [];
  const verifiedScanCandidates = new Map<string, {
    candidate: LiveBreakoutScanItem;
    candleTimestamp: number;
  }>();

  app.get('/api/breakout/live-scan/history', async (_req: Request, res: Response) => {
    try {
      res.json({ ok: true, snapshots: await breakoutLiveScanStore.list() });
    } catch (err: any) {
      appLogger.log('PAPER_TRADING', 'LIVE_SCAN_HISTORY_LIST_FAILED', { error: err?.message || 'Unknown error' }, 'ERROR');
      res.status(500).json({ ok: false, error: 'Saved live scan history is unavailable.' });
    }
  });

  app.get('/api/breakout/live-scan/history/:id', async (req: Request, res: Response) => {
    try {
      const snapshot = await breakoutLiveScanStore.load(String(req.params.id || ''));
      if (!snapshot) {
        res.status(404).json({ ok: false, error: 'That saved live scan is not available.' });
        return;
      }
      res.json({ ok: true, snapshot });
    } catch (err: any) {
      appLogger.log('PAPER_TRADING', 'LIVE_SCAN_HISTORY_LOAD_FAILED', { error: err?.message || 'Unknown error' }, 'ERROR');
      res.status(500).json({ ok: false, error: 'Saved live scan data could not be loaded.' });
    }
  });

  app.get('/api/breakout/live-scan', async (req: Request, res: Response) => {
    try {
      const session = extractSession(req);
      const candidates: LiveBreakoutScanItem[] = [];
      const now = new Date();
      const istTime = now.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false });
      const marketDate = getIstDateString(now.getTime());

      // Core universe selection for live scan (top liquid Nifty 500 constituents)
      const scanUniverse = NIFTY_500_UNIVERSE.slice(0, 30);

      const mstockCandlesMap = new Map<string, {
        token: string;
        candles: VerifiedIntradayCandle[];
        lastCandle: VerifiedIntradayCandle;
        hasFullPrefix: boolean;
        ohlcQuote: { open: number; high: number; low: number } | null;
        receivedAt: string;
      }>();
      let quoteFetchError: string | null = null;
      const symbolFetchErrors = new Map<string, number>();
      if (session?.authenticated && session.accessToken && session.apiType === 'typeb') {
        try {
          const scrip = await getOrFetchScripMaster(session);
          const mappedSymbols: Array<{ symbol: string; token: string }> = [];
          for (const item of scanUniverse) {
            const found = findNseEquityScripRecord(scrip, item.symbol);
            if (found?.token) mappedSymbols.push({ symbol: item.symbol, token: found.token });
          }
          if (mappedSymbols.length === 0) {
            quoteFetchError = 'No NSE equity instruments from the MStock Scrip Master matched the scan universe.';
          }

          // Fetch session OHLC quotes in 2 fast batches so session Open/High/Low remain accurate after 09:37 IST
          const ohlcQuoteByToken = new Map<string, { open: number; high: number; low: number }>();
          const allTokens = mappedSymbols.map(item => item.token);
          for (let idx = 0; idx < allTokens.length; idx += 25) {
            const tokenChunk = allTokens.slice(idx, idx + 25);
            const qResp = await callMStockTypeBApi(
              session,
              buildMStockTypeBQuoteRequest('OHLC', 'NSE', tokenChunk)
            ).catch(() => null);
            const fetched = qResp?.ok && isMStockSuccess(qResp?.data) ? qResp?.data?.data?.fetched : null;
            if (Array.isArray(fetched)) {
              for (const q of fetched) {
                const tok = String(q?.symbolToken ?? q?.symboltoken ?? q?.token ?? '').trim();
                const open = Number(q?.open ?? q?.ohlc?.open ?? 0);
                const high = Number(q?.high ?? q?.ohlc?.high ?? 0);
                const low = Number(q?.low ?? q?.ohlc?.low ?? 0);
                if (tok && open > 0) {
                  ohlcQuoteByToken.set(tok, { open, high, low });
                }
              }
            }
          }

          for (let i = 0; i < mappedSymbols.length; i += 5) {
            const batch = mappedSymbols.slice(i, i + 5);
            const results = await Promise.all(batch.map(async ({ symbol, token }) => {
              const sessionResult = await fetchMStockTypeBFullSessionIntradayCandles(
                session,
                'NSE',
                token,
                marketDate
              );
              if (sessionResult.error || !sessionResult.lastCandle) {
                return { symbol, error: sessionResult.error || 'MStock intraday candle request failed.' };
              }
              if (sessionResult.candles.length < LIVE_SCANNER_MIN_CANDLES) {
                return { symbol, error: `Only ${sessionResult.candles.length} current-session candles are available; ${LIVE_SCANNER_MIN_CANDLES} are required for indicators.` };
              }
              return {
                symbol,
                data: {
                  token,
                  candles: sessionResult.candles,
                  lastCandle: sessionResult.lastCandle,
                  hasFullPrefix: sessionResult.hasFullPrefix,
                  ohlcQuote: ohlcQuoteByToken.get(token) || null,
                  receivedAt: new Date().toISOString()
                }
              };
            }));

            for (const result of results) {
              if ('data' in result && result.data) {
                mstockCandlesMap.set(result.symbol, result.data);
              } else {
                const message = 'error' in result ? result.error : 'MStock candles were unavailable.';
                symbolFetchErrors.set(message, (symbolFetchErrors.get(message) || 0) + 1);
              }
            }
          }
          if (symbolFetchErrors.size > 0) {
            quoteFetchError = `Some symbols were omitted: ${Array.from(symbolFetchErrors, ([message, count]) =>
              `${message} (${count} ${count === 1 ? 'symbol' : 'symbols'})`
            ).join('; ')}.`;
          }
        } catch (err: any) {
          quoteFetchError = 'The MStock intraday candle request failed. No fallback prices will be shown.';
          appLogger.log('PAPER_TRADING', 'Live Intraday Fetch Failed; unverified data disabled', { error: err?.message }, 'WARN');
        }
      } else if (session?.authenticated) {
        quoteFetchError = 'Date-verified Live Breakout data requires an authenticated MStock Type B session.';
      } else {
        quoteFetchError = 'Connect an authenticated MStock Type B session to load date-verified current-session candles. No offline or synthetic prices are shown.';
      }

      const dataReceivedAt = mstockCandlesMap.size > 0 ? new Date().toISOString() : null;

      for (const item of scanUniverse) {
        const sym = item.symbol;
        const marketData = mstockCandlesMap.get(sym);
        if (!marketData) continue;
        const candles = marketData.candles;
        const currentPrice = marketData.lastCandle.close;
        const open = marketData.ohlcQuote?.open || candles[0].open;
        const high = Math.max(marketData.ohlcQuote?.high || 0, ...candles.map(candle => candle.high));
        const lowCandidates = [marketData.ohlcQuote?.low || 0, ...candles.map(candle => candle.low)].filter(v => v > 0);
        const low = Math.min(...lowCandidates);
        const detection = detectBreakoutState(candles, [], 0, null);
        const scoreResult = calculateBreakoutScore(detection, {
          ...DEFAULT_SCORER_WEIGHTS,
          relativeStrength: 0,
          orderBookImbalance: 0
        });
        const bidAskImbalance: number | null = null;

        const scoreBreakdown: Record<string, { weight: number; points: number; explanation: string }> = {};
        for (const bd of scoreResult.breakdown) {
          scoreBreakdown[bd.indicator] = {
            weight: bd.weight,
            points: bd.points,
            explanation: bd.reason
          };
        }

        const candidate: LiveBreakoutScanItem = {
          symbol: sym,
          name: item.name,
          sector: item.sector,
          instrumentToken: marketData.token,
          dataSource: 'MSTOCK_INTRADAY',
          marketDate,
          lastCandleTime: marketData.lastCandle.time,
          lastCandleTimestamp: marketData.lastCandle.timestamp,
          dataReceivedAt: marketData.receivedAt,
          currentPrice,
          open,
          high,
          low,
          vwap: detection.snapshot.vwap,
          rvol: detection.snapshot.rvol,
          volumeAcceleration: detection.snapshot.volAccel,
          rsi: detection.snapshot.rsi,
          relativeStrength: null,
          breakoutLevel: detection.breakoutLevel,
          category: scoreResult.category,
          score: scoreResult.totalScore,
          scoreBreakdown,
          signalTime: marketData.lastCandle.time,
          bidAskImbalance
        };
        candidates.push(candidate);
        verifiedScanCandidates.set(sym, { candidate, candleTimestamp: marketData.lastCandle.timestamp });

        // AUTO-ENTER PAPER TRADE ONLY on fresh, current-date MStock candles.
        if (
          marketData &&
          (scoreResult.category === 'BREAKOUT' || scoreResult.category === 'BREAKOUT_CONFIRMATION') &&
          scoreResult.totalScore >= 65
        ) {
          const existingOpen = livePaperTrades.find(t => t.symbol === sym && t.status === 'OPEN');
          if (!existingOpen && livePaperTrades.length < 20 && currentPrice > 0) {
            const lotQty = Math.max(1, Math.floor(50000 / currentPrice));
            const stopLossPrice = Math.round(currentPrice * (1 - 0.012) * 100) / 100;
            const targetPrice = Math.round(currentPrice * (1 + 0.025) * 100) / 100;
            const charges = calculateIndianIntradayCharges(currentPrice, currentPrice, lotQty);

            const newTrade: PaperBreakoutTrade = {
              id: `PAPER_${sym}_${Date.now()}`,
              symbol: sym,
              signalTime: istTime,
              marketDate,
              lastCandleTime: marketData.lastCandle.time,
              currentPriceAsOfMs: marketData.lastCandle.timestamp,
              category: scoreResult.category,
              signalPrice: currentPrice,
              breakoutLevel: detection.breakoutLevel,
              currentPrice,
              highestPriceSinceSignal: currentPrice,
              lowestPriceSinceSignal: currentPrice,
              mfe: 0,
              mae: 0,
              stopLossPrice,
              targetPrice,
              quantity: lotQty,
              status: 'OPEN',
              grossPnl: 0,
              netPnl: -charges.totalCharges,
              pnlPct: 0,
              commission: charges.totalCharges,
              score: scoreResult.totalScore,
              indicators: {
                rvol: detection.snapshot.rvol,
                vwap: detection.snapshot.vwap,
                volAccel: detection.snapshot.volAccel,
                rsi: detection.snapshot.rsi,
                momentum: detection.snapshot.momentum,
                relativeStrengthVsNifty: detection.snapshot.relativeStrengthVsNifty,
                bidAskImbalance
              }
            };
            livePaperTrades.unshift(newTrade);
            appLogger.log('PAPER_TRADING', 'ENTER_POSITION', {
              id: newTrade.id,
              symbol: sym,
              category: newTrade.category,
              signalPrice: currentPrice,
              stopLossPrice,
              targetPrice,
              score: newTrade.score
            });
          }
        }
      }

      candidates.sort((a, b) => b.score - a.score);

      // UPDATE ALL EXISTING OPEN PAPER TRADES WITH CURRENT MARKET TICKS
      for (const pt of livePaperTrades) {
        if (pt.status !== 'OPEN') continue;
        const matchingCand = candidates.find(c => c.symbol === pt.symbol);
        if (!matchingCand) continue;

        const cp = matchingCand.currentPrice;
        pt.currentPrice = cp;
        pt.marketDate = matchingCand.marketDate;
        pt.lastCandleTime = matchingCand.lastCandleTime;
        pt.currentPriceAsOfMs = matchingCand.lastCandleTimestamp;
        if (cp > pt.highestPriceSinceSignal) pt.highestPriceSinceSignal = cp;
        if (cp < pt.lowestPriceSinceSignal) pt.lowestPriceSinceSignal = cp;

        pt.mfe = Math.round(((pt.highestPriceSinceSignal - pt.signalPrice) / pt.signalPrice) * 10000) / 100;
        pt.mae = Math.round(((pt.lowestPriceSinceSignal - pt.signalPrice) / pt.signalPrice) * 10000) / 100;

        const grossPnl = Math.round((cp - pt.signalPrice) * pt.quantity * 100) / 100;
        const charges = calculateIndianIntradayCharges(pt.signalPrice, cp, pt.quantity);
        pt.grossPnl = grossPnl;
        pt.commission = charges.totalCharges;
        pt.netPnl = Math.round((grossPnl - charges.totalCharges) * 100) / 100;
        pt.pnlPct = Math.round((pt.netPnl / (pt.signalPrice * pt.quantity)) * 10000) / 100;

        if (cp >= pt.targetPrice) {
          pt.status = 'TARGET_HIT';
          pt.exitPrice = pt.targetPrice;
          pt.exitTime = istTime;
          pt.exitReason = 'Target Hit (+2.5%)';
          const grossPnl = Math.round((pt.exitPrice - pt.signalPrice) * pt.quantity * 100) / 100;
          const charges = calculateIndianIntradayCharges(pt.signalPrice, pt.exitPrice, pt.quantity);
          pt.grossPnl = grossPnl;
          pt.commission = charges.totalCharges;
          pt.netPnl = Math.round((grossPnl - charges.totalCharges) * 100) / 100;
          pt.pnlPct = Math.round((pt.netPnl / (pt.signalPrice * pt.quantity)) * 10000) / 100;
          appLogger.log('PAPER_TRADING', 'EXIT_TARGET', { id: pt.id, symbol: pt.symbol, pnl: pt.netPnl });
        } else if (cp <= pt.stopLossPrice) {
          pt.status = 'SL_HIT';
          pt.exitPrice = pt.stopLossPrice;
          pt.exitTime = istTime;
          pt.exitReason = 'Stop Loss Hit (-1.2%)';
          const grossPnl = Math.round((pt.exitPrice - pt.signalPrice) * pt.quantity * 100) / 100;
          const charges = calculateIndianIntradayCharges(pt.signalPrice, pt.exitPrice, pt.quantity);
          pt.grossPnl = grossPnl;
          pt.commission = charges.totalCharges;
          pt.netPnl = Math.round((grossPnl - charges.totalCharges) * 100) / 100;
          pt.pnlPct = Math.round((pt.netPnl / (pt.signalPrice * pt.quantity)) * 10000) / 100;
          appLogger.log('PAPER_TRADING', 'EXIT_SL', { id: pt.id, symbol: pt.symbol, pnl: pt.netPnl });
        } else if (matchingCand.category === 'FAILED_BREAKOUT') {
          pt.status = 'FAILED_BREAKOUT_EXIT';
          pt.exitPrice = cp;
          pt.exitTime = istTime;
          pt.exitReason = 'Breakout Rejection / Failed Breakout';
          const grossPnl = Math.round((pt.exitPrice - pt.signalPrice) * pt.quantity * 100) / 100;
          const charges = calculateIndianIntradayCharges(pt.signalPrice, pt.exitPrice, pt.quantity);
          pt.grossPnl = grossPnl;
          pt.commission = charges.totalCharges;
          pt.netPnl = Math.round((grossPnl - charges.totalCharges) * 100) / 100;
          pt.pnlPct = Math.round((pt.netPnl / (pt.signalPrice * pt.quantity)) * 10000) / 100;
          appLogger.log('PAPER_TRADING', 'EXIT_FAILED_BREAKOUT', { id: pt.id, symbol: pt.symbol, pnl: pt.netPnl });
        }
      }

      const activePositions = livePaperTrades.filter(t => t.status === 'OPEN').length;
      const closedTrades = livePaperTrades.filter(t => t.status !== 'OPEN');
      const totalRealizedPnl = Math.round(closedTrades.reduce((s, t) => s + t.netPnl, 0) * 100) / 100;
      const openTrades = livePaperTrades.filter(t => t.status === 'OPEN');
      const unpricedOpenPositions = openTrades.filter(t =>
        !t.currentPriceAsOfMs ||
        t.currentPriceAsOfMs > Date.now() ||
        Date.now() - t.currentPriceAsOfMs > LIVE_CANDLE_MAX_AGE_MS ||
        t.marketDate !== getIstDateString()
      ).length;
      const totalUnrealizedPnl = unpricedOpenPositions > 0
        ? null
        : Math.round(openTrades.reduce((s, t) => s + t.netPnl, 0) * 100) / 100;
      const winningClosed = closedTrades.filter(t => t.netPnl > 0).length;
      const winRate = closedTrades.length > 0 ? Math.round((winningClosed / closedTrades.length) * 10000) / 100 : 0;
      const missingCandleCount = scanUniverse.length - mstockCandlesMap.size;
      const candleDateNotice = `Only MStock Type B one-minute candles dated ${marketDate} IST, within regular market hours, no more than 120 seconds old, and with at least ${LIVE_SCANNER_MIN_CANDLES} bars are eligible. MStock timestamps are provider-supplied and are not independently certified by the exchange.`;
      const dataNotice = mstockCandlesMap.size === 0
        ? `${quoteFetchError || 'No valid current-date MStock candles were returned.'} No synthetic candidates are shown. ${candleDateNotice}`
        : missingCandleCount > 0
          ? `Showing ${mstockCandlesMap.size} of ${scanUniverse.length} symbols with verified current-date candles; all other symbols are omitted. ${quoteFetchError ? `${quoteFetchError} ` : ''}${candleDateNotice}`
          : candleDateNotice;

      let scanSnapshot = null;
      let scanArchiveError: string | null = null;
      if (mstockCandlesMap.size > 0) {
        try {
          scanSnapshot = await breakoutLiveScanStore.save({
            marketDate,
            timestamp: istTime,
            isLiveMStockData: true,
            dataNotice,
            dataReceivedAt,
            totalScanned: candidates.length,
            candidates,
            symbols: Array.from(mstockCandlesMap, ([symbol, data]) => ({
              symbol,
              token: data.token,
              lastCandleTimestamp: data.lastCandle.timestamp,
              hasFullPrefix: data.hasFullPrefix,
              ohlcQuote: data.ohlcQuote,
              receivedAt: data.receivedAt
            })),
            candlesBySymbol: Object.fromEntries(Array.from(mstockCandlesMap, ([symbol, data]) => [symbol, data.candles]))
          });
        } catch (err: any) {
          scanArchiveError = err?.message || 'The live scan could not be archived.';
          appLogger.log('PAPER_TRADING', 'LIVE_SCAN_ARCHIVE_FAILED', { marketDate, error: scanArchiveError }, 'ERROR');
        }
      }

      res.json({
        ok: true,
        timestamp: istTime,
        marketDate,
        dataReceivedAt,
        isLiveMStockData: mstockCandlesMap.size > 0,
        dataNotice,
        scanSnapshot,
        scanArchiveError,
        totalScanned: candidates.length,
        candidates,
        paperTrades: livePaperTrades,
        paperSummary: {
          activePositions,
          closedPositions: closedTrades.length,
          totalRealizedPnl,
          totalUnrealizedPnl,
          unpricedOpenPositions,
          winRate
        }
      });
    } catch (err: any) {
      appLogger.log('PAPER_TRADING', 'Live Scan Failed', { error: err?.message }, 'ERROR');
      res.status(502).json({ ok: false, error: err?.message || 'Live breakout scan failed' });
    }
  });

  // Get active paper trades
  app.get('/api/breakout/paper-trades', (_req: Request, res: Response) => {
    res.json({ ok: true, count: livePaperTrades.length, trades: livePaperTrades });
  });

  // Reset paper trades
  app.post('/api/breakout/paper-trades/reset', (_req: Request, res: Response) => {
    livePaperTrades.length = 0;
    appLogger.log('PAPER_TRADING', 'BLOTTER_RESET', {});
    res.json({ ok: true });
  });

  // Manual square-off
  app.post('/api/breakout/paper-trades/square-off', (req: Request, res: Response) => {
    const tradeId = String(req.body?.tradeId || '');
    const found = livePaperTrades.find(t => t.id === tradeId);
    if (!found || found.status !== 'OPEN') {
      res.status(404).json({ ok: false, error: 'Open trade not found.' });
      return;
    }
    if (
      !found.currentPriceAsOfMs ||
      found.currentPriceAsOfMs > Date.now() ||
      Date.now() - found.currentPriceAsOfMs > LIVE_CANDLE_MAX_AGE_MS ||
      found.marketDate !== getIstDateString()
    ) {
      res.status(409).json({ ok: false, error: 'Cannot square off a paper position using a stale price. Refresh the MStock scan first.' });
      return;
    }
    const istTime = new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false });
    found.status = 'SQUARED_OFF';
    found.exitPrice = found.currentPrice;
    found.exitTime = istTime;
    found.exitReason = 'Manual Square-Off by Trader';
    const grossPnl = Math.round((found.exitPrice - found.signalPrice) * found.quantity * 100) / 100;
    const charges = calculateIndianIntradayCharges(found.signalPrice, found.exitPrice, found.quantity);
    found.grossPnl = grossPnl;
    found.commission = charges.totalCharges;
    found.netPnl = Math.round((grossPnl - charges.totalCharges) * 100) / 100;
    found.pnlPct = Math.round((found.netPnl / (found.signalPrice * found.quantity)) * 10000) / 100;

    appLogger.log('PAPER_TRADING', 'MANUAL_SQUARE_OFF', { tradeId, pnl: found.netPnl });
    res.json({ ok: true, trade: found });
  });

  // Manual paper buy
  app.post('/api/breakout/paper-trades/buy', (req: Request, res: Response) => {
    const symbol = String(req.body?.symbol || '').trim().toUpperCase();
    const verified = verifiedScanCandidates.get(symbol);
    const now = Date.now();
    if (
      !verified ||
      getIstDateString(verified.candleTimestamp) !== getIstDateString(now) ||
      now < verified.candleTimestamp ||
      now - verified.candleTimestamp > LIVE_CANDLE_MAX_AGE_MS
    ) {
      res.status(409).json({ ok: false, error: 'A manual paper entry requires a fresh, current-date MStock candle scan for this symbol.' });
      return;
    }

    const candidate = verified.candidate;
    const price = candidate.currentPrice;
    const score = candidate.score;
    const category = candidate.category;

    const lotQty = Math.max(1, Math.floor(50000 / price));
    const stopLossPrice = Math.round(price * (1 - 0.012) * 100) / 100;
    const targetPrice = Math.round(price * (1 + 0.025) * 100) / 100;
    const charges = calculateIndianIntradayCharges(price, price, lotQty);

    const newTrade: PaperBreakoutTrade = {
      id: `PAPER_${symbol}_${Date.now()}`,
      symbol,
      signalTime: candidate.signalTime,
      marketDate: candidate.marketDate,
      lastCandleTime: candidate.lastCandleTime,
      category,
      signalPrice: price,
      breakoutLevel: candidate.breakoutLevel,
      currentPrice: price,
      highestPriceSinceSignal: price,
      lowestPriceSinceSignal: price,
      mfe: 0,
      mae: 0,
      stopLossPrice,
      targetPrice,
      quantity: lotQty,
      status: 'OPEN',
      grossPnl: 0,
      netPnl: -charges.totalCharges,
      pnlPct: 0,
      commission: charges.totalCharges,
      score,
      indicators: {
        rvol: candidate.rvol,
        vwap: candidate.vwap,
        volAccel: candidate.volumeAcceleration,
        rsi: candidate.rsi,
        momentum: 0,
        relativeStrengthVsNifty: candidate.relativeStrength,
        bidAskImbalance: candidate.bidAskImbalance
      }
    };
    livePaperTrades.unshift(newTrade);
    appLogger.log('PAPER_TRADING', 'MANUAL_PAPER_BUY', { symbol, price });
    res.json({ ok: true, trade: newTrade });
  });

  app.get('/api/mstock/live-pe-trades', requireAuthenticatedSession, (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    res.json({
      ok: true,
      liveTradingEnabled: LIVE_TRADING_ENABLED,
      trades: getLivePeTradesForSession(session).map(getPublicLivePeTrade)
    });
  });

  app.get('/api/mstock/fno-poc/live-pe-trades', requireAuthenticatedSession, (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    res.json({
      ok: true,
      liveTradingEnabled: LIVE_TRADING_ENABLED,
      trades: getLivePeTradesForSession(session)
        .filter(trade => trade.strategyType === 'POC_FNO_OPEN_BREAK')
        .map(getPublicLivePeTrade)
    });
  });

  const livePeEntryHandler = async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    if (!LIVE_ORDER_FRESH_DEPTH_SUPPORTED) {
      res.status(503).json({
        ok: false,
        liveTradingBlocked: true,
        error: 'Live entry is blocked because this server runtime does not support the timestamped MStock WebSocket Snap Quote check.'
      });
      return;
    }
    if (!LIVE_TRADING_ENABLED) {
      res.status(403).json({ ok: false, liveTradingBlocked: true, error: 'Live strategy orders are disabled by the server.' });
      return;
    }
    if (session.apiType !== 'typeb') {
      res.status(400).json({ ok: false, error: 'Live strategy orders currently support MStock Type B sessions only.' });
      return;
    }
    if (!session.accessToken) {
      res.status(401).json({ ok: false, error: 'A current authenticated MStock access token is required for live entry checks.' });
      return;
    }

    const strategyType = req.body?.strategyType === 'POC_FNO_OPEN_BREAK'
      ? 'POC_FNO_OPEN_BREAK'
      : req.body?.strategyType === 'FNO_OPENING_BREAK'
        ? 'FNO_OPENING_BREAK'
        : 'NIFTY_OPENING_DROP';
    const symbol = String(req.body?.symbol || '').trim().toUpperCase();
    const rank = Number(req.body?.rank);
    const selectedRanks: number[] = Array.isArray(req.body?.selectedRanks)
      ? req.body.selectedRanks.map((value: unknown) => Number(value))
      : [];
    const requestedPeToken = String(req.body?.peToken || '').trim();
    const requestedPeSymbol = String(req.body?.peSymbol || '').trim().toUpperCase();
    const waitMinutes = Number(req.body?.waitMinutes);
    const openingDropThresholdPct = req.body?.openingDropThresholdPct === undefined
      ? DEFAULT_OPENING_DROP_THRESHOLD_PCT
      : Number(req.body.openingDropThresholdPct);
    const entryStartTime = String(req.body?.entryStartTime || DEFAULT_ENTRY_START);
    const entryEndTime = String(req.body?.entryEndTime || DEFAULT_ENTRY_END);
    const fnoWindowMode = String(req.body?.windowMode || '');
    const fnoConfiguredScanEndTime = String(req.body?.scanEndTime || entryEndTime);
    const pocScanId = String(req.body?.pocScanId || '').trim();
    const pocConfiguredScanEndTime = String(req.body?.scanEndTime || entryEndTime);
    const fnoStopLossPct = req.body?.stopLossPct === undefined
      ? FNO_PE_DEFAULT_STOP_LOSS_PCT
      : Number(req.body.stopLossPct);

    if (strategyType === 'NIFTY_OPENING_DROP' && (
      !NIFTY_50_SYMBOLS.includes(symbol) || !Number.isInteger(rank) || rank < 1 || rank > 4 || !selectedRanks.includes(rank)
    )) {
      res.status(400).json({ ok: false, error: 'A Nifty 50 symbol and currently selected rank from #1 to #4 are required.' });
      return;
    }
    if (strategyType === 'FNO_OPENING_BREAK' && (!symbol || rank !== 1)) {
      res.status(400).json({ ok: false, error: 'The F&O strategy only accepts the #1 loser from the configured scan-start snapshot.' });
      return;
    }
    if (strategyType === 'POC_FNO_OPEN_BREAK' && (!symbol || !Number.isInteger(rank) || rank < 1 || rank > POC_FNO_MAX_CANDIDATES || !pocScanId)) {
      res.status(400).json({ ok: false, error: 'A POC scan ID and one of its ranked #1–#5 loser candidates are required.' });
      return;
    }
    const fnoWindowDuration = strategyType === 'FNO_OPENING_BREAK'
      ? getFnoScanWindowDurationMinutes(entryStartTime, entryEndTime)
      : null;
    const pocWindowDuration = strategyType === 'POC_FNO_OPEN_BREAK'
      ? getFnoScanWindowDurationMinutes(entryStartTime, entryEndTime)
      : null;
    if (!requestedPeToken || !Number.isInteger(waitMinutes) ||
        (strategyType === 'FNO_OPENING_BREAK'
          ? fnoWindowDuration === null || waitMinutes !== fnoWindowDuration
          : strategyType === 'POC_FNO_OPEN_BREAK'
            ? !isValidPocFnoScanWindow(entryStartTime, entryEndTime) ||
              pocConfiguredScanEndTime !== entryEndTime ||
              pocWindowDuration === null || waitMinutes !== pocWindowDuration
            : waitMinutes < 5 || waitMinutes > 45)) {
      res.status(400).json({ ok: false, error: strategyType === 'FNO_OPENING_BREAK'
        ? 'A PE contract token and a scan-window-matched exit duration are required.'
        : strategyType === 'POC_FNO_OPEN_BREAK'
          ? 'A PE token and the valid POC scan-window duration are required.'
        : 'A PE contract token and 5–45 minute wait duration are required.' });
      return;
    }
    if (strategyType === 'NIFTY_OPENING_DROP' && !isValidOpeningDropThresholdPct(openingDropThresholdPct)) {
      res.status(400).json({ ok: false, error: 'Opening-drop threshold must be between 0.01% and 5.00%.' });
      return;
    }
    if (strategyType === 'FNO_OPENING_BREAK') {
      const settingsError = getFnoLiveEntrySettingsError({
        windowMode: fnoWindowMode,
        scanStartTime: entryStartTime,
        scanEndTime: fnoConfiguredScanEndTime,
        liveEntryEndTime: entryEndTime,
        stopLossPct: fnoStopLossPct,
        userConfirmed: req.body?.userConfirmed === true
      });
      if (settingsError) {
        const statusCode = settingsError === 'CONFIRMATION_REQUIRED' ? 409 : 400;
        const error = settingsError === 'CONFIRMATION_REQUIRED'
          ? 'Custom-window F&O entries require explicit user confirmation.'
          : settingsError === 'INVALID_STOP_LOSS'
          ? 'F&O PE stop-loss must be greater than 0% and less than 100%.'
          : 'F&O scan window mode and start/end times are invalid.';
        res.status(statusCode).json({ ok: false, error });
        return;
      }
    }
    if (strategyType === 'POC_FNO_OPEN_BREAK' && req.body?.userConfirmed !== true) {
      res.status(409).json({ ok: false, error: 'Every POC F&O live entry requires explicit confirmation.' });
      return;
    }
    if (strategyType === 'NIFTY_OPENING_DROP' && !isValidEntryTimeWindow(entryStartTime, entryEndTime)) {
      res.status(400).json({ ok: false, error: 'A valid IST entry window between 09:15 and 15:30 is required.' });
      return;
    }

    const clock = getIstClock();
    const hardExitAtMs = getIstWindowEndMs(clock.date, entryEndTime);
    if (!isWithinEntryTimeWindow(clock.time, entryStartTime, entryEndTime)) {
      res.status(400).json({ ok: false, error: `Live entry is only allowed during ${entryStartTime}–${entryEndTime} IST; the end time is an exclusive entry cutoff and hard exit.` });
      return;
    }
    const istWeekday = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', weekday: 'short' }).format(new Date());
    if (istWeekday === 'Sat' || istWeekday === 'Sun') {
      res.status(400).json({ ok: false, error: 'Live PE entries are disabled on weekends.' });
      return;
    }

    const clientCodeHash = getClientCodeHash(session.clientCode);
    const pocSnapshot = strategyType === 'POC_FNO_OPEN_BREAK' ? fnoPocScanSnapshots.get(pocScanId) : undefined;
    const sessionHash = crypto.createHash('sha256').update(session.accessToken).digest('hex');
    const rankCacheKey = strategyType === 'FNO_OPENING_BREAK'
      ? `${sessionHash}:${entryStartTime}:${fnoConfiguredScanEndTime}:${fnoWindowMode}`
      : sessionHash;
    const latestRankSnapshot = strategyType === 'POC_FNO_OPEN_BREAK'
      ? pocSnapshot ? { expiresAt: pocSnapshot.expiresAt, response: { marketDate: pocSnapshot.marketDate, ranked: pocSnapshot.candidates } } : undefined
      : strategyType === 'FNO_OPENING_BREAK'
        ? fnoOpeningGapCache.get(rankCacheKey)
        : liveRankCache.get(rankCacheKey);
    const serverRank = latestRankSnapshot?.response?.ranked?.find((item: any) => item.symbol === symbol);
    const validFnoSnapshot = strategyType !== 'FNO_OPENING_BREAK' || Boolean(
      latestRankSnapshot?.response?.rankingSource === 'MSTOCK_NSE_ALL_LOSERS' &&
      latestRankSnapshot?.response?.rankingReady &&
      latestRankSnapshot.response.scanStartTime === entryStartTime &&
      latestRankSnapshot.response.scanEndTime === fnoConfiguredScanEndTime &&
      latestRankSnapshot.response.windowMode === fnoWindowMode &&
      latestRankSnapshot.response.ranked?.[0]?.symbol === symbol &&
      serverRank?.changePct < 0
    );
    const validPocSnapshot = strategyType !== 'POC_FNO_OPEN_BREAK' || isValidPocFnoSnapshotCandidate(pocSnapshot, {
      scanId: pocScanId,
      clientCodeHash,
      marketDate: clock.date,
      scanStartTime: entryStartTime,
      scanEndTime: pocConfiguredScanEndTime,
      symbol,
      rank,
      now: Date.now()
    });
    if (
      !latestRankSnapshot ||
      latestRankSnapshot.expiresAt <= Date.now() ||
      latestRankSnapshot.response.marketDate !== clock.date ||
      !serverRank ||
      serverRank.rank !== rank ||
      !serverRank.instrumentToken ||
      !validFnoSnapshot ||
      !validPocSnapshot
    ) {
      res.status(409).json({ ok: false, error: 'Live order blocked: a fresh server-verified ranking for this symbol is unavailable or no longer matches.' });
      return;
    }

    const id = `${strategyType === 'POC_FNO_OPEN_BREAK' ? 'LIVE_POC_FNO_PE' : strategyType === 'FNO_OPENING_BREAK' ? 'LIVE_FNO_PE' : 'LIVE_PE'}_${clock.date}_${symbol}_${clientCodeHash.slice(0, 12)}`;
    const existingTrade = livePeTrades.get(id);
    if (existingTrade) {
      existingTrade.sessionId = session.sessionId;
      res.json({ ok: true, duplicate: true, trade: getPublicLivePeTrade(existingTrade) });
      return;
    }
    if (livePeEntryReservations.has(id)) {
      res.status(202).json({ ok: true, duplicate: true, status: 'ENTRY_SUBMITTING', message: 'A live entry request for this symbol is already being processed.' });
      return;
    }
    livePeEntryReservations.add(id);

    try {
      const scrip = await getOrFetchScripMaster(session);
      const spotInstrument = findNseEquityScripRecord(scrip, symbol);
      if (!spotInstrument?.token) {
        res.status(409).json({ ok: false, error: `Could not verify the current NSE equity token for ${symbol}.` });
        return;
      }
      if (serverRank.instrumentToken !== spotInstrument.token) {
        res.status(409).json({ ok: false, error: 'Live order blocked: the ranked instrument token does not match the current MStock Scrip Master.' });
        return;
      }

      const fullSpot = await fetchMStockTypeBFullSessionIntradayCandles(
        session,
        'NSE',
        spotInstrument.token,
        clock.date
      );
      if (fullSpot.error || !fullSpot.lastCandle) {
        res.status(409).json({
          ok: false,
          error: `Live order blocked: current-date, fresh MStock spot candles could not be verified. ${fullSpot.error || ''}`.trim()
        });
        return;
      }
      const cachedOpening = niftyScanOpeningCandleCache.get(`${clock.date}:${spotInstrument.token}`);
      const openingSpotCandle =
        fullSpot.candles.find(candle => candle.time === '09:15:00') ||
        (strategyType === 'NIFTY_OPENING_DROP' && cachedOpening && cachedOpening.time.slice(11, 16) === '09:15'
          ? { ...cachedOpening, time: '09:15:00' }
          : null);
      const pocOpeningPrice = pocSnapshot?.openingPrices[symbol];
      if (!openingSpotCandle && !(strategyType === 'POC_FNO_OPEN_BREAK' && Number.isFinite(pocOpeningPrice) && Number(pocOpeningPrice) > 0)) {
        res.status(409).json({ ok: false, error: 'Live order blocked: the verified session does not include its 09:15 IST opening candle.' });
        return;
      }
      if (
        strategyType === 'POC_FNO_OPEN_BREAK' &&
        Number.isFinite(pocOpeningPrice) &&
        openingSpotCandle &&
        Math.abs(Number(pocOpeningPrice) - openingSpotCandle.open) > 0.01
      ) {
        res.status(409).json({ ok: false, error: 'Live order blocked: the newly fetched 09:15 open does not match the fixed POC scan reference.' });
        return;
      }
      const spotOpen = openingSpotCandle?.open ?? Number(pocOpeningPrice);
      const spotLow = openingSpotCandle?.low ?? 0;
      let spotPrice = fullSpot.lastCandle.close;
      let pocSpotQuoteAtMs: number | null = null;
      if (strategyType === 'POC_FNO_OPEN_BREAK') {
        const spotQuoteResponse = await callMStockTypeBApi(
          session,
          buildMStockTypeBQuoteRequest('LTP', 'NSE', [spotInstrument.token])
        );
        if (!spotQuoteResponse.ok || !isMStockSuccess(spotQuoteResponse.data)) {
          res.status(409).json({ ok: false, error: 'Live order blocked: current NSE LTP could not be verified at confirmation time.' });
          return;
        }
        const spotQuote = getMStockFetchedQuotes(spotQuoteResponse)
          .find(quote => getMStockQuoteToken(quote) === spotInstrument.token);
        const verifiedLtp = spotQuote ? getMStockQuotePrice(spotQuote) : null;
        if (verifiedLtp === null) {
          res.status(409).json({ ok: false, error: 'Live order blocked: MStock did not return a valid current NSE LTP for the candidate.' });
          return;
        }
        spotPrice = verifiedLtp;
        pocSpotQuoteAtMs = Date.now();
      }
      const fnoBreakPassed = strategyType === 'FNO_OPENING_BREAK' && hasFnoOpeningBreak(
        spotOpen,
        fullSpot.candles.map(candle => ({
          time: `${clock.date} ${candle.time}`,
          timestamp: candle.timestamp,
          close: candle.close
        })),
        clock.date,
        Date.now(),
        entryStartTime
      );
      const pocBreakPassed = strategyType === 'POC_FNO_OPEN_BREAK' && Boolean(
        pocSnapshot && pocSpotQuoteAtMs && isPocFnoOpeningBreak({
          openingPrice: spotOpen,
          ltp: spotPrice,
          marketDate: clock.date,
          quoteMarketDate: getIstClock(new Date(pocSpotQuoteAtMs)).date,
          quoteAtMs: pocSpotQuoteAtMs,
          now: Date.now()
        })
      );
      if (strategyType === 'NIFTY_OPENING_DROP' && !isQualifyingOpeningDrop(spotOpen, spotLow, openingDropThresholdPct)) {
        res.status(409).json({
          ok: false,
          error: `Server-verified opening drop is below ${openingDropThresholdPct.toFixed(2)}%; no live order was submitted.`,
          openingDropPct: getOpeningDropPct(spotOpen, spotLow)
        });
        return;
      }
      if (strategyType === 'FNO_OPENING_BREAK' && !fnoBreakPassed) {
        res.status(409).json({ ok: false, error: `Live order blocked: no completed one-minute candle at or after ${entryStartTime} has closed below the verified 09:15 opening price.` });
        return;
      }
      if (strategyType === 'POC_FNO_OPEN_BREAK' && !pocBreakPassed) {
        res.status(409).json({ ok: false, error: 'Live order blocked: a fresh current-session NSE LTP is not below the verified 09:15 opening price.' });
        return;
      }

      const selectedAtmPe = selectNearestAtmPeContract(scrip, symbol, spotPrice, clock.date, 'NFO');
      if (!selectedAtmPe) {
        res.status(404).json({ ok: false, error: `No active NFO PE contract found for ${symbol}.` });
        return;
      }
      const expectedContract = selectedAtmPe.contract;
      if (strategyType === 'POC_FNO_OPEN_BREAK' && !pocSnapshot?.peTokensBySymbol[symbol]?.includes(expectedContract.token)) {
        res.status(409).json({ ok: false, error: 'Live order blocked: the ATM PE contract was not previously resolved for this POC candidate.' });
        return;
      }
      if (expectedContract.token !== requestedPeToken) {
        res.status(400).json({ ok: false, error: 'The submitted PE is not the current nearest-expiry ATM contract for this live spot price.' });
        return;
      }
      if (requestedPeSymbol && requestedPeSymbol !== expectedContract.symbol.toUpperCase() && requestedPeSymbol !== expectedContract.name.toUpperCase()) {
        res.status(400).json({ ok: false, error: 'The PE symbol does not match the verified MStock contract token.' });
        return;
      }

      const lotSize = resolveNfoLotSizeFromScripMaster(scrip, symbol, expectedContract, clock.date) ?? expectedContract.lotSize;
      if (!Number.isInteger(lotSize) || lotSize < 1 || lotSize > 10000) {
        res.status(400).json({ ok: false, error: 'MStock did not provide a valid lot size for the selected PE contract.' });
        return;
      }

      const trade: LivePeTrade = {
        id,
        clientCodeHash,
        sessionId: session.sessionId,
        tradeDate: clock.date,
        underlyingSymbol: symbol,
        strategyType,
        pocScanId: strategyType === 'POC_FNO_OPEN_BREAK' ? pocScanId : null,
        pocRankingMode: strategyType === 'POC_FNO_OPEN_BREAK' ? pocSnapshot?.mode || null : null,
        rank,
        peSymbol: expectedContract.symbol,
        peToken: expectedContract.token,
        lotSize,
        quantity: lotSize,
        openingDropPct: strategyType === 'NIFTY_OPENING_DROP' ? getOpeningDropPct(spotOpen, spotLow) : 0,
        openingGapPct: strategyType === 'NIFTY_OPENING_DROP' ? null : Number(serverRank.changePct),
        waitMinutes,
        targetProfitPct: strategyType === 'POC_FNO_OPEN_BREAK'
          ? 0
          : strategyType === 'FNO_OPENING_BREAK' ? FNO_PE_PROFIT_TARGET_PCT : LIVE_PE_PROFIT_TARGET_PCT,
        stopLossPct: strategyType === 'FNO_OPENING_BREAK' ? fnoStopLossPct : null,
        windowMode: strategyType === 'FNO_OPENING_BREAK' ? fnoWindowMode as FnoScanWindowMode : null,
        maxLossRupees: strategyType === 'POC_FNO_OPEN_BREAK' ? POC_FNO_MAX_LOSS_RUPEES : null,
        profitTargetRupees: strategyType === 'POC_FNO_OPEN_BREAK' ? POC_FNO_PROFIT_TARGET_RUPEES : null,
        entryStartTime,
        entryEndTime,
        entryAtMs: Date.now(),
        entryFilledAtMs: null,
        exitAtMs: hardExitAtMs,
        hardExitAtMs,
        entryOrderId: null,
        entryOrderTag: makeLivePeOrderTag('PB', clock.date, symbol),
        entryFilledQty: 0,
        entryAveragePrice: null,
        currentPrice: null,
        exitOrderId: null,
        exitOrderTag: '',
        exitFilledQty: 0,
        exitAveragePrice: null,
        status: 'ENTRY_SUBMITTING',
        exitReason: null,
        error: null,
        isManaging: false
      };
      const orderBook = await fetchMStockOrderBook(session);
      const existingBuy = orderBook.find(order =>
        String(order?.symboltoken || '') === expectedContract.token &&
        String(order?.transactiontype || '').toUpperCase() === 'BUY' &&
        !isMStockOrderRejectedOrCancelled(order)
      );
      if (existingBuy) {
        trade.status = 'ENTRY_REJECTED';
        trade.error = 'A BUY order for this PE contract is already present in the broker order book; no duplicate was sent.';
        livePeTrades.set(id, trade);
        persistLivePeTrades();
        res.status(409).json({ ok: false, error: trade.error, trade: getPublicLivePeTrade(trade) });
        return;
      }

      const snapQuote = await fetchMStockOptionSnapQuote(session, expectedContract.token).catch(() => null);
      const spread = snapQuote
        ? getLivePeSpread({ depth: { buy: [{ price: snapQuote.bestBid }], sell: [{ price: snapQuote.bestAsk }] } })
        : null;
      if (!snapQuote || !isFreshMStockSnapQuote(snapQuote, Date.now()) || !spread) {
        const warning = 'Live PE entry skipped: a fresh, current-date MStock WebSocket Snap Quote with two-sided depth was unavailable. The app will retry while the signal remains active.';
        appLogger.log('LIVE_TRADING', 'PE_ENTRY_SKIPPED_MISSING_DEPTH', {
          tradeId: id,
          symbol,
          peSymbol: expectedContract.symbol,
          quoteSource: 'MStock Type B WebSocket Snap Quote',
          maxSpreadPct: LIVE_PE_MAX_SPREAD_PCT
        }, 'WARN');
        res.json({ ok: true, skipped: true, retryable: true, reason: 'DEPTH_UNAVAILABLE', warning });
        return;
      }
      if (!isLivePeSpreadWithinLimit(spread)) {
        const warning = `Live PE entry skipped: bid-ask spread ${spread.spreadPct.toFixed(3)}% exceeds the ${LIVE_PE_MAX_SPREAD_PCT.toFixed(2)}% maximum. The app will retry while the signal remains active.`;
        appLogger.log('LIVE_TRADING', 'PE_ENTRY_SKIPPED_WIDE_SPREAD', {
          tradeId: id,
          symbol,
          peSymbol: expectedContract.symbol,
          bestBid: spread.bestBid,
          bestAsk: spread.bestAsk,
          spreadPct: spread.spreadPct,
          quoteExchangeTimestamp: snapQuote.exchangeTimestamp,
          quoteAgeMs: Date.now() - snapQuote.exchangeTimestamp,
          maxSpreadPct: LIVE_PE_MAX_SPREAD_PCT
        }, 'WARN');
        res.json({
          ok: true,
          skipped: true,
          retryable: true,
          reason: 'SPREAD_TOO_WIDE',
          bestBid: spread.bestBid,
          bestAsk: spread.bestAsk,
          spreadPct: spread.spreadPct,
          quoteExchangeTimestamp: snapQuote.exchangeTimestamp,
          quoteAgeMs: Date.now() - snapQuote.exchangeTimestamp,
          maxSpreadPct: LIVE_PE_MAX_SPREAD_PCT,
          warning
        });
        return;
      }

      const currentClock = getIstClock();
      if (!isWithinEntryTimeWindow(currentClock.time, entryStartTime, entryEndTime)) {
        res.status(409).json({
          ok: false,
          error: `The ${entryStartTime}–${entryEndTime} IST entry window ended while the order was being verified; no order was submitted.`
        });
        return;
      }
      if (!isFreshMStockSnapQuote(snapQuote, Date.now())) {
        res.json({
          ok: true,
          skipped: true,
          retryable: true,
          reason: 'DEPTH_EXPIRED',
          warning: 'Live PE entry skipped: the timestamped option depth expired before order submission. The app will retry while the signal remains active.'
        });
        return;
      }

      livePeTrades.set(id, trade);
      persistLivePeTrades();

      appLogger.log('LIVE_TRADING', 'PE_ENTRY_SIGNAL_ACCEPTED', {
        tradeId: id,
        symbol,
        rank,
        peSymbol: expectedContract.symbol,
        peToken: expectedContract.token,
        quantity: lotSize,
        openingDropPct: trade.openingDropPct,
        waitMinutes,
        entryStartTime,
        entryEndTime,
        targetProfitPct: trade.targetProfitPct,
        bestBid: spread.bestBid,
        bestAsk: spread.bestAsk,
        spreadPct: spread.spreadPct,
        quoteSource: 'MStock Type B WebSocket Snap Quote',
        quoteExchangeTimestamp: snapQuote.exchangeTimestamp,
        quoteAgeMs: Date.now() - snapQuote.exchangeTimestamp,
        maxSpreadPct: LIVE_PE_MAX_SPREAD_PCT
      });

      try {
        const orderResponse = await submitMStockPeOrder(
          session,
          expectedContract,
          'BUY',
          lotSize,
          trade.entryOrderTag
        );
        trade.entryOrderId = String(orderResponse?.data?.orderid || orderResponse?.data?.orderId || orderResponse?.orderid || '') || null;
        trade.status = trade.entryOrderId ? 'ENTRY_PENDING' : 'ENTRY_UNCONFIRMED';
        if (!trade.entryOrderId) trade.error = 'Broker response did not contain an entry order ID; order-book reconciliation is pending.';
        persistLivePeTrades();
        res.status(202).json({ ok: true, trade: getPublicLivePeTrade(trade) });
      } catch (err: any) {
        trade.status = 'ENTRY_UNCONFIRMED';
        trade.error = `Entry submission outcome is uncertain; order-book reconciliation required: ${err?.message || 'Unknown error'}`;
        persistLivePeTrades();
        appLogger.log('LIVE_TRADING', 'PE_ENTRY_SUBMISSION_UNCONFIRMED', { tradeId: id, orderTag: trade.entryOrderTag, error: trade.error }, 'ERROR');
        res.status(202).json({ ok: true, trade: getPublicLivePeTrade(trade), warning: trade.error });
      }
    } catch (err: any) {
      const trade = livePeTrades.get(id);
      if (trade) {
        trade.status = 'ENTRY_REJECTED';
        trade.error = err?.message || 'Unable to verify live PE contract or order book.';
        persistLivePeTrades();
      }
      res.status(502).json({ ok: false, error: err?.message || 'Live PE entry could not be verified.' });
    } finally {
      livePeEntryReservations.delete(id);
    }
  };

  app.post('/api/mstock/live-pe-trades/entry', requireAuthenticatedSession, (req: Request, res: Response) => {
    if (req.body?.strategyType === 'POC_FNO_OPEN_BREAK') {
      res.status(400).json({ ok: false, error: 'POC F&O entries must use the dedicated POC scanner endpoint.' });
      return;
    }
    return livePeEntryHandler(req, res);
  });

  app.post('/api/mstock/fno-poc/live-pe-trades/entry', requireAuthenticatedSession, (req: Request, res: Response) => {
    if (req.body?.strategyType !== 'POC_FNO_OPEN_BREAK') {
      res.status(400).json({ ok: false, error: 'The POC F&O entry endpoint only accepts POC_FNO_OPEN_BREAK entries.' });
      return;
    }
    return livePeEntryHandler(req, res);
  });

  // Generic order-placement routes remain blocked; only the guarded Live Monitor strategy endpoint can submit orders.
  app.use(['/api/mstock/orders', '/api/mstock/order', '/api/orders', '/api/trade'], (req: Request, res: Response) => {
    appLogger.log(
      'SECURITY_BLOCK',
      `BLOCKED ${req.method} ${req.originalUrl}`,
      { reason: 'LIVE_TRADING_BLOCKED', requestBody: req.body },
      'WARN'
    );
    res.status(403).json({
      ok: false,
      blocked: true,
      liveTradingBlocked: true,
      error: 'LIVE TRADING BLOCKED: Generic order routes are disabled; only the guarded Live Monitor strategy route may place orders when server opt-in is enabled.'
    });
  });

  // Check environment & session connectivity (never leaks secret values)
  app.get('/api/mstock/status', (req: Request, res: Response) => {
    const env = getServerEnvCreds();
    const session = extractSession(req);
    res.json({
      ok: true,
      readOnlyMode: !(LIVE_TRADING_ENABLED && LIVE_ORDER_FRESH_DEPTH_SUPPORTED && session?.apiType === 'typeb' && session.authenticated),
      liveTradingEnabled: LIVE_TRADING_ENABLED,
      liveTradingBlocked: !(LIVE_TRADING_ENABLED && LIVE_ORDER_FRESH_DEPTH_SUPPORTED && session?.apiType === 'typeb' && session.authenticated),
      liveOrderSupported: LIVE_ORDER_FRESH_DEPTH_SUPPORTED && session?.apiType === 'typeb' && Boolean(session.authenticated),
      envConfigured: Boolean(env.apiKey && env.clientCode && env.password),
      hasEnvTotp: Boolean(env.totpSecret),
      envClientCodeMasked: maskClientCode(env.clientCode),
      envApiType: env.apiType,
      sessionAuthenticated: Boolean(session?.authenticated && session?.accessToken),
      sessionClientCodeMasked: session ? maskClientCode(session.clientCode) : '',
      sessionApiType: session?.apiType || env.apiType
    });
  });

  // Authenticate exclusively with server-side environment credentials.
  app.post('/api/mstock/login', async (_req: Request, res: Response) => {
    try {
      const env = getServerEnvCreds();
      const { apiKey, clientCode, password, totpSecret, apiType } = env;

      if (!apiKey || !clientCode || !password) {
        res.status(400).json({
          ok: false,
          error: 'Missing MStock API Key, Client Code, or Password. Set them in the server .env.'
        });
        return;
      }
      if (apiType === 'typeb' && !totpSecret) {
        res.status(400).json({
          ok: false,
          error: 'Set MSTOCK_TOTP_SECRET in the server .env for automatic Type B login.'
        });
        return;
      }

      // Step 1 call to api.mstock.trade (validated against the authentication allowlist)
      const loginUrl =
        apiType === 'typeb'
          ? `${MSTOCK_BASE_URL}/openapi/typeb/connect/login`
          : `${MSTOCK_BASE_URL}/openapi/typea/connect/login`;
      assertMStockAuthenticationUrl(loginUrl, 'POST');

      const loginHeaders: Record<string, string> =
        apiType === 'typeb'
          ? {
              'X-Mirae-Version': '1',
              'X-PrivateKey': apiKey,
              'Content-Type': 'application/json'
            }
          : {
              'X-Mirae-Version': '1',
              'Content-Type': 'application/x-www-form-urlencoded'
            };

      const loginBody =
        apiType === 'typeb'
          ? JSON.stringify({
              clientcode: clientCode,
              password,
              totp: totpSecret ? generateTotpCode(totpSecret) : '',
              state: ''
            })
          : new URLSearchParams({ username: clientCode, password }).toString();

      const loginStartedAt = Date.now();
      const loginResp = await fetch(loginUrl, {
        method: 'POST',
        headers: loginHeaders,
        body: loginBody
      });

      const loginJson: any = await loginResp.json().catch(() => ({}));
      appLogger.log(
        'MSTOCK_API',
        `POST ${new URL(loginUrl).pathname}`,
        {
          apiType,
          clientCodeMasked: maskClientCode(clientCode),
          httpStatus: loginResp.status,
          durationMs: Date.now() - loginStartedAt,
          response: loginJson
        },
        loginResp.ok ? 'INFO' : 'WARN'
      );
      const statusExplicitlyFalse =
        loginJson?.status === false || loginJson?.status === 'false' || loginJson?.status === 'error';
      const loginOk =
        loginResp.ok &&
        !statusExplicitlyFalse &&
        (loginJson?.status === 'success' || loginJson?.status === true || loginJson?.status === 'true' || Boolean(loginJson?.data));

      if (!loginOk) {
        res.status(loginResp.ok ? 401 : loginResp.status || 401).json({
          ok: false,
          error: formatMStockError(loginJson, `MStock login rejected (HTTP ${loginResp.status}).`),
          mstockDetails: loginJson
        });
        return;
      }

      // In MStock Type B, connect/login returns a pre-auth jwtToken/refreshToken that MUST still pass Step 2 (verifytotp or OTP session/token)
      const directAccessToken =
        apiType === 'typea'
          ? loginJson?.data?.access_token || loginJson?.data?.jwtToken || null
          : null;
      const pendingRequestToken =
        loginJson?.data?.refreshToken ||
        loginJson?.data?.request_token ||
        loginJson?.data?.jwtToken ||
        null;

      const sessionId = crypto.randomBytes(32).toString('hex');
      const session: MStockSession = {
        sessionId,
        apiKey,
        clientCode,
        password,
        totpSecret,
        apiType,
        accessToken: directAccessToken,
        pendingRequestToken,
        authenticated: Boolean(directAccessToken),
        createdAt: Date.now()
      };
      sessions.set(sessionId, session);
      attachLivePeTradesToSession(session);

      if (session.authenticated) {
        void getOrFetchScripMaster(session).catch(() => {});
        res.json({
          ok: true,
          authenticated: true,
          readOnlyMode: !LIVE_TRADING_ENABLED,
          liveTradingEnabled: LIVE_TRADING_ENABLED,
          liveTradingBlocked: !LIVE_TRADING_ENABLED,
          sessionToken: sessionId,
          clientCodeMasked: maskClientCode(clientCode),
          apiType
        });
        return;
      }

      // Complete Type B login with the server-configured TOTP secret; no interactive OTP fallback is available.
      const resolvedTotp = totpSecret ? generateTotpCode(totpSecret) : null;
      if (resolvedTotp) {
        const totpUrl =
          apiType === 'typeb'
            ? `${MSTOCK_BASE_URL}/openapi/typeb/session/verifytotp`
            : `${MSTOCK_BASE_URL}/openapi/typea/session/verifytotp`;
        assertMStockAuthenticationUrl(totpUrl, 'POST');

        const totpPayload =
          apiType === 'typeb'
            ? {
                api_key: apiKey,
                refreshToken: pendingRequestToken || undefined,
                totp: resolvedTotp
              }
            : {
                api_key: apiKey,
                user_id: clientCode,
                totp: resolvedTotp,
                refreshToken: pendingRequestToken || undefined
              };

        const verifyStartedAt = Date.now();
        const verifyResp = await fetch(totpUrl, {
          method: 'POST',
          headers: {
            'X-Mirae-Version': '1',
            'X-PrivateKey': apiKey,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(totpPayload)
        });

        const verifyJson: any = await verifyResp.json().catch(() => ({}));
        appLogger.log(
          'MSTOCK_API',
          `POST ${new URL(totpUrl).pathname}`,
          {
            apiType,
            clientCodeMasked: maskClientCode(clientCode),
            httpStatus: verifyResp.status,
            durationMs: Date.now() - verifyStartedAt,
            response: verifyJson
          },
          verifyResp.ok ? 'INFO' : 'WARN'
        );
        const verifyFalse =
          verifyJson?.status === false || verifyJson?.status === 'false' || verifyJson?.status === 'error';
        const verifiedToken =
          verifyJson?.data?.jwtToken || verifyJson?.data?.access_token || null;

        if (verifyResp.ok && !verifyFalse && verifiedToken) {
          session.accessToken = verifiedToken;
          session.authenticated = true;
          attachLivePeTradesToSession(session);
          void getOrFetchScripMaster(session).catch(() => {});
          res.json({
            ok: true,
            authenticated: true,
            readOnlyMode: !LIVE_TRADING_ENABLED,
            liveTradingEnabled: LIVE_TRADING_ENABLED,
            liveTradingBlocked: !LIVE_TRADING_ENABLED,
            sessionToken: sessionId,
            clientCodeMasked: maskClientCode(clientCode),
            apiType
          });
          return;
        }

        sessions.delete(sessionId);
        res.status(401).json({
          ok: false,
          error: formatMStockError(verifyJson, 'Automatic MStock TOTP verification failed. Check MSTOCK_TOTP_SECRET in the server .env.')
        });
        return;
      }

      sessions.delete(sessionId);
      res.status(400).json({
        ok: false,
        error: 'MStock requires an OTP to complete login. Configure MSTOCK_TOTP_SECRET in the server .env for automatic authentication.'
      });
    } catch (err: any) {
      res.status(502).json({
        ok: false,
        error: `Failed to reach api.mstock.trade: ${err?.message || 'Network error'}`
      });
    }
  });

  app.post('/api/mstock/logout', (req: Request, res: Response) => {
    const auth = req.headers.authorization || '';
    const sessionId = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const session = sessions.get(sessionId);
    if (session) {
      const unresolvedTrades = getLivePeTradesForSession(session).filter(
        trade => !['CLOSED', 'ENTRY_REJECTED', 'ENTRY_CANCELLED'].includes(trade.status)
      );
      if (unresolvedTrades.length > 0 && req.body?.confirmPositionHandoff !== true) {
        res.status(409).json({
          ok: false,
          requiresConfirmation: true,
          unresolvedTradeCount: unresolvedTrades.length,
          error: `${unresolvedTrades.length} live PE position/order(s) are unresolved. Disconnecting removes the authenticated session and stops automatic management. Confirm the position is closed or you are taking over monitoring in MStock.`
        });
        return;
      }
      sessions.delete(sessionId);
    }
    res.json({ ok: true });
  });

  // Cache date-verified previous-session closes and observed 09:15 opening candles per marketDate:token
  const niftyScanPrevCloseCache = new Map<string, { date: string; close: number }>();
  const niftyScanOpeningCandleCache = new Map<string, { time: string; timestamp?: number; open: number; high: number; low: number; close: number; volume: number }>();

  app.get('/api/mstock/nifty50-scan/history', async (_req: Request, res: Response) => {
    try {
      res.json({ ok: true, snapshots: await niftyLiveScanSnapshotStore.list() });
    } catch (err: any) {
      appLogger.log('PAPER_TRADING', 'NIFTY_SCAN_HISTORY_LIST_FAILED', { error: err?.message || 'Unknown error' }, 'ERROR');
      res.status(500).json({ ok: false, error: 'Saved NIFTY scan history is unavailable.' });
    }
  });

  app.get('/api/mstock/nifty50-scan/history/:id', async (req: Request, res: Response) => {
    try {
      const snapshot = await niftyLiveScanSnapshotStore.load(String(req.params.id || ''));
      if (!snapshot) {
        res.status(404).json({ ok: false, error: 'That saved NIFTY scan is not available.' });
        return;
      }
      res.json({ ok: true, snapshot });
    } catch (err: any) {
      appLogger.log('PAPER_TRADING', 'NIFTY_SCAN_HISTORY_LOAD_FAILED', { error: err?.message || 'Unknown error' }, 'ERROR');
      res.status(500).json({ ok: false, error: 'Saved NIFTY scan data could not be loaded.' });
    }
  });

  app.get('/api/mstock/market-movers', requireAuthenticatedSession, async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    if (session.apiType !== 'typeb' || !session.accessToken) {
      res.status(503).json({ ok: false, error: 'Market movers require an authenticated MStock Type B session.' });
      return;
    }

    let request: ReturnType<typeof buildMStockMarketMoversRequest>;
    try {
      request = buildMStockMarketMoversRequest(
        String(req.query.exchange || 'NSE'),
        String(req.query.securityIdCode || '8'),
        String(req.query.direction || 'G')
      );
    } catch (error: any) {
      res.status(400).json({ ok: false, error: error?.message || 'Choose a supported exchange, index, and movers direction.' });
      return;
    }

    try {
      const marketMoversHeaders = buildMStockAuthHeaders(session);
      marketMoversHeaders.Authorization = buildMStockMarketMoversAuthorizationHeader(session.apiKey, session.accessToken);
      const providerResponse = await httpsJsonRequest(
        request.method,
        `${MSTOCK_MARKET_MOVERS_BASE_URL}${request.path}`,
        marketMoversHeaders,
        encodeMStockMarketMoversBody(request.body),
        false,
        'form'
      );
      if (!providerResponse.ok) {
        throw new Error(formatMStockError(providerResponse.data, `MStock market movers returned HTTP ${providerResponse.status}.`));
      }

      const results = normalizeMStockMarketMoversResponse(providerResponse.data);
      const receivedAt = new Date().toISOString();
      appLogger.log('MSTOCK_DATA', 'MARKET_MOVERS_FETCHED', {
        exchange: request.body.Exchange,
        securityIdCode: request.body.SecurityIdCode,
        direction: request.body.TypeFlag,
        resultCount: results.length
      });
      res.json({
        ok: true,
        exchange: request.body.Exchange === 1 ? 'NSE' : 'BSE',
        securityIdCode: Number(request.body.SecurityIdCode),
        direction: request.body.TypeFlag,
        receivedAt,
        results,
        dataNotice: 'This page is informational. The F&O Scanner separately uses the NSE All-stocks losers response for live selection, filtered to active F&O instruments; provider coverage may omit eligible F&O stocks. NIFTY selection is unchanged.'
      });
    } catch (error: any) {
      const message = error?.message || 'MStock market movers could not be loaded.';
      appLogger.log('MSTOCK_DATA', 'MARKET_MOVERS_FAILED', {
        exchange: request.body.Exchange,
        securityIdCode: request.body.SecurityIdCode,
        direction: request.body.TypeFlag,
        error: message
      }, 'ERROR');
      res.status(502).json({ ok: false, error: message });
    }
  });

  app.get('/api/mstock/fno-poc/mstock-provided', requireAuthenticatedSession, async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    if (session.apiType !== 'typeb' || !session.accessToken) {
      res.status(503).json({ ok: false, error: 'The F&O POC requires an authenticated MStock Type B session.' });
      return;
    }

    const captureWindow = getFnoPocCaptureWindow(req.query);
    if (captureWindow && 'error' in captureWindow) {
      res.status(captureWindow.status).json({ ok: false, error: captureWindow.error });
      return;
    }

    try {
      const marketDate = getIstDateStr();
      const scrip = await getOrFetchScripMaster(session);
      const nseEquities = scrip.filter(record =>
        record.exchange === 'NSE' && record.instrumentType.toUpperCase() === 'EQ' && Boolean(record.token)
      );
      const universe = getFnoStockSymbolsFromScripMaster(nseEquities, scrip, marketDate);
      const eligibleInstruments = universe.flatMap(symbol => {
        const instrument = findNseEquityScripRecord(scrip, symbol);
        return instrument?.token ? [{ symbol, token: instrument.token }] : [];
      });
      if (eligibleInstruments.length === 0) {
        throw new Error('No active NSE stock PE contracts with equity tokens were found in the current MStock Security Master.');
      }

      const directionResults = await Promise.all((['G', 'L'] as const).map(async direction => {
        const request = buildMStockMarketMoversRequest('NSE', 0, direction);
        const headers = buildMStockAuthHeaders(session);
        headers.Authorization = buildMStockMarketMoversAuthorizationHeader(session.apiKey, session.accessToken!);
        const providerResponse = await httpsJsonRequest(
          request.method,
          `${MSTOCK_MARKET_MOVERS_BASE_URL}${request.path}`,
          headers,
          encodeMStockMarketMoversBody(request.body),
          false,
          'form'
        );
        if (!providerResponse.ok) {
          throw new Error(formatMStockError(providerResponse.data, `MStock NSE ${direction === 'G' ? 'gainers' : 'losers'} returned HTTP ${providerResponse.status}.`));
        }

        const providerMovers = normalizeMStockMarketMoversResponse(providerResponse.data);
        const ranking = rankFnoPocMarketMovers(providerMovers, eligibleInstruments, direction);
        return {
          direction,
          providerResultCount: providerMovers.length,
          matchedFnoCount: ranking.matchedFnoCount,
          invalidEligibleSymbols: ranking.invalidEligibleSymbols,
          ranked: ranking.ranked
        };
      }));
      const gainers = directionResults.find(result => result.direction === 'G')!;
      const losers = directionResults.find(result => result.direction === 'L')!;
      const scanSnapshot = captureWindow
        ? saveFnoPocScanSnapshot(session, 'MStock Provided', marketDate, captureWindow, losers.ranked)
        : null;
      appLogger.log('MSTOCK_DATA', 'FNO_POC_MSTOCK_PROVIDED_COMPLETED', {
        marketDate,
        securityMasterRecords: scrip.length,
        eligibleFnoCount: eligibleInstruments.length,
        gainerProviderResultCount: gainers.providerResultCount,
        gainerFnoMatchCount: gainers.matchedFnoCount,
        loserProviderResultCount: losers.providerResultCount,
        loserFnoMatchCount: losers.matchedFnoCount
      });
      res.json({
        ok: true,
        mode: 'MStock Provided',
        marketDate,
        receivedAt: new Date().toISOString(),
        eligibleFnoCount: eligibleInstruments.length,
        universe: eligibleInstruments.map(instrument => instrument.symbol),
        gainers,
        losers,
        scan: scanSnapshot ? {
          scanId: scanSnapshot.scanId,
          mode: scanSnapshot.mode,
          scanStartTime: scanSnapshot.scanStartTime,
          scanEndTime: scanSnapshot.scanEndTime,
          capturedAt: scanSnapshot.capturedAt,
          topLosers: scanSnapshot.candidates
        } : null,
        dataNotice: 'Provider-ranked NSE All-stocks results are filtered to symbols with active F&O PE contracts in the current Security Master. MStock does not guarantee that its mover lists include every eligible F&O stock; these are the best matches returned, not a complete-universe ranking.'
      });
    } catch (error: any) {
      const message = error?.message || 'MStock-provided F&O movers could not be loaded.';
      appLogger.log('MSTOCK_DATA', 'FNO_POC_MSTOCK_PROVIDED_FAILED', { error: message }, 'ERROR');
      res.status(502).json({ ok: false, error: message });
    }
  });

  app.get('/api/mstock/fno-poc/db-ltp', requireAuthenticatedSession, async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    if (session.apiType !== 'typeb' || !session.accessToken) {
      res.status(503).json({ ok: false, error: 'The F&O POC requires an authenticated MStock Type B session.' });
      return;
    }
    if (!isOracleConfigured()) {
      res.status(503).json({ ok: false, error: 'DB OHLC + MStock LTP mode requires OCI credentials to be configured.' });
      return;
    }

    const captureWindow = getFnoPocCaptureWindow(req.query);
    if (captureWindow && 'error' in captureWindow) {
      res.status(captureWindow.status).json({ ok: false, error: captureWindow.error });
      return;
    }

    const marketDate = getIstDateStr();
    const previousCloseDate = getExpectedFnoPreviousWeekdayDate(marketDate);
    if (!previousCloseDate) {
      res.status(500).json({ ok: false, error: 'The expected previous weekday for the current market date could not be determined.' });
      return;
    }

    try {
      const scrip = await getOrFetchScripMaster(session);
      const nseEquities = scrip.filter(record =>
        record.exchange === 'NSE' && record.instrumentType.toUpperCase() === 'EQ' && Boolean(record.token)
      );
      const universe = getFnoStockSymbolsFromScripMaster(nseEquities, scrip, marketDate);
      const eligibleInstruments = universe.flatMap(symbol => {
        const instrument = findNseEquityScripRecord(scrip, symbol);
        return instrument?.token ? [{ symbol, token: instrument.token }] : [];
      });
      if (eligibleInstruments.length === 0) {
        throw new Error('No active NSE stock PE contracts with equity tokens were found in the current MStock Security Master.');
      }

      const oracleDb = getOracleLakehouseDb();
      const closes = await oracleDb.getNseEquityBhavcopyCloses(
        previousCloseDate,
        eligibleInstruments.map(instrument => instrument.symbol)
      );
      const quoteByToken = new Map<string, number>();
      const quoteErrors = new Map<string, string>();
      const symbolByToken = new Map(eligibleInstruments.map(instrument => [instrument.token, instrument.symbol]));

      for (let index = 0; index < eligibleInstruments.length; index += 25) {
        const batch = eligibleInstruments.slice(index, index + 25);
        let quoteResponse;
        try {
          quoteResponse = await callMStockTypeBApi(
            session,
            buildMStockTypeBQuoteRequest('LTP', 'NSE', batch.map(instrument => instrument.token))
          );
        } catch (error: any) {
          const message = `MStock LTP quote request failed: ${error?.message || 'Network error'}`;
          for (const instrument of batch) quoteErrors.set(instrument.symbol, message);
          continue;
        }

        if (!quoteResponse.ok || !isMStockSuccess(quoteResponse.data)) {
          const message = formatMStockError(
            quoteResponse.data,
            `MStock returned HTTP ${quoteResponse.status} for the current LTP quote batch.`
          );
          for (const instrument of batch) quoteErrors.set(instrument.symbol, message);
          continue;
        }

        for (const quote of getMStockFetchedQuotes(quoteResponse)) {
          const token = getMStockQuoteToken(quote);
          const ltp = getMStockQuotePrice(quote);
          if (symbolByToken.has(token) && ltp !== null) quoteByToken.set(token, ltp);
        }
        for (const instrument of batch) {
          if (!quoteByToken.has(instrument.token)) {
            quoteErrors.set(instrument.symbol, 'MStock did not return a valid current LTP for this NSE equity token.');
          }
        }
      }

      const ranking = rankFnoPocDbMovers(
        eligibleInstruments,
        closes,
        eligibleInstruments.flatMap(instrument => {
          const ltp = quoteByToken.get(instrument.token);
          return ltp === undefined ? [] : [{ token: instrument.token, ltp }];
        }),
        previousCloseDate,
        quoteErrors
      );
      const scanSnapshot = captureWindow
        ? saveFnoPocScanSnapshot(session, 'DB OHLC + MStock LTP', marketDate, captureWindow, ranking.losers)
        : null;
      const receivedAt = new Date().toISOString();
      const dataNotice = `Local percentage change is calculated as (current MStock LTP − exact ${previousCloseDate} NSE_EQ/EQ Bhavcopy close) ÷ that close × 100. ${ranking.availableCount} of ${eligibleInstruments.length} active F&O stocks had both inputs; missing closes and quotes are listed and excluded. The expected prior date skips weekends but does not use an NSE holiday calendar. MStock quote values were received at ${receivedAt} and are not independently exchange-certified.`;
      appLogger.log('MSTOCK_DATA', 'FNO_POC_DB_LTP_COMPLETED', {
        marketDate,
        previousCloseDate,
        eligibleFnoCount: eligibleInstruments.length,
        bhavcopyCloseCount: closes.length,
        validLtpCount: quoteByToken.size,
        availableCount: ranking.availableCount,
        missingCloseCount: ranking.missingCloseCount,
        missingQuoteCount: ranking.missingQuoteCount
      }, ranking.availableCount > 0 ? 'INFO' : 'WARN');

      res.json({
        ok: true,
        mode: 'DB OHLC + MStock LTP',
        marketDate,
        previousCloseDate,
        receivedAt,
        eligibleFnoCount: eligibleInstruments.length,
        availableCount: ranking.availableCount,
        missingCloseCount: ranking.missingCloseCount,
        missingQuoteCount: ranking.missingQuoteCount,
        universe: eligibleInstruments.map(instrument => instrument.symbol),
        gainers: { direction: 'G', ranked: ranking.gainers },
        losers: { direction: 'L', ranked: ranking.losers },
        scan: scanSnapshot ? {
          scanId: scanSnapshot.scanId,
          mode: scanSnapshot.mode,
          scanStartTime: scanSnapshot.scanStartTime,
          scanEndTime: scanSnapshot.scanEndTime,
          capturedAt: scanSnapshot.capturedAt,
          topLosers: scanSnapshot.candidates
        } : null,
        unavailable: ranking.unavailable,
        dataNotice
      });
    } catch (error: any) {
      const message = error?.message || 'DB OHLC + MStock LTP F&O movers could not be loaded.';
      appLogger.log('MSTOCK_DATA', 'FNO_POC_DB_LTP_FAILED', {
        marketDate,
        previousCloseDate,
        error: message
      }, 'ERROR');
      res.status(502).json({ ok: false, error: message });
    }
  });

  app.get('/api/mstock/fno-poc/watch', requireAuthenticatedSession, async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    if (session.apiType !== 'typeb' || !session.accessToken) {
      res.status(503).json({ ok: false, error: 'The POC F&O scanner requires an authenticated MStock Type B session.' });
      return;
    }

    const scanId = String(req.query.scanId || '').trim();
    const snapshot = fnoPocScanSnapshots.get(scanId);
    const marketDate = getIstDateStr();
    if (!snapshot || snapshot.expiresAt <= Date.now() || snapshot.marketDate !== marketDate ||
        snapshot.clientCodeHash !== getClientCodeHash(session.clientCode)) {
      res.status(409).json({ ok: false, error: 'The server no longer has a current POC scan snapshot for this account. Start a new scan at its configured time.' });
      return;
    }

    const requestedOptionTokens = String(req.query.optionTokens || '')
      .split(',')
      .map(token => token.trim())
      .filter(Boolean);
    if (requestedOptionTokens.length > POC_FNO_MAX_CANDIDATES * 2 || requestedOptionTokens.some(token => !/^\d{1,12}$/.test(token))) {
      res.status(400).json({ ok: false, error: 'The POC watcher accepts at most ten valid option tokens.' });
      return;
    }

    try {
      const scrip = await getOrFetchScripMaster(session);
      const candidates = snapshot.candidates.map(candidate => {
        const instrument = findNseEquityScripRecord(scrip, candidate.symbol);
        return instrument?.token === candidate.instrumentToken ? { ...candidate, instrument } : { ...candidate, instrument: null };
      });
      const validCandidates = candidates.filter(candidate => candidate.instrument?.token);
      if (validCandidates.length === 0) {
        res.json({
          ok: true,
          scanId,
          mode: snapshot.mode,
          marketDate,
          scanStartTime: snapshot.scanStartTime,
          scanEndTime: snapshot.scanEndTime,
          receivedAt: new Date().toISOString(),
          spotQuoteReceivedAtMs: null,
          optionPriceTimestamps: {},
          candidates: candidates.map(candidate => ({
            rank: candidate.rank,
            symbol: candidate.symbol,
            changePct: candidate.changePct,
            instrumentToken: candidate.instrumentToken,
            openingPrice: null,
            spotLtp: null,
            stockCandleAsOfMs: null,
            signal: false,
            canEnter: false,
            peContract: null,
            peLtp: null,
            peLtpTimestamp: null,
            error: 'The ranked NSE token no longer matches the current MStock Security Master; entry is blocked.'
          })),
          optionPrices: {},
          dataNotice: 'No scan candidates currently match the authenticated Security Master.'
        });
        return;
      }

      const openingErrors = new Map<string, string>();
      const currentCandleBySymbol = new Map<string, VerifiedIntradayCandle>();
      for (const candidate of validCandidates) {
        const fullSession = await fetchMStockTypeBFullSessionIntradayCandles(
          session,
          'NSE',
          candidate.instrument!.token,
          marketDate
        );
        if (fullSession.error) {
          openingErrors.set(candidate.symbol, fullSession.error);
          continue;
        }
        const openingCandle = fullSession.candles.find(candle => candle.time === '09:15:00');
        if (openingCandle && Number.isFinite(openingCandle.open) && openingCandle.open > 0 &&
            snapshot.openingPrices[candidate.symbol] !== undefined &&
            Math.abs(snapshot.openingPrices[candidate.symbol] - openingCandle.open) > 0.01) {
          openingErrors.set(candidate.symbol, 'The 09:15 candle open differs from the saved scan reference; entry is blocked.');
          continue;
        }
        if (openingCandle && Number.isFinite(openingCandle.open) && openingCandle.open > 0) {
          snapshot.openingPrices[candidate.symbol] = openingCandle.open;
        } else if (!(snapshot.openingPrices[candidate.symbol] > 0)) {
          openingErrors.set(candidate.symbol, 'The exact 09:15 NSE one-minute candle is not available yet.');
          continue;
        }
        if (fullSession.lastCandle) currentCandleBySymbol.set(candidate.symbol, fullSession.lastCandle);
      }

      const spotTokens = validCandidates.map(candidate => candidate.instrument!.token);
      const spotResponse = await callMStockTypeBApi(
        session,
        buildMStockTypeBQuoteRequest('LTP', 'NSE', spotTokens)
      );
      if (!spotResponse.ok || !isMStockSuccess(spotResponse.data)) {
        throw new Error(formatMStockError(spotResponse.data, `MStock current NSE LTP request failed (HTTP ${spotResponse.status}).`));
      }
      const spotReceivedAtMs = Date.now();
      const spotPriceByToken = new Map<string, number>();
      for (const quote of getMStockFetchedQuotes(spotResponse)) {
        const token = getMStockQuoteToken(quote);
        const ltp = getMStockQuotePrice(quote);
        if (spotTokens.includes(token) && ltp !== null) spotPriceByToken.set(token, ltp);
      }

      const allowedOptionTokens = new Set(Object.values(snapshot.peTokensBySymbol).flat());
      if (requestedOptionTokens.some(token => !allowedOptionTokens.has(token))) {
        res.status(403).json({ ok: false, error: 'An option token was not previously resolved for this POC scan.' });
        return;
      }

      const windowOpen = isWithinEntryTimeWindow(
        getIstClock().time,
        snapshot.scanStartTime,
        snapshot.scanEndTime
      );
      const candidateStates = validCandidates.map(candidate => {
        const spotLtp = spotPriceByToken.get(candidate.instrument!.token) ?? null;
        const openingPrice = snapshot.openingPrices[candidate.symbol] ?? null;
        const currentCandle = currentCandleBySymbol.get(candidate.symbol) ?? null;
        const signal = Boolean(
          openingPrice !== null && spotLtp !== null && currentCandle &&
          isPocFnoOpeningBreak({
            openingPrice,
            ltp: spotLtp,
            marketDate,
            quoteMarketDate: getIstClock(new Date(spotReceivedAtMs)).date,
            quoteAtMs: spotReceivedAtMs,
            now: Date.now()
          })
        );
        let peContract: any = null;
        if (signal && spotLtp !== null) {
          const selected = selectNearestAtmPeContract(scrip, candidate.symbol, spotLtp, marketDate, 'NFO');
          const contract = selected?.contract;
          const lotSize = contract ? resolveNfoLotSizeFromScripMaster(scrip, candidate.symbol, contract) ?? contract.lotSize : 0;
          if (contract?.token && Number.isInteger(lotSize) && lotSize > 0) {
            const allowed = snapshot.peTokensBySymbol[candidate.symbol] || [];
            if (!allowed.includes(contract.token)) snapshot.peTokensBySymbol[candidate.symbol] = [...allowed, contract.token];
            peContract = {
              symbol: contract.symbol,
              token: contract.token,
              strike: normalizeOptionStrike(contract.strike, spotLtp),
              expiry: contract.expiry,
              lotSize
            };
          }
        }
        return {
          rank: candidate.rank,
          symbol: candidate.symbol,
          changePct: candidate.changePct,
          instrumentToken: candidate.instrument!.token,
          openingPrice,
          spotLtp,
          stockCandleAsOfMs: currentCandle?.timestamp ?? null,
          signal,
          canEnter: signal && windowOpen && Boolean(peContract),
          peContract,
          error: openingErrors.get(candidate.symbol) ||
            (!openingPrice ? 'The exact 09:15 NSE opening candle is unavailable.' :
              !currentCandle ? 'A current-session NSE one-minute candle no older than 120 seconds is required.' :
                !spotLtp ? 'A valid current MStock LTP was not returned.' :
                  signal && !peContract ? 'No current date-matched ATM PE contract with a valid lot size was found.' : null)
        };
      });
      const invalidCandidateStates = candidates.filter(candidate => !candidate.instrument?.token).map(candidate => ({
        rank: candidate.rank,
        symbol: candidate.symbol,
        changePct: candidate.changePct,
        instrumentToken: candidate.instrumentToken,
        openingPrice: null,
        spotLtp: null,
        stockCandleAsOfMs: null,
        signal: false,
        canEnter: false,
        peContract: null,
        error: 'The ranked NSE token no longer matches the current MStock Security Master; entry is blocked.'
      }));
      const watchCandidates = [...candidateStates, ...invalidCandidateStates].sort((left, right) => left.rank - right.rank);

      const optionTokens = Array.from(new Set([
        ...candidateStates.flatMap(candidate => candidate.peContract?.token ? [candidate.peContract.token] : []),
        ...requestedOptionTokens
      ]));
      const optionMarkByToken = new Map<string, { price: number; timestamp: number }>();
      for (const token of optionTokens) {
        const mark = await fetchMStockOptionCandleMark(session, token).catch(() => null);
        if (mark && optionTokens.includes(token)) {
          optionMarkByToken.set(token, mark);
        }
      }

      const receivedAt = new Date().toISOString();
      const optionPrices = Object.fromEntries(Array.from(optionMarkByToken, ([token, mark]) => [token, mark.price]));
      const optionPriceTimestamps = Object.fromEntries(Array.from(optionMarkByToken, ([token, mark]) => [token, mark.timestamp]));
      res.json({
        ok: true,
        scanId,
        mode: snapshot.mode,
        marketDate,
        scanStartTime: snapshot.scanStartTime,
        scanEndTime: snapshot.scanEndTime,
        receivedAt,
        spotQuoteReceivedAtMs: spotReceivedAtMs,
        optionPriceTimestamps,
        candidates: watchCandidates.map(candidate => {
          const optionMark = candidate.peContract ? optionMarkByToken.get(candidate.peContract.token) : undefined;
          const peLtp = optionMark?.price ?? null;
          const peLtpTimestamp = optionMark?.timestamp ?? null;
          const peQuoteMarketDate = optionMark ? getIstDateString(optionMark.timestamp) : '';
          const peQuoteFresh = isPocFnoEntryReady(
            { ...candidate, peLtp, peLtpTimestamp },
            peQuoteMarketDate,
            marketDate,
            Date.now(),
            POC_FNO_MAX_QUOTE_AGE_MS
          );
          return {
            ...candidate,
            canEnter: candidate.canEnter && peQuoteFresh,
            peLtp,
            peLtpTimestamp,
            error: candidate.error || (candidate.canEnter && !peQuoteFresh
              ? optionMark
                ? 'The ATM PE candle is not current or is older than 120 seconds; entry is blocked.'
                : 'A fresh current-session ATM PE one-minute candle was not returned; entry is blocked until a valid premium is available.'
              : null)
          };
        }),
        optionPrices,
        dataNotice: 'Stock signals require a current-session NSE one-minute candle no older than 120 seconds plus a current MStock LTP. PE marks come from current-session one-minute candles no older than 120 seconds. Provider timestamps are not independently exchange-certified; the 09:15 reference is the date-matched NSE one-minute candle open.'
      });
    } catch (error: any) {
      const message = error?.message || 'The POC F&O watch request failed.';
      appLogger.log('MSTOCK_DATA', 'FNO_POC_WATCH_FAILED', { scanId, error: message }, 'ERROR');
      res.status(502).json({ ok: false, error: message });
    }
  });

  app.post('/api/mstock/fno-poc/stop-entries', requireAuthenticatedSession, (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    if (session.apiType !== 'typeb' || !session.accessToken) {
      res.status(503).json({ ok: false, error: 'Stopping POC F&O entries requires an authenticated MStock Type B session.' });
      return;
    }
    const scanId = String(req.body?.scanId || '').trim();
    const snapshot = fnoPocScanSnapshots.get(scanId);
    if (!snapshot || snapshot.expiresAt <= Date.now() || snapshot.marketDate !== getIstDateStr() ||
        snapshot.clientCodeHash !== getClientCodeHash(session.clientCode)) {
      res.status(409).json({ ok: false, error: 'The current account has no active POC F&O scan snapshot to stop.' });
      return;
    }
    snapshot.entriesStopped = true;
    appLogger.log('MSTOCK_DATA', 'FNO_POC_ENTRIES_STOPPED', {
      scanId,
      marketDate: snapshot.marketDate,
      candidateCount: snapshot.candidates.length
    });
    res.json({ ok: true, scanId, entriesStopped: true });
  });

  // Live Nifty 50 opening-gap ranking uses only current-date, timestamped MStock candles.
  app.get('/api/mstock/nifty50-scan', requireAuthenticatedSession, async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    if (session.apiType !== 'typeb' || !session.accessToken) {
      res.status(503).json({ ok: false, error: 'Nifty 50 ranking requires MStock Type B timestamped intraday and historical candles.' });
      return;
    }

    const cacheKey = crypto.createHash('sha256').update(session.accessToken).digest('hex');
    const now = Date.now();
    const cached = liveRankCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      res.json(cached.response);
      return;
    }

    let scanPromise = liveRankInFlight.get(cacheKey);
    if (!scanPromise) {
      scanPromise = (async () => {
        const marketDate = getIstDateString();
        const scrip = await getOrFetchScripMaster(session);
        const symbolTokens = NIFTY_50_SYMBOLS.map(symbol => {
          const instrument = findNseEquityScripRecord(scrip, symbol);
          return { symbol, token: instrument?.token || null };
        });
        const mapped = symbolTokens.filter((item): item is { symbol: string; token: string } => Boolean(item.token));
        const diagnosticBySymbol = new Map<string, LiveTradeScanDiagnostic>(NIFTY_50_SYMBOLS.map(symbol => [symbol, {
          symbol,
          status: 'unavailable',
          reason: 'NSE equity instrument token was not found in the current MStock ScripMaster.',
          rank: null,
          instrumentToken: null,
          marketDate,
          previousCloseDate: null,
          previousClose: null,
          sessionOpen: null,
          sessionOpenSource: null,
          openingCandleSource: null,
          gapPct: null,
          intradayChangePct: null,
          openingCandle: null,
          lastCandle: null,
          candles: []
        }]));
        for (const item of mapped) {
          const diagnostic = diagnosticBySymbol.get(item.symbol);
          if (diagnostic) {
            diagnostic.instrumentToken = item.token;
            diagnostic.reason = 'Waiting for date-verified MStock candles.';
          }
        }
        const ranked: Array<{
          rank: number;
          symbol: string;
          instrumentToken: string;
          marketDate: string;
          lastCandleTime: string;
          lastCandleTimestamp: number;
          prevCloseDate: string;
          open: number;
          high: number;
          low: number;
          prevClose: number;
          ltp: number;
          gapPct: number;
          intradayChangePct: number;
          dataSource: 'MSTOCK_INTRADAY';
        }> = [];
        const omitted: string[] = [];
        const previousDate = new Date(Date.parse(`${marketDate}T00:00:00Z`));
        previousDate.setUTCDate(previousDate.getUTCDate() - 10);
        const fromDate = previousDate.toISOString().slice(0, 10);

        // Fetch session OHLC quotes in 2 fast batches (25 tokens each) so we still have today's 09:15 Open
        // after 09:37 IST when MStock /intraday only returns the most recent ~22 one-minute bars.
        const ohlcQuoteByToken = new Map<string, { open: number; high: number; low: number; close: number; ltp: number }>();
        const allTokens = mapped.map(item => item.token);
        for (let idx = 0; idx < allTokens.length; idx += 25) {
          const tokenChunk = allTokens.slice(idx, idx + 25);
          const qResp = await callMStockTypeBApi(
            session,
            buildMStockTypeBQuoteRequest('OHLC', 'NSE', tokenChunk)
          ).catch(() => null);
          const fetched = qResp?.ok && isMStockSuccess(qResp?.data) ? qResp?.data?.data?.fetched : null;
          if (Array.isArray(fetched)) {
            for (const q of fetched) {
              const tok = String(q?.symbolToken ?? q?.symboltoken ?? q?.token ?? '').trim();
              const open = Number(q?.open ?? q?.ohlc?.open ?? 0);
              const high = Number(q?.high ?? q?.ohlc?.high ?? 0);
              const low = Number(q?.low ?? q?.ohlc?.low ?? 0);
              const close = Number(q?.close ?? q?.ohlc?.close ?? 0);
              const ltp = Number(q?.ltp ?? q?.last_price ?? 0);
              if (tok && open > 0) {
                ohlcQuoteByToken.set(tok, { open, high, low, close, ltp });
              }
            }
          }
        }

        let usedQuoteOpenFallback = 0;

        for (let index = 0; index < mapped.length; index += 5) {
          const batch = mapped.slice(index, index + 5);
          const results = await Promise.all(batch.map(async ({ symbol, token }) => {
            const prevCacheKey = `${marketDate}:${token}`;
            const cachedPrevClose = niftyScanPrevCloseCache.get(prevCacheKey) || null;
            const [intradayResponse, dailyResponse] = await Promise.all([
              callMStockTypeBApi(
                session,
                buildMStockTypeBIntradayRequest('NSE', token, 'ONE_MINUTE')
              ).catch(() => null),
              cachedPrevClose
                ? Promise.resolve(null)
                : callMStockTypeBApi(
                    session,
                    buildMStockTypeBHistoricalRequest('NSE', token, 'ONE_DAY', fromDate, marketDate)
                  ).catch(() => null)
            ]);
            const intradayFailure = getMStockProviderFailure(intradayResponse, 'MStock intraday candle');
            const intradayRows = intradayResponse ? getMStockScanCandleRows(intradayResponse) : null;
            const dailyFailure = cachedPrevClose
              ? null
              : getMStockProviderFailure(dailyResponse, 'MStock previous-close history');
            const dailyRows = cachedPrevClose
              ? null
              : (dailyResponse ? getMStockScanCandleRows(dailyResponse) : null);
            const requestFailures = [
              intradayFailure,
              !intradayFailure && !intradayRows?.length
                ? `MStock intraday candle request returned no candle rows (HTTP ${intradayResponse?.status ?? 'unknown'}).`
                : null,
              dailyFailure,
              !cachedPrevClose && !dailyFailure && !dailyRows?.length
                ? `MStock previous-close history returned no candle rows (HTTP ${dailyResponse?.status ?? 'unknown'}).`
                : null
            ].filter((failure): failure is string => Boolean(failure));
            if (requestFailures.length > 0) return { symbol, error: requestFailures.join(' ') };
            if (!intradayRows || (!cachedPrevClose && !dailyRows)) return { symbol, error: 'MStock candle rows unavailable.' };

            const validated = validateMStockIntradayCandles(intradayRows, marketDate, Date.now());
            if (validated.error || !validated.lastCandle) {
              return { symbol, error: validated.error || 'Current-session MStock candles unavailable.' };
            }
            const observedOpeningCandle = validated.candles.find(candle => candle.time === '09:15:00');
            if (observedOpeningCandle) {
              niftyScanOpeningCandleCache.set(prevCacheKey, {
                time: `${marketDate} ${observedOpeningCandle.time}`,
                timestamp: observedOpeningCandle.timestamp,
                open: observedOpeningCandle.open,
                high: observedOpeningCandle.high,
                low: observedOpeningCandle.low,
                close: observedOpeningCandle.close,
                volume: observedOpeningCandle.volume
              });
            }
            const cachedOpening = niftyScanOpeningCandleCache.get(prevCacheKey) || null;
            const ohlcQuote = ohlcQuoteByToken.get(token) || null;
            const open = observedOpeningCandle?.open || cachedOpening?.open || ohlcQuote?.open || 0;
            const diagnostic = diagnosticBySymbol.get(symbol);
            const openingEvidence = observedOpeningCandle || cachedOpening;
            if (diagnostic) {
              diagnostic.candles = validated.candles.map(candle => ({
                time: `${marketDate} ${candle.time}`,
                timestamp: candle.timestamp,
                open: candle.open,
                high: candle.high,
                low: candle.low,
                close: candle.close,
                volume: candle.volume
              }));
              diagnostic.lastCandle = {
                time: `${marketDate} ${validated.lastCandle.time}`,
                timestamp: validated.lastCandle.timestamp,
                open: validated.lastCandle.open,
                high: validated.lastCandle.high,
                low: validated.lastCandle.low,
                close: validated.lastCandle.close,
                volume: validated.lastCandle.volume
              };
              diagnostic.openingCandle = openingEvidence ? {
                time: `${marketDate} ${String(openingEvidence.time).slice(-8)}`,
                timestamp: openingEvidence.timestamp ?? null,
                open: openingEvidence.open,
                high: openingEvidence.high,
                low: openingEvidence.low,
                close: openingEvidence.close,
                volume: openingEvidence.volume
              } : null;
              diagnostic.sessionOpen = open > 0 ? open : null;
              diagnostic.sessionOpenSource = observedOpeningCandle
                ? 'INTRADAY_09:15_CANDLE'
                : cachedOpening
                ? 'CACHED_09:15_CANDLE'
                : ohlcQuote?.open
                ? 'MSTOCK_OHLC_QUOTE'
                : null;
              diagnostic.openingCandleSource = observedOpeningCandle
                ? 'INTRADAY_09:15_CANDLE'
                : cachedOpening
                ? 'CACHED_09:15_CANDLE'
                : null;
            }
            if (!Number.isFinite(open) || open <= 0) {
              return { symbol, error: 'Expected 09:15 IST opening price is unavailable in intraday candles and OHLC quote.' };
            }
            if (!observedOpeningCandle && !cachedOpening && ohlcQuote?.open) {
              usedQuoteOpenFallback += 1;
            }

            let previousCloseCandle = cachedPrevClose;
            if (!previousCloseCandle && dailyRows) {
              const previousCloses = dailyRows.flatMap((row: any) => {
                if (!Array.isArray(row)) return [];
                const candleDate = getMStockCandleIstDate(row[0]);
                const close = Number(row[4]);
                return candleDate && candleDate < marketDate && Number.isFinite(close) && close > 0
                  ? [{ date: candleDate, close }]
                  : [];
              }).sort((a: any, b: any) => a.date.localeCompare(b.date));
              previousCloseCandle = previousCloses[previousCloses.length - 1] || null;
              if (previousCloseCandle) {
                niftyScanPrevCloseCache.set(prevCacheKey, previousCloseCandle);
              }
            }
            const previousClose = previousCloseCandle?.close;
            if (diagnostic && previousCloseCandle) {
              diagnostic.previousCloseDate = previousCloseCandle.date;
              diagnostic.previousClose = previousCloseCandle.close;
            }
            if (!previousCloseCandle || !previousClose) return { symbol, error: 'Date-stamped previous-session close unavailable.' };

            const ltp = validated.lastCandle.close;
            const high = Math.max(ohlcQuote?.high || 0, ...validated.candles.map(candle => candle.high));
            const lowCandidates = [ohlcQuote?.low || 0, ...validated.candles.map(candle => candle.low)].filter(v => v > 0);
            const low = Math.min(...lowCandidates);
            return {
              symbol,
              data: {
                rank: 0,
                symbol,
                instrumentToken: token,
                marketDate,
                lastCandleTime: validated.lastCandle.time,
                lastCandleTimestamp: validated.lastCandle.timestamp,
                prevCloseDate: previousCloseCandle.date,
                open,
                high,
                low,
                prevClose: previousClose,
                ltp,
                gapPct: Math.round(((open - previousClose) / previousClose) * 10000) / 100,
                intradayChangePct: Math.round(((ltp - open) / open) * 10000) / 100,
                dataSource: 'MSTOCK_INTRADAY' as const
              }
            };
          }));

          for (const result of results) {
            if ('data' in result && result.data) {
              ranked.push(result.data);
              const diagnostic = diagnosticBySymbol.get(result.symbol);
              if (diagnostic) {
                diagnostic.status = 'ranked';
                diagnostic.reason = null;
                diagnostic.instrumentToken = result.data.instrumentToken;
                diagnostic.previousCloseDate = result.data.prevCloseDate;
                diagnostic.previousClose = result.data.prevClose;
                diagnostic.sessionOpen = result.data.open;
                diagnostic.gapPct = result.data.gapPct;
                diagnostic.intradayChangePct = result.data.intradayChangePct;
              }
            } else {
              const error = 'error' in result ? result.error : 'MStock data unavailable.';
              omitted.push(`${result.symbol}: ${error}`);
              const diagnostic = diagnosticBySymbol.get(result.symbol);
              if (diagnostic) diagnostic.reason = error;
            }
          }
        }

        if (ranked.length === 0) {
          const failureSummary = summarizeMStockScanFailures(omitted);
          appLogger.log('PAPER_TRADING', 'Nifty 50 scan returned no rankable symbols', {
            marketDate,
            omittedSymbols: omitted.length,
            topReasons: failureSummary
          }, 'WARN');
        }
        ranked.sort((a, b) => b.gapPct - a.gapPct);
        ranked.forEach((item, index) => {
          item.rank = index + 1;
          const diagnostic = diagnosticBySymbol.get(item.symbol);
          if (diagnostic) diagnostic.rank = item.rank;
        });
        const dataReceivedAt = new Date().toISOString();
        const diagnostics = NIFTY_50_SYMBOLS.flatMap(symbol => {
          const diagnostic = diagnosticBySymbol.get(symbol);
          return diagnostic ? [diagnostic] : [];
        });
        const response = {
          ok: true,
          marketDate,
          dataReceivedAt,
          isLiveMStockData: true,
          dataNotice: ranked.length === 0
            ? `No NIFTY 50 symbols could be ranked from complete, fresh, date-verified MStock data. ${summarizeMStockScanFailures(omitted).join('; ')} Provider timestamps cannot be independently certified by this app.`
            : `Intraday values use MStock candles dated ${marketDate}; each previous close comes from the preceding date-stamped daily candle (shown per row).${usedQuoteOpenFallback > 0 ? ` ${usedQuoteOpenFallback} symbol(s) used live MStock OHLC session Open because the rolling ~22-bar /intraday window no longer contains 09:15.` : ''} ${omitted.length} of ${NIFTY_50_SYMBOLS.length} symbols were omitted. Provider timestamps cannot be independently certified by this app.`,
          readOnlyMode: READ_ONLY_PAPER_TRADING,
          totalScanned: ranked.length,
          ranked,
          diagnostics
        };
        let scanSnapshot = null;
        let scanArchiveError: string | null = null;
        try {
          scanSnapshot = await niftyLiveScanSnapshotStore.save(response as NiftyLiveScanResult);
        } catch (err: any) {
          scanArchiveError = err?.message || 'The NIFTY live scan could not be archived.';
          appLogger.log('PAPER_TRADING', 'NIFTY_SCAN_ARCHIVE_FAILED', { marketDate, error: scanArchiveError }, 'ERROR');
        }
        const responseWithArchive = { ...response, scanSnapshot, scanArchiveError };
        const validUntil = Math.min(
          Date.now() + 60_000,
          ...ranked.map(item => item.lastCandleTimestamp + LIVE_CANDLE_MAX_AGE_MS)
        );
        return { response: responseWithArchive, validUntil };
      })();
      liveRankInFlight.set(cacheKey, scanPromise);
    }

    try {
      const { response, validUntil } = await scanPromise;
      if (validUntil > Date.now()) liveRankCache.set(cacheKey, { response, expiresAt: validUntil });
      res.json(response);
    } catch (err: any) {
      res.status(502).json({ ok: false, error: `Date-verified Nifty 50 scan unavailable: ${err?.message || 'MStock candles failed validation.'}` });
    } finally {
      if (liveRankInFlight.get(cacheKey) === scanPromise) liveRankInFlight.delete(cacheKey);
    }
  });

  app.get('/api/mstock/fno-opening-gap-scan', requireAuthenticatedSession, async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    if (session.apiType !== 'typeb' || !session.accessToken) {
      res.status(503).json({ ok: false, error: 'The F&O scan-start ranking requires an authenticated MStock Type B session.' });
      return;
    }

    const clock = getIstClock();
    const scanStartTime = String(req.query.scanStartTime || '').trim();
    const scanEndTime = String(req.query.scanEndTime || '').trim();
    const windowMode = String(req.query.windowMode || '').trim();
    if (!isValidFnoScanWindowMode(windowMode, scanStartTime, scanEndTime)) {
      res.status(400).json({ ok: false, error: 'Choose one of the supported 09:15 presets or a valid custom scan window.' });
      return;
    }
    if (clock.time !== scanStartTime) {
      res.status(409).json({ ok: false, error: `The F&O universe snapshot must be captured at ${scanStartTime} IST; no later price snapshot will be substituted.` });
      return;
    }
    const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', weekday: 'short' }).format(new Date());
    if (weekday === 'Sat' || weekday === 'Sun') {
      res.status(409).json({ ok: false, error: 'The F&O scan is unavailable on weekends; wait for an NSE trading session.' });
      return;
    }

    const sessionHash = crypto.createHash('sha256').update(session.accessToken).digest('hex');
    const cacheKey = `${sessionHash}:${scanStartTime}:${scanEndTime}:${windowMode}`;
    const requestStartedAt = Date.now();
    const cached = fnoOpeningGapCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() && cached.response.marketDate === clock.date) {
      appLogger.log('MSTOCK_DATA', 'FNO_SCAN_CACHE_HIT', {
        marketDate: clock.date,
        scanStartTime,
        scanEndTime,
        windowMode
      });
      res.json(cached.response);
      return;
    }

    let scanPromise = fnoOpeningGapInFlight.get(cacheKey);
    let scanId: string | null = null;
    if (!scanPromise) {
      scanId = crypto.randomUUID();
      const currentScanId = scanId;
      const progressStartedAt = Date.now();
      let currentStage = 'SCRIPMASTER';
      let currentStageStartedAt = progressStartedAt;
      let currentStageDetails: Record<string, unknown> = {};
      let activeBatch: Record<string, unknown> | null = null;
      const beginStage = (stage: string, details: Record<string, unknown> = {}) => {
        currentStage = stage;
        currentStageStartedAt = Date.now();
        currentStageDetails = details;
        activeBatch = null;
        appLogger.log('MSTOCK_DATA', 'FNO_SCAN_STAGE_STARTED', {
          scanId: currentScanId,
          stage,
          ...details
        });
      };
      appLogger.log('MSTOCK_DATA', 'FNO_SCAN_STARTED', {
        scanId: currentScanId,
        marketDate: clock.date,
        scanStartTime,
        scanEndTime,
        windowMode,
        apiType: session.apiType
      });
      const updateProgress = (
        phase: FnoScanProgressPhase,
        completed = 0,
        total = 0,
        currentSymbols: string[] = [],
        error?: string
      ) => {
        const updatedAt = Date.now();
        for (const [key, value] of fnoOpeningGapProgress) {
          if (value.expiresAt <= updatedAt) fnoOpeningGapProgress.delete(key);
        }
        fnoOpeningGapProgress.set(cacheKey, {
          progress: {
            phase,
            completed,
            total,
            currentSymbols,
            startedAt: progressStartedAt,
            updatedAt,
            ...(error ? { error } : {})
          },
          expiresAt: updatedAt + 5 * 60 * 1000
        });
      };
      updateProgress('PREPARING');
      scanPromise = (async () => {
        try {
          const marketDate = getIstDateString();
          beginStage('SCRIPMASTER', {
            marketDate,
            endpoint: `${MSTOCK_BASE_URL}/openapi/typeb/instruments/OpenAPIScripMaster`,
            cacheMayBeUsed: true
          });
          const scrip = await getOrFetchScripMaster(session);
          appLogger.log('MSTOCK_DATA', 'FNO_SCAN_SCRIPMASTER_READY', {
            scanId: currentScanId,
            records: scrip.length,
            durationMs: Date.now() - currentStageStartedAt
          });
          beginStage('UNIVERSE', { scripMasterRecords: scrip.length });
          const nseEquities = scrip.filter(record =>
            record.exchange === 'NSE' && record.instrumentType.toUpperCase() === 'EQ' && Boolean(record.token)
          );
          const universeSymbols = getFnoStockSymbolsFromScripMaster(nseEquities, scrip, marketDate);
          appLogger.log('MSTOCK_DATA', 'FNO_SCAN_UNIVERSE_READY', {
            scanId: currentScanId,
            nseEquityRecords: nseEquities.length,
            eligibleFnoSymbols: universeSymbols.length
          });
          if (universeSymbols.length === 0) {
            throw new Error('No active NSE stock PE contracts were found in the current MStock ScripMaster.');
          }

          const mapped = universeSymbols.flatMap(symbol => {
            const instrument = findNseEquityScripRecord(scrip, symbol);
            return instrument?.token ? [{ symbol, token: instrument.token }] : [];
          });
          const mappedSymbols = new Set(mapped.map(item => item.symbol));
          const omitted = universeSymbols
            .filter(symbol => !mappedSymbols.has(symbol))
            .map(symbol => `${symbol}: NSE equity instrument token was not found in the current MStock ScripMaster.`);
          const moversRequest = buildMStockMarketMoversRequest('NSE', 0, 'L');
          beginStage('MARKET_MOVERS', {
            endpoint: `${MSTOCK_MARKET_MOVERS_BASE_URL}${moversRequest.path}`,
            exchange: 'NSE',
            securityIdCode: 0,
            direction: 'L'
          });
          updateProgress('FETCHING_MARKET_MOVERS');
          const moversRequestStartedAt = Date.now();
          const apiKey = session.apiKey;
          const accessToken = session.accessToken;
          if (!apiKey || !accessToken) throw new Error('MStock session credentials are unavailable for the NSE losers request.');
          const moversHeaders = buildMStockAuthHeaders(session);
          moversHeaders.Authorization = buildMStockMarketMoversAuthorizationHeader(apiKey, accessToken);
          const moversResponse = await httpsJsonRequest(
            moversRequest.method,
            `${MSTOCK_MARKET_MOVERS_BASE_URL}${moversRequest.path}`,
            moversHeaders,
            encodeMStockMarketMoversBody(moversRequest.body),
            false,
            'form'
          );
          if (!moversResponse.ok) {
            throw new Error(formatMStockError(moversResponse.data, `MStock NSE losers returned HTTP ${moversResponse.status}.`));
          }
          const providerMovers = normalizeMStockMarketMoversResponse(moversResponse.data);
          const moverRanking = rankFnoMarketMoversForUniverse(providerMovers, mapped);
          omitted.push(...moverRanking.invalidEligibleSymbols.map(symbol =>
            `${symbol}: MStock returned no valid percentage change for this eligible F&O loser.`
          ));
          const rankingReady = omitted.length === 0;
          const ranked = moverRanking.ranked.map(candidate => ({
            ...candidate,
            marketDate,
            open: null
          }));
          const compared = ranked.map(stock => ({
            symbol: stock.symbol,
            open: stock.open,
            scanPrice: stock.scanPrice,
            changePct: stock.changePct,
            loserRank: stock.rank
          }));
          const scanCapturedAt = new Date().toISOString();

          beginStage('RANKING', {
            providerResultCount: providerMovers.length,
            matchedFnoCount: moverRanking.matchedFnoCount,
            rankingBlockerCount: omitted.length
          });
          updateProgress('RANKING', moverRanking.ranked.length, moverRanking.ranked.length);
          appLogger.log('MSTOCK_DATA', 'FNO_SCAN_MARKET_MOVERS_COMPLETED', {
            scanId: currentScanId,
            providerResultCount: providerMovers.length,
            matchedFnoCount: moverRanking.matchedFnoCount,
            eligibleFnoUniverseCount: universeSymbols.length,
            mappedNseEquityCount: mapped.length,
            rankedLoserCount: ranked.length,
            rankingBlockers: omitted,
            durationMs: Date.now() - moversRequestStartedAt
          }, rankingReady ? 'INFO' : 'WARN');
          const coverageNotice = `MStock NSE All-stocks losers returned ${providerMovers.length} records; ${moverRanking.matchedFnoCount} matched active F&O symbols from ${universeSymbols.length} in the current instrument master. The provider does not guarantee that its list includes every F&O stock, so this is the worst loser among returned matches and may not be the worst across the full F&O universe.`;
          const response: FnoOpeningGapScanResponse = {
            ok: true,
            marketDate,
            scanStartTime,
            scanEndTime,
            windowMode: windowMode as FnoScanWindowMode,
            scanCapturedAt,
            dataReceivedAt: scanCapturedAt,
            universeTotal: universeSymbols.length,
            rankingSource: 'MSTOCK_NSE_ALL_LOSERS',
            rankingReady,
            providerResultCount: providerMovers.length,
            matchedFnoCount: moverRanking.matchedFnoCount,
            omittedCount: omitted.length,
            omitted,
            ranked,
            compared,
            dataNotice: `${coverageNotice} ${mapped.length} of ${universeSymbols.length} active F&O symbols had an NSE equity token available. Ranking uses the provider's percentage change; no per-stock previous-close lookup is used for this live snapshot. The selected stock's 09:15 open and completed post-scan-start break candle are still verified from fresh NSE candles before entry.${omitted.length ? ` Ranking is blocked because ${omitted.length} eligible-instrument or provider-data checks failed; all automatic entries are blocked.` : ranked.length ? '' : ' No returned eligible F&O loser has a negative provider change.'}`
          };
          updateProgress('COMPLETE', 1, 1);
          appLogger.log('MSTOCK_DATA', 'FNO_SCAN_COMPLETED', {
            scanId: currentScanId,
            marketDate,
            universeTotal: universeSymbols.length,
            rankingSource: response.rankingSource,
            providerResultCount: providerMovers.length,
            matchedFnoCount: moverRanking.matchedFnoCount,
            rankedLoserCount: ranked.length,
            omittedCount: omitted.length,
            rankingReady,
            topLoser: ranked[0]?.symbol || null,
            durationMs: Date.now() - progressStartedAt
          }, rankingReady ? 'INFO' : 'WARN');
          const sessionEndMs = getIstWindowEndMs(marketDate, scanEndTime);
          const validUntil = rankingReady ? sessionEndMs : Date.now() + 30_000;
          return { response, validUntil };
        } catch (error: any) {
          const diagnostics = getErrorDiagnostics(error);
          appLogger.log('MSTOCK_DATA', 'FNO_SCAN_FAILED', {
            scanId: currentScanId,
            marketDate: getIstDateString(),
            scanStartTime,
            scanEndTime,
            windowMode,
            stage: currentStage,
            stageDetails: currentStageDetails,
            activeBatch,
            stageDurationMs: Date.now() - currentStageStartedAt,
            elapsedMs: Date.now() - progressStartedAt,
            ...diagnostics
          }, 'ERROR');
          updateProgress('FAILED', 0, 0, [], diagnostics.errorMessage || 'MStock data unavailable.');
          throw error;
        }
      })();
      fnoOpeningGapInFlight.set(cacheKey, scanPromise);
    } else {
      appLogger.log('MSTOCK_DATA', 'FNO_SCAN_JOINED_IN_FLIGHT', {
        marketDate: clock.date,
        scanStartTime,
        scanEndTime,
        windowMode
      });
    }

    try {
      const { response, validUntil } = await scanPromise;
      if (validUntil > Date.now()) fnoOpeningGapCache.set(cacheKey, { response, expiresAt: validUntil });
      res.json(response);
    } catch (error: any) {
      appLogger.log('MSTOCK_DATA', 'FNO_SCAN_REQUEST_FAILED', {
        scanId,
        marketDate: clock.date,
        scanStartTime,
        scanEndTime,
        windowMode,
        httpStatus: 502,
        durationMs: Date.now() - requestStartedAt,
        ...getErrorDiagnostics(error)
      }, 'ERROR');
      res.status(502).json({ ok: false, error: `F&O scan-start ranking failed: ${error?.message || 'MStock data unavailable.'}` });
    } finally {
      if (fnoOpeningGapInFlight.get(cacheKey) === scanPromise) fnoOpeningGapInFlight.delete(cacheKey);
    }
  });

  app.get('/api/mstock/fno-opening-gap-scan/progress', requireAuthenticatedSession, (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    if (session.apiType !== 'typeb' || !session.accessToken) {
      res.status(503).json({ ok: false, error: 'F&O scan progress requires an authenticated MStock Type B session.' });
      return;
    }
    const scanStartTime = String(req.query.scanStartTime || '').trim();
    const scanEndTime = String(req.query.scanEndTime || '').trim();
    const windowMode = String(req.query.windowMode || '').trim();
    if (!isValidFnoScanWindowMode(windowMode, scanStartTime, scanEndTime)) {
      res.status(400).json({ ok: false, error: 'Choose a valid F&O scan window mode to check scan progress.' });
      return;
    }
    const sessionHash = crypto.createHash('sha256').update(session.accessToken).digest('hex');
    const cacheKey = `${sessionHash}:${scanStartTime}:${scanEndTime}:${windowMode}`;
    const stored = fnoOpeningGapProgress.get(cacheKey);
    if (!stored) {
      res.json({ ok: true, progress: null });
      return;
    }
    if (stored.expiresAt <= Date.now()) {
      fnoOpeningGapProgress.delete(cacheKey);
      res.json({ ok: true, progress: null });
      return;
    }
    res.json({ ok: true, progress: stored.progress });
  });

  app.post('/api/mstock/fno-opening-break-backtest', requireAuthenticatedSession, async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    if (session.apiType !== 'typeb' || !session.accessToken) {
      res.status(503).json({ ok: false, error: 'The F&O opening-break backtest requires an authenticated MStock Type B session.' });
      return;
    }
    if (!isOracleConfigured()) {
      res.status(503).json({ ok: false, error: 'OCI Autonomous Database is required. The backtest reads archived ScripMaster snapshots and persisted historical candles from OCI raw tables.' });
      return;
    }

    const startDate = String(req.body?.startDate || '').trim();
    const endDate = String(req.body?.endDate || '').trim();
    const scanStartTime = String(req.body?.scanStartTime || '09:15').trim();
    const scanEndTime = String(req.body?.scanEndTime || '09:30').trim();
    const isValidIsoDate = (date: string): boolean => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
      const timestamp = Date.parse(`${date}T00:00:00Z`);
      return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date;
    };
    const startMs = isValidIsoDate(startDate) ? Date.parse(`${startDate}T00:00:00Z`) : NaN;
    const endMs = isValidIsoDate(endDate) ? Date.parse(`${endDate}T00:00:00Z`) : NaN;
    const dayCount = Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.floor((endMs - startMs) / 86_400_000) + 1 : 0;
    const latestAllowedDate = getIstDateString();
    if (!dayCount || startMs > endMs || dayCount > 31 || endDate >= latestAllowedDate) {
      res.status(400).json({ ok: false, error: `Enter a valid historical date range on or before ${new Date(Date.parse(`${latestAllowedDate}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)} (maximum 31 calendar days).` });
      return;
    }
    if (!isValidFnoLiveScanWindow(scanStartTime, scanEndTime)) {
      res.status(400).json({ ok: false, error: 'Historical F&O signal windows must start during regular market hours and end no later than 15:30 IST.' });
      return;
    }

    const marketDates: string[] = [];
    for (let timestamp = startMs; timestamp <= endMs; timestamp += 86_400_000) {
      const date = new Date(timestamp);
      if (date.getUTCDay() !== 0 && date.getUTCDay() !== 6) marketDates.push(date.toISOString().slice(0, 10));
    }
    if (marketDates.length === 0) {
      res.status(400).json({ ok: false, error: 'The selected range contains no weekdays.' });
      return;
    }

    try {
      const oracleDb = getOracleLakehouseDb();
      const days: Array<{ date: string; status: 'FOLLOW_THROUGH' | 'NO_FOLLOW_THROUGH' | 'NO_CANDIDATE' | 'NO_SIGNAL' | 'UNTESTABLE'; reason: string; omittedSymbols?: string[]; symbol?: string; result?: FnoStockDirectionResult }> = [];
      const results: FnoStockDirectionResult[] = [];
      const toHistoricalCandle = (row: any): FnoHistoricalCandle => ({
        time: String(row.candle_ts_ist || ''),
        open: Number(row.open_price),
        high: Number(row.high_price),
        low: Number(row.low_price),
        close: Number(row.close_price)
      });

      for (const marketDate of marketDates) {
        const snapshotRows = await oracleDb.queryRawFnoScripMasterSnapshot(marketDate);
        const instruments = snapshotRows.map(row => ({
          token: String(row.token || ''),
          symbol: String(row.symbol || ''),
          name: String(row.name || ''),
          expiry: String(row.expiry || ''),
          strike: Number(row.strike || 0),
          lotSize: Number(row.lotSize || 0),
          instrumentType: String(row.instrumentType || ''),
          exchange: String(row.exchange || '')
        }));
        if (instruments.length === 0) {
          days.push({ date: marketDate, status: 'UNTESTABLE', reason: 'No archived MStock F&O ScripMaster snapshot exists for this date.' });
          continue;
        }

        const equities = instruments.filter(record => record.exchange.toUpperCase() === 'NSE' && record.instrumentType.toUpperCase() === 'EQ');
        const universeSymbols = getFnoStockSymbolsFromScripMaster(equities, instruments, marketDate);
        const equityBySymbol = new Map<string, typeof equities[number]>();
        for (const record of equities) {
          const symbol = String(record.name || record.symbol).trim().toUpperCase().replace(/-EQ$/, '');
          if (symbol && !equityBySymbol.has(symbol)) equityBySymbol.set(symbol, record);
        }
        const equityTokens = universeSymbols.flatMap(symbol => {
          const token = equityBySymbol.get(symbol)?.token;
          return token ? [token] : [];
        });
        if (equityTokens.length === 0) {
          days.push({ date: marketDate, status: 'UNTESTABLE', reason: 'No NSE equity tokens matched the archived F&O option universe.' });
          continue;
        }

        const expectedPreviousCloseDate = getExpectedFnoPreviousWeekdayDate(marketDate);
        if (!expectedPreviousCloseDate) {
          days.push({ date: marketDate, status: 'UNTESTABLE', reason: 'The exact previous-session close date could not be determined.' });
          continue;
        }
        const tokenBySymbol = new Map(Array.from(equityBySymbol.entries()).map(([symbol, instrument]) => [symbol, instrument.token]));
        const [bhavcopyRows, dailyRows, openingRows] = await Promise.all([
          oracleDb.getNseEquityBhavcopyCloses(expectedPreviousCloseDate, universeSymbols).catch((error: any) => {
            appLogger.log('MSTOCK_DATA', 'FNO_BACKTEST_BHAVCOPY_PREVIOUS_CLOSE_LOOKUP_FAILED', {
              tradeDate: expectedPreviousCloseDate,
              error: error?.message || String(error)
            }, 'WARN');
            return [];
          }),
          oracleDb.queryRawOhlcForTokens({
            exchange: 'NSE', tokens: equityTokens, startDate: expectedPreviousCloseDate, endDate: expectedPreviousCloseDate
          }),
          oracleDb.queryRawCandlesForTokens({
            exchange: 'NSE', tokens: equityTokens, startDate: marketDate, endDate: marketDate, timeframe: '1M', timeOfDay: '09:15'
          })
        ]);
        const dailyClosesByToken = mapFnoBhavcopyClosesToTokens(expectedPreviousCloseDate, tokenBySymbol, bhavcopyRows);
        for (const row of dailyRows) {
          const token = String(row.symbol_token || '');
          if (!token || dailyClosesByToken[token]) continue;
          (dailyClosesByToken[token] ||= []).push({ date: String(row.trade_date || '').slice(0, 10), close: Number(row.close_price) });
        }
        const openingCandlesByToken: Record<string, FnoHistoricalCandle[]> = {};
        for (const row of openingRows) {
          const token = String(row.symbol_token || '');
          if (!token) continue;
          (openingCandlesByToken[token] ||= []).push(toHistoricalCandle(row));
        }
        const scanPriceTime = getFnoScanSnapshotCandleTime(scanStartTime)!;
        const scanRows = scanPriceTime === '09:15'
          ? openingRows
          : await oracleDb.queryRawCandlesForTokens({
            exchange: 'NSE', tokens: equityTokens, startDate: marketDate, endDate: marketDate, timeframe: '1M', timeOfDay: scanPriceTime
          });
        const scanCandlesByToken: Record<string, FnoHistoricalCandle[]> = {};
        for (const row of scanRows) {
          const token = String(row.symbol_token || '');
          if (!token) continue;
          (scanCandlesByToken[token] ||= []).push(toHistoricalCandle(row));
        }
        const ranking = rankFnoOpeningBreakBacktestUniverse({ marketDate, scanStartTime, instruments, dailyClosesByToken, openingCandlesByToken, scanCandlesByToken });
        if (ranking.status === 'UNTESTABLE') {
          days.push({ date: marketDate, status: 'UNTESTABLE', reason: ranking.reason, omittedSymbols: ranking.omittedSymbols });
          continue;
        }
        if (ranking.status === 'NO_CANDIDATE') {
          days.push({ date: marketDate, status: 'NO_CANDIDATE', reason: ranking.reason });
          continue;
        }

        const spotRows = await oracleDb.queryRawCandlesForTokens({
          exchange: 'NSE', tokens: [ranking.topLoser.instrumentToken], startDate: marketDate, endDate: marketDate, timeframe: '1M'
        });
        const spotCandlesByToken = { [ranking.topLoser.instrumentToken]: spotRows.map(toHistoricalCandle) };
        const evaluated = evaluateFnoStockDirectionBacktestDay({
          marketDate, scanStartTime, scanEndTime, instruments, dailyClosesByToken, openingCandlesByToken, scanCandlesByToken, spotCandlesByToken
        });
        if (evaluated.status === 'UNTESTABLE') {
          days.push({ date: marketDate, status: 'UNTESTABLE', reason: evaluated.reason, omittedSymbols: evaluated.omittedSymbols });
          continue;
        }
        if (evaluated.status === 'NO_CANDIDATE' || evaluated.status === 'NO_SIGNAL') {
          days.push({ date: marketDate, status: evaluated.status, reason: evaluated.reason, symbol: evaluated.status === 'NO_SIGNAL' ? evaluated.symbol : undefined });
          continue;
        }
        results.push(evaluated.result);
        days.push({ date: marketDate, status: evaluated.status, reason: evaluated.reason, symbol: evaluated.result.symbol, result: evaluated.result });
      }

      const followThroughResults = results.filter(result => result.followThroughPct < 0);
      const noFollowThroughResults = results.filter(result => result.followThroughPct >= 0);
      const summary = {
        sessionsRequested: marketDates.length,
        testedSessions: days.filter(day => day.status !== 'UNTESTABLE').length,
        untestableSessions: days.filter(day => day.status === 'UNTESTABLE').length,
        signals: results.length,
        followedThrough: followThroughResults.length,
        didNotFollowThrough: noFollowThroughResults.length,
        followThroughRatePct: results.length ? Math.round((followThroughResults.length / results.length) * 10_000) / 100 : 0
      };
      appLogger.log('MSTOCK_DATA', 'FNO_OPENING_BREAK_BACKTEST', { startDate, endDate, scanStartTime, scanEndTime, summary });
      res.json({
        ok: true,
        startDate,
        endDate,
        settings: { scanStartTime, scanEndTime },
        summary,
        results,
        days,
        dataNotice: 'Stock-only historical validation ranks the full F&O universe at the configured scan start using the completed one-minute candle immediately before that time versus exact previous closes. It tests the first completed close below the 09:15 open and compares the stock close 15 minutes later; this does not replay PE entries, premiums, or P&L. Scan end limits the signal window, and the 15-minute outcome may extend beyond it. Missing or incomplete data is marked untestable; no stale values are substituted.'
      });
    } catch (error: any) {
      appLogger.log('MSTOCK_DATA', 'FNO_OPENING_BREAK_BACKTEST_FAILED', { startDate, endDate, error: error?.message || String(error) }, 'ERROR');
      res.status(500).json({ ok: false, error: `F&O opening-break backtest failed: ${error?.message || 'Archived market data could not be read.'}` });
    }
  });

  app.get('/api/mstock/nifty50-history-audit', requireAuthenticatedSession, async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    const marketDate = String(req.query.date || '').trim();
    const latestAllowedDate = getIstDateString();

    if (!isValidNiftyHistoryAuditDate(marketDate, latestAllowedDate)) {
      res.status(400).json({ ok: false, error: `Enter a valid market date on or before ${latestAllowedDate} in YYYY-MM-DD format.` });
      return;
    }
    if (session.apiType !== 'typeb' || !session.accessToken) {
      res.status(503).json({ ok: false, error: 'Historical Nifty 50 verification requires an authenticated MStock Type B session.' });
      return;
    }

    try {
      const scrip = await getOrFetchScripMaster(session);
      const symbolTokens = NIFTY_50_SYMBOLS.map(symbol => {
        const instrument = findEquityScripRecord(scrip, symbol);
        return { symbol, token: instrument?.exchange === 'NSE' ? instrument.token : null };
      });

      const startDate = new Date(Date.parse(`${marketDate}T00:00:00Z`));
      startDate.setUTCDate(startDate.getUTCDate() - 30);
      const fromDate = startDate.toISOString().slice(0, 10);
      const rows: Array<ReturnType<typeof buildNifty50HistoryAuditRow> & { rankAtOpen: number | null; rankByDay: number | null }> = [];

      for (let index = 0; index < symbolTokens.length; index += 5) {
        const batch = symbolTokens.slice(index, index + 5);
        const batchRows = await Promise.all(batch.map(async ({ symbol, token }) => {
          if (!token) {
            return buildNifty50HistoryAuditRow(symbol, marketDate, [], [], {
              dailyError: 'NSE equity instrument token is missing from the MStock Scrip Master.',
              intradayError: 'NSE equity instrument token is missing from the MStock Scrip Master.'
            });
          }

          const [dailyResponse, intradayResponse] = await Promise.all([
            callMStockTypeBApi(
              session,
              buildMStockTypeBHistoricalRequest('NSE', token, 'ONE_DAY', fromDate, marketDate)
            ).catch(() => null),
            callMStockTypeBApi(
              session,
              buildMStockTypeBHistoricalRequest('NSE', token, 'ONE_MINUTE', marketDate, marketDate)
            ).catch(() => null)
          ]);

          const getCandleRows = (response: any): unknown[] => {
            const providerStatus = String(response?.data?.status || '').toLowerCase();
            if (!response?.ok || providerStatus === 'false' || providerStatus === 'error') return [];
            const payload = response?.data?.data;
            if (Array.isArray(payload?.candles)) return payload.candles;
            return Array.isArray(payload) ? payload : [];
          };
          const getRequestError = (response: any, label: string): string | null => {
            const providerStatus = String(response?.data?.status || '').toLowerCase();
            const providerRejected = providerStatus === 'false' || providerStatus === 'error';
            if (response?.ok && !providerRejected) return null;
            const details = formatMStockProviderError(response?.data?.data || response?.data);
            return details || (response ? `${label} request returned HTTP ${response.status}.` : `${label} request failed or timed out.`);
          };
          const dailyError = getRequestError(dailyResponse, 'MStock daily candle');
          const intradayError = getRequestError(intradayResponse, 'MStock 09:15 candle');

          return buildNifty50HistoryAuditRow(
            symbol,
            marketDate,
            getCandleRows(dailyResponse),
            getCandleRows(intradayResponse),
            { dailyError, intradayError }
          );
        }));
        rows.push(...batchRows.map(row => ({ ...row, rankAtOpen: null, rankByDay: null })));
      }

      const openingRanks = [...rows]
        .filter(row => row.openingGapPct !== null)
        .sort((a, b) => b.openingGapPct! - a.openingGapPct!);
      const dailyRanks = [...rows]
        .filter(row => row.dailyChangePct !== null)
        .sort((a, b) => b.dailyChangePct! - a.dailyChangePct!);
      openingRanks.forEach((row, index) => {
        const target = rows.find(item => item.symbol === row.symbol);
        if (target) target.rankAtOpen = index + 1;
      });
      dailyRanks.forEach((row, index) => {
        const target = rows.find(item => item.symbol === row.symbol);
        if (target) target.rankByDay = index + 1;
      });
      rows.sort((a, b) => {
        if (a.rankAtOpen !== null && b.rankAtOpen !== null) return a.rankAtOpen - b.rankAtOpen;
        if (a.rankAtOpen !== null) return -1;
        if (b.rankAtOpen !== null) return 1;
        return a.symbol.localeCompare(b.symbol);
      });

      res.json({
        ok: true,
        marketDate,
        dataSource: 'MSTOCK_TYPEB_HISTORICAL',
        requestedAt: new Date().toISOString(),
        totalSymbols: NIFTY_50_SYMBOLS.length,
        verifiedCount: rows.filter(row => row.status === 'VERIFIED').length,
        partialCount: rows.filter(row => row.status === 'PARTIAL').length,
        unavailableCount: rows.filter(row => row.status === 'UNAVAILABLE').length,
        dataNotice: `Values are calculated from MStock Type B historical candles dated to ${marketDate}. The app checks candle dates and OHLC consistency, but cannot independently certify provider timestamps against the exchange. This uses the app's configured Nifty 50 symbol list; historical index membership is not independently reconstructed.`,
        rows
      });
    } catch (err: any) {
      res.status(502).json({ ok: false, error: `Historical Nifty 50 verification failed: ${err?.message || 'MStock data unavailable.'}` });
    }
  });

  app.get('/api/trade-verification/snapshots', async (_req: Request, res: Response) => {
    try {
      res.json({ ok: true, snapshots: await tradeVerificationSnapshotStore.list() });
    } catch (error: any) {
      appLogger.log('TRADE_VERIFICATION', 'SNAPSHOT_LIST_FAILED', { error: error?.message || 'Unknown error' }, 'ERROR');
      res.status(500).json({ ok: false, error: 'Could not list locally saved trade verification snapshots.' });
    }
  });

  app.get('/api/trade-verification/snapshots/:id', async (req: Request, res: Response) => {
    try {
      const snapshot = await tradeVerificationSnapshotStore.load(String(req.params.id || ''));
      if (!snapshot) {
        res.status(404).json({ ok: false, error: 'That saved audit snapshot is not available.' });
        return;
      }
      res.json({ ok: true, snapshot });
    } catch (error: any) {
      appLogger.log('TRADE_VERIFICATION', 'SNAPSHOT_LOAD_FAILED', {
        snapshotId: req.params.id,
        error: error?.message || 'Unknown error'
      }, 'ERROR');
      res.status(500).json({ ok: false, error: 'Could not load the locally saved audit snapshot.' });
    }
  });

  app.post('/api/mstock/trade-verification', requireAuthenticatedSession, async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    const marketDate = String(req.body?.marketDate || '').trim();
    const latestAllowedDate = getIstDateString();
    const selectedRanks: number[] = [];
    if (Array.isArray(req.body?.selectedRanks)) {
      for (const value of req.body.selectedRanks as unknown[]) {
        const rank = Number(value);
        if (Number.isInteger(rank) && rank >= 1 && rank <= 4 && !selectedRanks.includes(rank)) selectedRanks.push(rank);
      }
    }
    const openingDropThresholdPct = req.body?.openingDropThresholdPct === undefined
      ? DEFAULT_OPENING_DROP_THRESHOLD_PCT
      : Number(req.body.openingDropThresholdPct);

    if (!isValidNiftyHistoryAuditDate(marketDate, latestAllowedDate)) {
      res.status(400).json({ ok: false, error: `Enter a valid market date on or before ${latestAllowedDate} in YYYY-MM-DD format.` });
      return;
    }
    if (selectedRanks.length === 0) {
      res.status(400).json({ ok: false, error: 'Select at least one configured rank from #1 to #4.' });
      return;
    }
    if (!isValidOpeningDropThresholdPct(openingDropThresholdPct)) {
      res.status(400).json({ ok: false, error: 'Opening-drop threshold must be between 0.01% and 5.00%.' });
      return;
    }
    if (session.apiType !== 'typeb' || !session.accessToken) {
      res.status(503).json({ ok: false, error: 'Trade verification requires an authenticated MStock Type B session.' });
      return;
    }

    try {
      const scrip = await getOrFetchScripMaster(session);
      const symbolTokens = NIFTY_50_SYMBOLS.map(symbol => {
        const instrument = findNseEquityScripRecord(scrip, symbol);
        return { symbol, token: instrument?.token || null };
      });
      const quotedOpeningByToken = new Map<string, number>();
      if (marketDate === latestAllowedDate) {
        const validTokens = symbolTokens.flatMap(item => item.token ? [item.token] : []);
        for (let index = 0; index < validTokens.length; index += 25) {
          const quoteResponse = await callMStockTypeBApi(
            session,
            buildMStockTypeBQuoteRequest('OHLC', 'NSE', validTokens.slice(index, index + 25))
          ).catch(() => null);
          const fetched = quoteResponse?.ok && isMStockSuccess(quoteResponse.data)
            ? quoteResponse.data?.data?.fetched
            : null;
          if (!Array.isArray(fetched)) continue;
          for (const quote of fetched) {
            const token = String(quote?.symbolToken ?? quote?.symboltoken ?? quote?.token ?? '').trim();
            const open = Number(quote?.open ?? quote?.ohlc?.open ?? 0);
            if (token && open > 0) quotedOpeningByToken.set(token, open);
          }
        }
      }
      const lookback = new Date(Date.parse(`${marketDate}T00:00:00Z`));
      lookback.setUTCDate(lookback.getUTCDate() - 30);
      const fromDate = lookback.toISOString().slice(0, 10);
      const symbolInputs: Array<{
        symbol: string;
        instrumentToken: string | null;
        dailyCandles: Array<{ date: string; open: number; high: number; low: number; close: number }>;
        candles: Array<{ time: string; open: number; high: number; low: number; close: number; volume: number }>;
        openingPriceFallback?: number | null;
        dataError: string | null;
      }> = [];

      for (let index = 0; index < symbolTokens.length; index += 5) {
        const batch = symbolTokens.slice(index, index + 5);
        const batchInputs = await Promise.all(batch.map(async ({ symbol, token }) => {
          if (!token || !/^\d{1,12}$/.test(token)) {
            return {
              symbol,
              instrumentToken: null,
              dailyCandles: [],
              candles: [],
              openingPriceFallback: null,
              dataError: 'NSE equity instrument token is missing from the MStock Scrip Master.'
            };
          }

          const dailyRequestPromise = callMStockTypeBApi(
            session,
            buildMStockTypeBHistoricalRequest('NSE', token, 'ONE_DAY', `${fromDate} 09:15`, `${marketDate} 15:30`)
          ).catch(() => null);
          const minuteRequestPromise = marketDate === latestAllowedDate
            ? fetchMStockTypeBFullSessionIntradayCandles(session, 'NSE', token, marketDate, Number.MAX_SAFE_INTEGER).catch(() => null)
            : callMStockTypeBApi(
                session,
                buildMStockTypeBHistoricalRequest('NSE', token, 'ONE_MINUTE', `${marketDate} 09:15`, `${marketDate} 15:30`)
              ).catch(() => null);
          const [dailyResponse, minuteResponse] = await Promise.all([dailyRequestPromise, minuteRequestPromise]);

          let dailyError = dailyResponse
            ? getMStockProviderFailure(dailyResponse, 'MStock daily candle')
            : 'MStock daily candle request failed or timed out.';
          const dailyRows = dailyResponse && !dailyError ? getMStockScanCandleRows(dailyResponse) || [] : [];
          const parseDailyCandles = (rows: unknown[]) => rows.flatMap((raw: any) => {
            if (!Array.isArray(raw) || raw.length < 6) return [];
            const date = getMStockCandleIstDate(raw[0]);
            const [open, high, low, close, volume] = raw.slice(1, 6).map(Number);
            if (!date || date > marketDate || ![open, high, low, close, volume].every(Number.isFinite) || volume < 0) return [];
            if (open <= 0 || close <= 0 || high < Math.max(open, close, low) || low > Math.min(open, close)) return [];
            return [{ date, open, high, low, close }];
          });
          const dailyCandles = parseDailyCandles(dailyRows);
          const missingPreviousCloseDate = getMissingPreviousCloseDate(marketDate, dailyCandles);
          if (missingPreviousCloseDate) {
            const retryResponse = await callMStockTypeBApi(
              session,
              buildMStockTypeBHistoricalRequest('NSE', token, 'ONE_DAY', missingPreviousCloseDate, missingPreviousCloseDate)
            ).catch(() => null);
            const retryError = retryResponse
              ? getMStockProviderFailure(retryResponse, 'MStock exact-date previous-close retry')
              : 'MStock exact-date previous-close retry failed or timed out.';
            const retryRows = retryResponse && !retryError ? getMStockScanCandleRows(retryResponse) || [] : [];
            const retryCandles = parseDailyCandles(retryRows);
            dailyCandles.push(...retryCandles);
            if (!retryCandles.some(candle => candle.date === missingPreviousCloseDate)) {
              dailyError = [dailyError, retryError || `MStock did not return a daily candle for ${missingPreviousCloseDate}.`]
                .filter(Boolean)
                .join(' ');
            }
          }

          let candles: Array<{ time: string; open: number; high: number; low: number; close: number; volume: number }> = [];
          let minuteError: string | null = null;
          if (marketDate === latestAllowedDate) {
            const fullSession = minuteResponse as Awaited<ReturnType<typeof fetchMStockTypeBFullSessionIntradayCandles>> | null;
            if (!fullSession || fullSession.error || fullSession.candles.length === 0) {
              minuteError = fullSession?.error || 'MStock current-session and historical backfill returned no one-minute candles.';
            } else {
              candles = fullSession.candles.map(candle => ({
                time: `${marketDate} ${candle.time}`,
                open: candle.open,
                high: candle.high,
                low: candle.low,
                close: candle.close,
                volume: candle.volume
              }));
            }
          } else {
            const historyResponse = minuteResponse as Awaited<ReturnType<typeof callMStockTypeBApi>> | null;
            minuteError = historyResponse
              ? getMStockProviderFailure(historyResponse, 'MStock one-minute historical candle')
              : 'MStock one-minute historical candle request failed or timed out.';
            const minuteRows = historyResponse && !minuteError ? getMStockScanCandleRows(historyResponse) || [] : [];
            const validation = validateMStockIntradayCandles(minuteRows, marketDate, Date.now(), Number.MAX_SAFE_INTEGER);
            if (validation.error) {
              minuteError = validation.error;
            } else {
              candles = validation.candles.map(candle => ({
                time: `${marketDate} ${candle.time}`,
                open: candle.open,
                high: candle.high,
                low: candle.low,
                close: candle.close,
                volume: candle.volume
              }));
            }
          }

          return {
            symbol,
            instrumentToken: token,
            dailyCandles,
            candles,
            openingPriceFallback: quotedOpeningByToken.get(token) ?? null,
            dataError: [dailyError, minuteError].filter(Boolean).join(' ') || null
          };
        }));
        symbolInputs.push(...batchInputs);
      }

      const evaluatedRows = buildTradeVerificationRows(marketDate, symbolInputs, selectedRanks, openingDropThresholdPct);
      const rows = evaluatedRows.map(({ dailyCandles: _dailyCandles, openingPriceFallback: _openingPriceFallback, ...row }) => row);
      const auditResult = {
        ok: true,
        marketDate,
        dataSource: marketDate === latestAllowedDate
          ? 'MSTOCK_TYPEB_INTRADAY_WITH_HISTORICAL_BACKFILL'
          : 'MSTOCK_TYPEB_HISTORICAL',
        requestedAt: new Date().toISOString(),
        totalSymbols: NIFTY_50_SYMBOLS.length,
        verifiedCount: rows.filter(row => row.previousClose !== null && row.openingTime !== null).length,
        missingCount: rows.filter(row => row.previousClose === null || row.openingTime === null).length,
        signalCount: rows.filter(row => row.signalEligible).length,
        selectedRanks,
        openingDropThresholdPct,
        dataNotice: 'This read-only audit ranks the configured NSE NIFTY 50 universe using the live scanner’s two-decimal opening-gap rank and checks the 09:15 one-minute low against the opening-drop threshold. It requires the exact prior-session daily close and never substitutes an older close; symbols missing that close are not ranked or verified. For today, it uses the same MStock OHLC session-open quote fallback as the live scanner when 09:15 is absent, but still requires the 09:15 minute candle to verify the drop. Past dates cannot reproduce live-feed freshness, exact intraminute trigger timing, or historical quote fallbacks; MStock timestamps cannot be independently certified against exchange time. PE contract/option, entry-window, automation, quote-depth, and order-safety checks are also outside this equity audit.',
        rows
      };
      try {
        const snapshot = await tradeVerificationSnapshotStore.save(auditResult);
        res.json({
          ...auditResult,
          snapshotStorage: { saved: true, id: snapshot.id, savedAt: snapshot.savedAt }
        });
      } catch (snapshotError: any) {
        appLogger.log('TRADE_VERIFICATION', 'SNAPSHOT_SAVE_FAILED', {
          marketDate,
          error: snapshotError?.message || 'Unknown error'
        }, 'ERROR');
        res.json({
          ...auditResult,
          snapshotStorage: { saved: false, error: 'The audit completed, but its local snapshot could not be saved.' }
        });
      }
    } catch (error: any) {
      res.status(502).json({ ok: false, error: `NIFTY 50 trade verification failed: ${error?.message || 'MStock data unavailable.'}` });
    }
  });

  // Live 1-Minute Candles + ATM PE Quote for a specific Stock (Read-Only)
  app.get('/api/mstock/live-candles', requireAuthenticatedSession, async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    const symbol = String(req.query.symbol || '').trim().toUpperCase().replace(/[^A-Z0-9&-]/g, '');
    let spotToken = String(req.query.spotToken || '').trim().replace(/[^0-9]/g, '');

    if (!symbol) {
      res.status(400).json({ ok: false, error: 'Stock symbol query parameter is required.' });
      return;
    }

    try {
      const scrip = await getOrFetchScripMaster(session);

      const nseSpotRec = findNseEquityScripRecord(scrip, symbol);
      if (!spotToken) {
        if (nseSpotRec) spotToken = nseSpotRec.token;
      } else {
        const spotAliases = SYMBOL_ALIASES[symbol] || [symbol];
        const matchesProvidedToken =
          nseSpotRec?.token === spotToken ||
          scrip.some(
            r =>
              r.exchange === 'NSE' &&
              r.token === spotToken &&
              spotAliases.some(
                c => r.symbol === `${c}-EQ` || r.symbol === c || r.name === `${c}-EQ` || r.name === c
              )
          );
        if (!matchesProvidedToken) {
          res.status(400).json({ ok: false, error: 'Provided NSE token does not match the requested symbol in the MStock Scrip Master.' });
          return;
        }
      }

      if (!spotToken) {
        res.status(404).json({
          ok: false,
          error: `Instrument token for NSE:${symbol} not found in MStock ScriptMaster.`
        });
        return;
      }

      // Fetch 1-minute intraday candles for Spot & ATM PE (full session backfilled from 09:15 for Type B)
      const fetchIntradayCandles = async (exchange: string, token: string) => {
        const expectedDate = getIstDateString();
        if (session.apiType !== 'typea') {
          const fullSession = await fetchMStockTypeBFullSessionIntradayCandles(
            session,
            exchange,
            token,
            expectedDate
          );
          if (fullSession.error) {
            throw new Error(fullSession.error);
          }
          return fullSession.candles.map(candle => ({
            time: `${expectedDate} ${candle.time}`,
            timestamp: candle.timestamp,
            open: candle.open,
            high: candle.high,
            low: candle.low,
            close: candle.close,
            volume: candle.volume
          }));
        }

        const url = `${MSTOCK_BASE_URL}/openapi/typea/instruments/intraday/${exchange}/${token}/minute`;
        const resp = await httpsJsonRequest('GET', url, buildMStockAuthHeaders(session));
        const json: any = resp.data;
        if (!resp.ok) throw new Error(json?.message || `Intraday HTTP ${resp.status}`);
        const rawList: unknown = Array.isArray(json?.data?.candles)
          ? json.data.candles
          : Array.isArray(json?.data)
          ? json.data
          : [];

        const validation = validateMStockIntradayCandles(rawList, expectedDate, Date.now());
        if (validation.error) throw new Error(validation.error);
        return validation.candles.map(candle => ({
          time: `${expectedDate} ${candle.time}`,
          timestamp: candle.timestamp,
          open: candle.open,
          high: candle.high,
          low: candle.low,
          close: candle.close,
          volume: candle.volume
        }));
      };

      const expectedDate = getIstDateString();
      const spotCandles = await fetchIntradayCandles('NSE', spotToken);
      const openCacheKey = `${expectedDate}:${spotToken}`;
      const observed0915 = spotCandles.find(candle => candle.time.slice(11, 16) === '09:15') || null;
      if (observed0915) {
        niftyScanOpeningCandleCache.set(openCacheKey, observed0915);
      }
      const openingCandle = observed0915 || niftyScanOpeningCandleCache.get(openCacheKey) || null;
      const openingCandleSource = observed0915
        ? 'INTRADAY_09:15_CANDLE'
        : openingCandle
        ? 'CACHED_09:15_CANDLE'
        : null;
      const currentSpotPrice = spotCandles[spotCandles.length - 1]?.close;
      if (!currentSpotPrice || currentSpotPrice <= 0) {
        throw new Error('The latest current-date spot candle is missing or invalid; PE selection is blocked.');
      }

      const selectedAtmPe = selectNearestAtmPeContract(scrip, symbol, currentSpotPrice, expectedDate, 'NFO');
      const nearestPe: ScripRecord | null = selectedAtmPe?.contract || null;
      let peCandles: Array<{ time: string; open: number; high: number; low: number; close: number; volume: number }> = [];
      let peQuoteLtp: number | null = null;

      if (nearestPe?.token) {
        try {
          peCandles = await fetchIntradayCandles('NFO', nearestPe.token);
          if (peCandles.length > 0) {
            peQuoteLtp = peCandles[peCandles.length - 1].close;
          }
        } catch (error: any) {
          appLogger.log('MSTOCK_BACKTEST', 'LIVE_PE_CANDLES_UNAVAILABLE', { symbol, error: error?.message }, 'WARN');
        }
      }

      res.json({
        ok: true,
        readOnlyMode: READ_ONLY_PAPER_TRADING,
        symbol,
        marketDate: expectedDate,
        dataReceivedAt: new Date().toISOString(),
        spotToken,
        spotCandles,
        openingCandle,
        openingCandleSource,
        hasOpeningCandle: Boolean(openingCandle),
        peContract: nearestPe
          ? {
              symbol: nearestPe.name.toUpperCase().endsWith('PE') ? nearestPe.name : nearestPe.symbol,
              token: nearestPe.token,
              strike: normalizeOptionStrike(nearestPe.strike, currentSpotPrice),
              expiry: nearestPe.expiry,
              lotSize: resolveNfoLotSizeFromScripMaster(scrip, symbol, nearestPe) ?? nearestPe.lotSize,
              ltp: peQuoteLtp,
              marketDate: expectedDate,
              lastCandleTime: peCandles[peCandles.length - 1]?.time.slice(11, 19) || null
            }
          : null,
        peCandles
      });
    } catch (err: any) {
      res.status(502).json({
        ok: false,
        error: `Live candles fetch failed: ${err?.message || 'Error'}`
      });
    }
  });

  app.get('/api/mstock/instrument-master/search', requireAuthenticatedSession, async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    const exchange = String(req.query.exchange || '').trim().toUpperCase();
    const query = String(req.query.query || '').trim().toUpperCase();
    const requestedPage = Number(req.query.page || 1);
    const refreshMaster = String(req.query.refresh || '').trim().toLowerCase() === 'true';
    const pageSize = 50;
    if (session.apiType !== 'typeb' || !session.accessToken) {
      res.status(503).json({ ok: false, error: 'Instrument Master requires an authenticated MStock Type B session.' });
      return;
    }
    if (exchange !== 'NSE' && exchange !== 'NFO') {
      res.status(400).json({ ok: false, error: 'Choose NSE or NFO as the exchange.' });
      return;
    }
    if (!Number.isSafeInteger(requestedPage) || requestedPage < 1 || requestedPage > 10000) {
      res.status(400).json({ ok: false, error: 'Choose a valid instrument results page.' });
      return;
    }
    if (query.length < 2 || query.length > 60 || !/^[A-Z0-9& .*_-]+$/.test(query)) {
      res.status(400).json({ ok: false, error: 'Enter 2–60 letters, numbers, spaces, wildcard separators, or supported symbol characters.' });
      return;
    }

    try {
      const needsRefresh = refreshMaster || !cachedScripMaster || cachedScripMaster.dateStr !== getIstDateStr();
      const records = await getOrFetchScripMaster(session, needsRefresh);
      const matches = filterMStockInstrumentMasterSearch(records, exchange, query);
      const page = paginateMStockInstruments(matches, requestedPage, pageSize);
      const instruments = page.instruments.map(record => ({
        token: record.token,
        symbol: record.symbol,
        name: record.name,
        expiry: record.expiry,
        strike: record.strike,
        lotSize: record.lotSize,
        instrumentType: record.instrumentType,
        exchange: record.exchange
      }));

      res.json({
        ok: true,
        source: 'MSTOCK_TYPEB_SCRIPMASTER',
        instrumentMasterDate: cachedScripMaster?.dateStr || null,
        instrumentMasterFetchedAt: cachedScripMaster ? new Date(cachedScripMaster.fetchedAt).toISOString() : null,
        totalResults: page.totalResults,
        page: page.page,
        pageSize: page.pageSize,
        totalPages: page.totalPages,
        instruments,
        dataNotice: 'Current MStock Type B ScripMaster records only; no expiry or spot-range filter is applied.'
      });
    } catch (error: any) {
      res.status(502).json({ ok: false, error: `MStock Instrument Master search failed: ${error?.message || 'ScripMaster unavailable.'}` });
    }
  });

  app.get('/api/mstock/data-downloader/instruments', requireAuthenticatedSession, async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    const exchange = String(req.query.exchange || '').trim().toUpperCase();
    const query = String(req.query.query || '').trim().toUpperCase();
    const indexKey = String(req.query.indexKey || '').trim().toUpperCase();
    const requestedPage = Number(req.query.page || 1);
    if (session.apiType !== 'typeb' || !session.accessToken) {
      res.status(503).json({ ok: false, error: 'The data downloader requires an authenticated MStock Type B session.' });
      return;
    }
    if (!Number.isSafeInteger(requestedPage) || requestedPage < 1 || requestedPage > 10000) {
      res.status(400).json({ ok: false, error: 'Choose a valid instrument results page.' });
      return;
    }
    if (indexKey && !Object.hasOwn(MSTOCK_INDEX_INSTRUMENTS, indexKey)) {
      res.status(400).json({ ok: false, error: 'Choose NIFTY50 or BANKNIFTY as the index instrument.' });
      return;
    }
    if (!indexKey && exchange !== 'NSE' && exchange !== 'NFO') {
      res.status(400).json({ ok: false, error: 'Choose NSE or NFO as the exchange.' });
      return;
    }
    const validSearchQuery = exchange === 'NFO' ? /^[A-Z0-9& .*_-]+$/.test(query) : /^[A-Z0-9& ._-]+$/.test(query);
    if (!indexKey && (query.length < 2 || query.length > 40 || !validSearchQuery)) {
      res.status(400).json({ ok: false, error: 'Enter 2–40 letters, numbers, spaces, or supported symbol characters to search the instrument master.' });
      return;
    }

    try {
      let records = await getOrFetchScripMaster(session);
      if (!cachedScripMaster || cachedScripMaster.dateStr !== getIstDateStr()) {
        records = await getOrFetchScripMaster(session, true);
      }
      if (indexKey) {
        const instrument = findMStockIndexInstrument(records, indexKey);
        if (!instrument) {
          res.status(404).json({
            ok: false,
            error: `The ${MSTOCK_INDEX_INSTRUMENTS[indexKey as keyof typeof MSTOCK_INDEX_INSTRUMENTS].label} cash index was not found in the current NSE MStock ScripMaster.`
          });
          return;
        }
        res.json({
          ok: true,
          source: 'MSTOCK_TYPEB_SCRIPMASTER',
          indexKey,
          instrumentMasterDate: cachedScripMaster?.dateStr || null,
          instrumentMasterFetchedAt: cachedScripMaster ? new Date(cachedScripMaster.fetchedAt).toISOString() : null,
          resultsCount: 1,
          instruments: [instrument]
        });
        return;
      }
      const structuredOptionSearch = exchange === 'NFO' ? parseMStockStructuredOptionSearch(records, query) : null;
      let matches = structuredOptionSearch
        ? structuredOptionSearch.contracts
        : records
          .filter(record => {
            if (record.exchange !== exchange || !/^\d{1,12}$/.test(record.token)) return false;
            return `${record.symbol} ${record.name}`.toUpperCase().includes(query);
          })
          .sort((a, b) => {
            const aText = `${a.symbol} ${a.name}`.toUpperCase();
            const bText = `${b.symbol} ${b.name}`.toUpperCase();
            const aExact = a.symbol.toUpperCase() === query || a.name.toUpperCase() === query ? 0 : 1;
            const bExact = b.symbol.toUpperCase() === query || b.name.toUpperCase() === query ? 0 : 1;
            const aPrefix = aText.startsWith(query) ? 0 : 1;
            const bPrefix = bText.startsWith(query) ? 0 : 1;
            return aExact - bExact || aPrefix - bPrefix || a.symbol.localeCompare(b.symbol);
          });

      let optionFilter = null;
      if (exchange === 'NFO') {
        const underlyingResolution = resolveMStockOptionUnderlying(records, matches);
        if (underlyingResolution.status === 'ambiguous') {
          res.status(400).json({
            ok: false,
            error: 'Search for one stock symbol or a specific stock-option contract to apply current-expiry and spot-range filtering.'
          });
          return;
        }
        if (underlyingResolution.status === 'unresolved') {
          res.status(502).json({
            ok: false,
            error: 'Could not match the stock option to one NSE equity in the current MStock ScripMaster; cannot safely apply the spot-price range.'
          });
          return;
        }
        if (underlyingResolution.status === 'resolved') {
          const spotResponse = await callMStockTypeBApi(
            session,
            buildMStockTypeBQuoteRequest('LTP', 'NSE', [underlyingResolution.underlying.token])
          );
          if (!spotResponse.ok || !isMStockSuccess(spotResponse.data)) {
            res.status(502).json({
              ok: false,
              error: formatMStockError(spotResponse.data, `Could not fetch the current ${underlyingResolution.underlyingSymbol} spot price.`)
            });
            return;
          }
          const spotQuote = getMStockFetchedQuotes(spotResponse.data)
            .find(quote => getMStockQuoteToken(quote) === underlyingResolution.underlying.token);
          const spotPrice = spotQuote ? getMStockQuotePrice(spotQuote) : null;
          if (!spotPrice) {
            res.status(502).json({
              ok: false,
              error: `MStock returned no valid current spot price for ${underlyingResolution.underlyingSymbol}; cannot safely filter its option strikes.`
            });
            return;
          }
          const filtered = filterMStockStockOptionContracts(
            records,
            matches,
            underlyingResolution.underlyingSymbol,
            underlyingResolution.contractAlias,
            spotPrice,
            getIstDateStr()
          );
          matches = structuredOptionSearch
            ? filterMStockStructuredOptionSearch(
              filtered.contracts,
              structuredOptionSearch.strike,
              spotPrice,
              structuredOptionSearch.otherTerms
            )
            : filtered.contracts;
          optionFilter = filtered.filter;
        }
      }

      const page = paginateMStockInstruments(matches, requestedPage, MSTOCK_INSTRUMENT_SEARCH_PAGE_SIZE);
      const instruments = page.instruments.map(record => ({
          token: record.token,
          symbol: record.symbol,
          name: record.name,
          expiry: record.expiry,
          strike: record.strike,
          lotSize: record.lotSize,
          instrumentType: record.instrumentType,
          exchange: record.exchange
        }));

      res.json({
        ok: true,
        source: 'MSTOCK_TYPEB_SCRIPMASTER',
        instrumentMasterDate: cachedScripMaster?.dateStr || null,
        instrumentMasterFetchedAt: cachedScripMaster ? new Date(cachedScripMaster.fetchedAt).toISOString() : null,
        resultsCount: page.totalResults,
        totalResults: page.totalResults,
        page: page.page,
        pageSize: page.pageSize,
        totalPages: page.totalPages,
        optionFilter,
        instruments
      });
    } catch (error: any) {
      res.status(502).json({ ok: false, error: `MStock instrument search failed: ${error?.message || 'ScripMaster unavailable.'}` });
    }
  });

  app.get('/api/mstock/option-chain/expiries', requireAuthenticatedSession, async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    if (session.apiType !== 'typeb' || !session.accessToken) {
      res.status(503).json({ ok: false, error: 'Option Chain requires an authenticated MStock Type B session.' });
      return;
    }

    try {
      let records = await getOrFetchScripMaster(session);
      if (!cachedScripMaster || cachedScripMaster.dateStr !== getIstDateStr()) {
        records = await getOrFetchScripMaster(session, true);
      }
      const underlying = findMStockOptionChainUnderlying(records, req.query);
      if (!underlying) {
        res.status(400).json({ ok: false, error: 'Select an NSE cash equity or index from the current MStock ScripMaster.' });
        return;
      }

      const optionMaster = await getMStockOptionChainMaster(session);
      const expiries: MStockOptionChainExpiry[] = parseMStockOptionChainExpiries(optionMaster, underlying.token);
      res.json({
        ok: true,
        source: 'MSTOCK_TYPEB_OPTION_CHAIN_MASTER',
        requestedAt: new Date().toISOString(),
        underlying: {
          token: underlying.token,
          symbol: underlying.symbol,
          name: underlying.name,
          exchange: underlying.exchange
        },
        expiries
      });
    } catch (error: any) {
      res.status(502).json({ ok: false, error: `MStock option expiry lookup failed: ${error?.message || 'Option master unavailable.'}` });
    }
  });

  app.post('/api/mstock/option-chain', requireAuthenticatedSession, async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    if (session.apiType !== 'typeb' || !session.accessToken) {
      res.status(503).json({ ok: false, error: 'Option Chain requires an authenticated MStock Type B session.' });
      return;
    }

    let chainRequest: ReturnType<typeof buildMStockOptionChainRequest>;
    const expiryEpoch = Number(req.body?.expiryEpoch);
    try {
      chainRequest = buildMStockOptionChainRequest(expiryEpoch, String(req.body?.underlying?.token || ''));
    } catch (error: any) {
      res.status(400).json({ ok: false, error: error?.message || 'Invalid option chain request.' });
      return;
    }

    try {
      let records = await getOrFetchScripMaster(session);
      if (!cachedScripMaster || cachedScripMaster.dateStr !== getIstDateStr()) {
        records = await getOrFetchScripMaster(session, true);
      }
      const underlying = findMStockOptionChainUnderlying(records, req.body?.underlying);
      if (!underlying) {
        res.status(400).json({ ok: false, error: 'The selected underlying is no longer present in the current NSE MStock ScripMaster. Search and select it again.' });
        return;
      }

      const optionMaster = await getMStockOptionChainMaster(session);
      const expiries = parseMStockOptionChainExpiries(optionMaster, underlying.token);
      const selectedExpiry = expiries.find(expiry => expiry.epoch === expiryEpoch);
      if (!selectedExpiry) {
        res.status(400).json({ ok: false, error: 'The selected expiry is not currently listed for this underlying by MStock.' });
        return;
      }

      const chainResponse = await httpsJsonRequest(
        chainRequest.method,
        `${MSTOCK_BASE_URL}${chainRequest.path}`,
        buildMStockAuthHeaders(session)
      );
      if (!chainResponse.ok || !isMStockSuccess(chainResponse.data)) {
        res.status(502).json({
          ok: false,
          providerHttpStatus: chainResponse.status,
          error: formatMStockError(chainResponse.data, `MStock option chain failed (HTTP ${chainResponse.status}).`)
        });
        return;
      }

      const chainData = chainResponse.data?.data?.data || chainResponse.data?.data || chainResponse.data;
      const contractModel = chainData?.contractModel;
      if (
        !contractModel ||
        String(contractModel.ultk ?? '') !== underlying.token ||
        Number(contractModel.exp) !== expiryEpoch ||
        !String(contractModel.sym || '').trim()
      ) {
        res.status(502).json({ ok: false, error: 'MStock returned an option chain that did not match the requested underlying and expiry.' });
        return;
      }

      const spotRequest = buildMStockTypeBQuoteRequest('LTP', 'NSE', [underlying.token]);
      const spotResponse = await callMStockTypeBApi(session, spotRequest);
      if (!spotResponse.ok || !isMStockSuccess(spotResponse.data)) {
        res.status(502).json({
          ok: false,
          providerHttpStatus: spotResponse.status,
          error: formatMStockError(spotResponse.data, `MStock spot quote failed (HTTP ${spotResponse.status}).`)
        });
        return;
      }
      const spotQuote = getMStockFetchedQuotes(spotResponse.data)
        .find(quote => getMStockQuoteToken(quote) === underlying.token);
      const spotPrice = spotQuote ? getMStockQuotePrice(spotQuote) : null;
      if (!spotPrice) {
        res.status(502).json({ ok: false, error: 'MStock returned no valid LTP for the selected underlying; the near-ATM chain cannot be centered.' });
        return;
      }

      const optionUnderlyingSymbol = String(contractModel.sym).trim();
      const preliminaryRows = selectMStockOptionChainRows(
        chainResponse.data,
        spotPrice,
        optionUnderlyingSymbol,
        records,
        [],
        selectedExpiry.date,
        21
      );
      if (preliminaryRows.length === 0) {
        res.status(404).json({ ok: false, error: 'MStock returned no matching NFO call/put contracts for this underlying and expiry.' });
        return;
      }

      const optionTokens = Array.from(new Set(preliminaryRows.flatMap(row => [row.call?.token, row.put?.token].filter((token): token is string => Boolean(token)))));
      let optionQuotes: any[] = [];
      let quoteError: string | null = null;
      let quoteHttpStatus: number | null = null;
      try {
        const quoteRequest = buildMStockTypeBQuoteRequest('OHLC', 'NFO', optionTokens);
        const quoteResponse = await callMStockTypeBApi(session, quoteRequest);
        quoteHttpStatus = quoteResponse.status;
        if (!quoteResponse.ok || !isMStockSuccess(quoteResponse.data)) {
          quoteError = formatMStockError(quoteResponse.data, `MStock option quote failed (HTTP ${quoteResponse.status}).`);
        } else {
          optionQuotes = getMStockFetchedQuotes(quoteResponse.data);
        }
      } catch (error: any) {
        quoteError = error?.message || 'MStock option quotes are unavailable.';
      }

      const rows = selectMStockOptionChainRows(
        chainResponse.data,
        spotPrice,
        optionUnderlyingSymbol,
        records,
        optionQuotes,
        selectedExpiry.date,
        21
      );
      res.json({
        ok: true,
        source: 'MSTOCK_TYPEB_OPTION_CHAIN',
        requestedAt: new Date().toISOString(),
        underlying: {
          token: underlying.token,
          symbol: underlying.symbol,
          name: underlying.name,
          exchange: underlying.exchange
        },
        expiry: selectedExpiry,
        spotPrice,
        strikeWindow: rows.length,
        providerHttpStatus: chainResponse.status,
        quoteHttpStatus,
        quoteError,
        request: { method: chainRequest.method, path: chainRequest.path },
        rows
      });
    } catch (error: any) {
      res.status(502).json({ ok: false, error: `Option chain request failed: ${error?.message || 'MStock data unavailable.'}` });
    }
  });

  app.post('/api/mstock/data-downloader/request', requireAuthenticatedSession, async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    if (session.apiType !== 'typeb' || !session.accessToken) {
      res.status(503).json({ ok: false, error: 'The data downloader requires an authenticated MStock Type B session.' });
      return;
    }

    const input = {
      operation: req.body?.operation,
      exchange: req.body?.exchange,
      instrumentToken: req.body?.instrumentToken,
      interval: req.body?.interval,
      fromDate: req.body?.fromDate,
      toDate: req.body?.toDate,
      quoteMode: req.body?.quoteMode
    } as MStockDataDownloadInput;
    const validationError = validateMStockDataDownloadInput(input, getIstDateStr());
    if (validationError) {
      res.status(400).json({ ok: false, error: validationError });
      return;
    }

    const symbol = String(req.body?.symbol || '').trim();
    const name = String(req.body?.name || '').trim();
    if (!symbol || symbol.length > 80 || name.length > 120) {
      res.status(400).json({ ok: false, error: 'Select an instrument from the MStock instrument search results.' });
      return;
    }

    try {
      let records = await getOrFetchScripMaster(session);
      if (!cachedScripMaster || cachedScripMaster.dateStr !== getIstDateStr()) {
        records = await getOrFetchScripMaster(session, true);
      }
      const instrument = records.find(record =>
        record.exchange === input.exchange &&
        record.token === input.instrumentToken &&
        record.symbol === symbol &&
        record.name === name
      );
      if (!instrument) {
        res.status(404).json({ ok: false, error: 'The selected instrument does not match the current MStock ScripMaster. Search and select it again.' });
        return;
      }

      const upstreamRequest = buildMStockDataDownloadRequest(input);
      const upstreamResponse = await httpsJsonRequest(
        upstreamRequest.method,
        `${MSTOCK_BASE_URL}${upstreamRequest.path}`,
        buildMStockAuthHeaders(session),
        upstreamRequest.parameters
      );
      const providerSucceeded = upstreamResponse.ok && isMStockSuccess(upstreamResponse.data);
      const requestedAt = new Date().toISOString();
      let previousCloseLookup: Record<string, unknown> | undefined;
      if (providerSucceeded && input.operation !== 'quote') {
        const lookupRange = getMStockPreviousCloseLookupRange(input, getIstDateStr());
        if (lookupRange) {
          const lookupInput: MStockDataDownloadInput = {
            operation: 'historical',
            exchange: input.exchange,
            instrumentToken: input.instrumentToken,
            interval: 'ONE_DAY',
            ...lookupRange
          };
          const lookupRequest = buildMStockDataDownloadRequest(lookupInput);
          let lookupResponse: any = null;
          let lookupError: string | null = null;
          try {
            lookupResponse = await httpsJsonRequest(
              lookupRequest.method,
              `${MSTOCK_BASE_URL}${lookupRequest.path}`,
              buildMStockAuthHeaders(session),
              lookupRequest.parameters
            );
            if (!lookupResponse.ok || !isMStockSuccess(lookupResponse.data)) {
              lookupError = String(
                lookupResponse.data?.message || lookupResponse.data?.error ||
                `MStock returned HTTP ${lookupResponse.status} for previous-close history.`
              );
            }
          } catch (error: any) {
            lookupError = error?.message || 'MStock previous-close history request failed.';
          }

          const dailyRows = [
            ...(lookupResponse?.ok && isMStockSuccess(lookupResponse.data)
              ? getMStockCandleRows(lookupResponse.data)
              : []),
            ...(input.operation === 'historical' && input.interval === 'ONE_DAY'
              ? getMStockCandleRows(upstreamResponse.data)
              : [])
          ];
          const byCandleDate = buildPreviousCloseByCandleDate(
            getMStockCandleRows(upstreamResponse.data),
            dailyRows
          );
          previousCloseLookup = {
            source: 'MStock Type B historical daily candles',
            requestedAt: new Date().toISOString(),
            request: {
              method: lookupRequest.method,
              path: lookupRequest.path,
              parameters: lookupRequest.parameters
            },
            providerHttpStatus: lookupResponse?.status ?? null,
            error: lookupError || (Object.values(byCandleDate).some(Boolean)
              ? null
              : 'No valid earlier MStock daily close was available for the returned candle dates.'),
            byCandleDate
          };
        }
      }
      const requestMetadata = {
        method: upstreamRequest.method,
        path: upstreamRequest.path,
        parameters: upstreamRequest.parameters
      };
      const providerError = String(
        upstreamResponse.data?.message || upstreamResponse.data?.error ||
        `MStock returned HTTP ${upstreamResponse.status}.`
      );
      const responseBody = {
        ok: providerSucceeded,
        operation: input.operation,
        source: 'MSTOCK_TYPEB_REST',
        requestedAt,
        instrument: {
          token: instrument.token,
          symbol: instrument.symbol,
          name: instrument.name,
          exchange: instrument.exchange,
          expiry: instrument.expiry,
          strike: instrument.strike,
          instrumentType: instrument.instrumentType
        },
        request: requestMetadata,
        providerHttpStatus: upstreamResponse.status,
        ...(previousCloseLookup ? { previousCloseLookup } : {}),
        ...(providerSucceeded
          ? { response: upstreamResponse.data }
          : { error: providerError, providerResponse: upstreamResponse.data })
      };

      res.status(providerSucceeded ? 200 : 502).json(responseBody);
    } catch (error: any) {
      res.status(502).json({
        ok: false,
        operation: input.operation,
        source: 'MSTOCK_TYPEB_REST',
        requestedAt: new Date().toISOString(),
        error: error?.message || 'MStock data request failed.'
      });
    }
  });

  app.post('/api/mstock/data-downloader/bulk-index', requireAuthenticatedSession, async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    if (session.apiType !== 'typeb' || !session.accessToken) {
      res.status(503).json({ ok: false, error: 'Bulk index downloader requires an authenticated MStock Type B session.' });
      return;
    }

    const todayStr = getIstDateStr();
    const rawKey = String(req.body?.indexKey || '').trim().toUpperCase() as MStockIndexBasketKey;
    const input: MStockBulkIndexDownloadInput = {
      indexKey: rawKey,
      operation: req.body?.operation,
      interval: req.body?.interval,
      fromDate: req.body?.fromDate,
      toDate: req.body?.toDate
    };
    const validationError = validateMStockBulkIndexDownloadInput(input, todayStr);
    if (validationError) {
      res.status(400).json({ ok: false, error: validationError });
      return;
    }

    const basket = MSTOCK_INDEX_BASKETS[input.indexKey];
    try {
      let records = await getOrFetchScripMaster(session);
      if (!cachedScripMaster || cachedScripMaster.dateStr !== todayStr) {
        records = await getOrFetchScripMaster(session, true);
      }

      type BulkStockResult = {
        symbol: string;
        scripSymbol: string | null;
        name: string | null;
        token: string | null;
        exchange: 'NSE';
        status: 'ok' | 'missing_token' | 'no_candles' | 'error';
        error: string | null;
        candleCount: number;
        firstTimestamp: string | null;
        lastTimestamp: string | null;
        candles: unknown[];
      };

      const symbols = [...basket.symbols];
      const results: BulkStockResult[] = new Array(symbols.length);
      let cursor = 0;
      const concurrency = input.operation === 'historical' ? 1 : 4;

      const runWorker = async () => {
        while (cursor < symbols.length) {
          const idx = cursor++;
          const symbol = symbols[idx];
          const instrument = findNseEquityScripRecord(records, symbol);
          if (!instrument || !/^\d{1,12}$/.test(instrument.token)) {
            results[idx] = {
              symbol,
              scripSymbol: null,
              name: null,
              token: null,
              exchange: 'NSE',
              status: 'missing_token',
              error: `NSE equity token for ${symbol} not found in MStock ScripMaster.`,
              candleCount: 0,
              firstTimestamp: null,
              lastTimestamp: null,
              candles: []
            };
            continue;
          }

          try {
            if (input.operation === 'intraday') {
              const fullSession = await fetchMStockTypeBFullSessionIntradayCandles(
                session,
                'NSE',
                instrument.token,
                todayStr,
                getDownloaderIntradayMaxAgeMs()
              );
              if (fullSession.error || fullSession.candles.length === 0) {
                results[idx] = {
                  symbol,
                  scripSymbol: instrument.symbol,
                  name: instrument.name || null,
                  token: instrument.token,
                  exchange: 'NSE',
                  status: fullSession.error && !fullSession.error.toLowerCase().includes('no ') ? 'error' : 'no_candles',
                  error: fullSession.error || `No current-date 1-minute candles returned for ${symbol}.`,
                  candleCount: 0,
                  firstTimestamp: null,
                  lastTimestamp: null,
                  candles: []
                };
                continue;
              }

              const rows = fullSession.candles.map(c => [`${todayStr} ${c.time}`, c.open, c.high, c.low, c.close, c.volume]);
              results[idx] = {
                symbol,
                scripSymbol: instrument.symbol,
                name: instrument.name || null,
                token: instrument.token,
                exchange: 'NSE',
                status: 'ok',
                error: null,
                candleCount: rows.length,
                firstTimestamp: String(rows[0]?.[0] || ''),
                lastTimestamp: String(rows[rows.length - 1]?.[0] || ''),
                candles: rows
              };
            } else {
              const upstreamRequest = buildMStockTypeBHistoricalRequest(
                'NSE',
                instrument.token,
                input.interval || 'ONE_MINUTE',
                String(input.fromDate),
                String(input.toDate)
              );
              const upstreamResponse = await retryMStockRateLimitedRequest(async () => {
                return httpsJsonRequest(
                  upstreamRequest.method,
                  `${MSTOCK_BASE_URL}${upstreamRequest.path}`,
                  buildMStockAuthHeaders(session),
                  upstreamRequest.parameters
                );
              });
              if (!upstreamResponse.ok || !isMStockSuccess(upstreamResponse.data)) {
                results[idx] = {
                  symbol,
                  scripSymbol: instrument.symbol,
                  name: instrument.name || null,
                  token: instrument.token,
                  exchange: 'NSE',
                  status: 'error',
                  error: upstreamResponse.status === 429
                    ? 'MStock rate limit persisted after automatic retries (HTTP 429). Please try this symbol again later.'
                    : String(
                      upstreamResponse.data?.message ||
                      upstreamResponse.data?.error ||
                      `MStock returned HTTP ${upstreamResponse.status}.`
                    ),
                  candleCount: 0,
                  firstTimestamp: null,
                  lastTimestamp: null,
                  candles: []
                };
                continue;
              }
              const rawRows = getMStockCandleRows(upstreamResponse.data);
              if (rawRows.length === 0) {
                const dataLabel = input.interval === 'ONE_DAY' ? 'daily OHLC' : 'historical 1-minute';
                results[idx] = {
                  symbol,
                  scripSymbol: instrument.symbol,
                  name: instrument.name || null,
                  token: instrument.token,
                  exchange: 'NSE',
                  status: 'no_candles',
                  error: `MStock returned 0 ${dataLabel} rows for ${symbol}.`,
                  candleCount: 0,
                  firstTimestamp: null,
                  lastTimestamp: null,
                  candles: []
                };
                continue;
              }
              const rows = rawRows.map(row => normalizeMStockBulkCandleRow(row, input.interval || 'ONE_MINUTE'));
              results[idx] = {
                symbol,
                scripSymbol: instrument.symbol,
                name: instrument.name || null,
                token: instrument.token,
                exchange: 'NSE',
                status: 'ok',
                error: null,
                candleCount: rows.length,
                firstTimestamp: String((rows[0] as any)?.[0] || ''),
                lastTimestamp: String((rows[rows.length - 1] as any)?.[0] || ''),
                candles: rows
              };
            }
          } catch (err: any) {
            results[idx] = {
              symbol,
              scripSymbol: instrument.symbol,
              name: instrument.name || null,
              token: instrument.token,
              exchange: 'NSE',
              status: 'error',
              error: err?.message || `Failed to download constituent data for ${symbol}.`,
              candleCount: 0,
              firstTimestamp: null,
              lastTimestamp: null,
              candles: []
            };
          }
        }
      };

      await Promise.all(Array.from({ length: Math.min(concurrency, symbols.length) }, () => runWorker()));

      const symbolsSucceeded = results.filter(r => r.status === 'ok').length;
      const totalCandles = results.reduce((sum, r) => sum + r.candleCount, 0);
      res.json({
        ok: symbolsSucceeded > 0,
        indexKey: basket.key,
        indexLabel: basket.label,
        operation: input.operation,
        interval: input.operation === 'intraday' ? 'ONE_MINUTE' : input.interval || 'ONE_MINUTE',
        fromDate: input.operation === 'historical' ? input.fromDate : todayStr,
        toDate: input.operation === 'historical' ? input.toDate : todayStr,
        source: input.operation === 'intraday'
          ? 'MSTOCK_TYPEB_FULL_SESSION_INTRADAY'
          : input.interval === 'ONE_DAY'
            ? 'MSTOCK_TYPEB_HISTORICAL_ONE_DAY'
            : 'MSTOCK_TYPEB_HISTORICAL_ONE_MINUTE',
        requestedAt: new Date().toISOString(),
        instrumentMasterDate: cachedScripMaster?.dateStr || null,
        symbolsRequested: results.length,
        symbolsSucceeded,
        symbolsFailed: results.length - symbolsSucceeded,
        totalCandles,
        stocks: results,
        ...(symbolsSucceeded === 0
          ? { error: `No constituent data was returned for any symbol in ${basket.label}.` }
          : {})
      });
    } catch (error: any) {
      res.status(502).json({
        ok: false,
        indexKey: basket.key,
        operation: input.operation,
        source: 'MSTOCK_TYPEB_REST',
        requestedAt: new Date().toISOString(),
        error: error?.message || `Bulk ${basket.label} constituent download failed.`
      });
    }
  });

  app.get('/api/mstock/data-downloader/bhavcopy/archives', requireLocalBhavcopyRequest, async (_req: Request, res: Response) => {
    try {
      const directoryFound = fs.existsSync(BHAVCOPY_DATA_DIR) && fs.statSync(BHAVCOPY_DATA_DIR).isDirectory();
      const archiveFiles = directoryFound
        ? fs.readdirSync(BHAVCOPY_DATA_DIR, { withFileTypes: true })
          .filter(entry => entry.isFile() && isValidBhavcopyArchiveName(entry.name))
          .map(entry => {
            const stat = fs.statSync(path.join(BHAVCOPY_DATA_DIR, entry.name));
            return { fileName: entry.name, sizeBytes: stat.size, modifiedAt: stat.mtime.toISOString() };
          })
          .sort((left, right) => left.fileName.localeCompare(right.fileName))
        : [];
      const listing = archiveFiles.length > 0
        ? await listBhavcopyArchiveMembers(archiveFiles.map(archive => archive.fileName))
        : { members: [], errors: [] };
      const membersByArchive = new Map<string, typeof listing.members>();
      const errorsByArchive = new Map<string, string[]>();
      for (const member of listing.members) {
        const members = membersByArchive.get(member.archive) || [];
        members.push(member);
        membersByArchive.set(member.archive, members);
      }
      for (const item of listing.errors) {
        const errors = errorsByArchive.get(item.archive) || [];
        errors.push(item.error);
        errorsByArchive.set(item.archive, errors);
      }
      const archives = archiveFiles.map(archive => ({
        ...archive,
        members: membersByArchive.get(archive.fileName) || [],
        errors: errorsByArchive.get(archive.fileName) || []
      }));
      res.json({ ok: true, directoryFound, targetTable: 'RAW_NSE_BSE_BHAVCOPY', archives });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not list local bhavcopy ZIP archives.' });
    }
  });

  app.post('/api/mstock/data-downloader/bhavcopy/import', requireLocalBhavcopyRequest, async (req: Request, res: Response) => {
    let requestedMembers: BhavcopyMemberSelection[];
    let archives: string[];
    try {
      const rawMembers = req.body?.members;
      requestedMembers = validateBhavcopyMemberSelection(
        rawMembers,
        Array.isArray(rawMembers) ? rawMembers as BhavcopyMemberSelection[] : []
      );
      archives = validateBhavcopyArchiveSelection([...new Set(requestedMembers.map(member => member.archive))]);
    } catch (error: any) {
      res.status(400).json({ ok: false, error: error?.message || 'Invalid bhavcopy member selection.' });
      return;
    }

    const apply = req.body?.apply === true;
    const reuseExtracted = req.body?.reuseExtracted === true;
    const confirmWeekendMembers = req.body?.confirmWeekendMembers === true;
    if (apply && bhavcopyApplyLock.isLocked()) {
      res.status(409).json({ ok: false, error: 'Another Bhavcopy OCI import is already running. Wait for it to finish before starting another apply job.' });
      return;
    }
    if (apply && !isOracleConfigured()) {
      const error = 'OCI Autonomous Database is not configured. Set ORACLE_DB_USER, ORACLE_DB_PASSWORD, and ORACLE_DB_DSN in .env.';
      logOciPersistenceToTerminal('BHAVCOPY_IMPORT_NOT_CONFIGURED', { archives, targetTable: 'RAW_NSE_BSE_BHAVCOPY', error }, 'ERROR');
      res.status(503).json({ ok: false, error, targetTable: 'RAW_NSE_BSE_BHAVCOPY' });
      return;
    }

    try {
      const availableArchives = fs.existsSync(BHAVCOPY_DATA_DIR)
        ? new Set(fs.readdirSync(BHAVCOPY_DATA_DIR, { withFileTypes: true })
          .filter(entry => entry.isFile() && isValidBhavcopyArchiveName(entry.name))
          .map(entry => entry.name))
        : new Set<string>();
      const missingArchives = archives.filter(archive => !availableArchives.has(archive));
      if (missingArchives.length > 0) {
        res.status(400).json({ ok: false, error: `Archive(s) are no longer available: ${missingArchives.join(', ')}` });
        return;
      }

      const listing = await listBhavcopyArchiveMembers(archives);
      const members = validateBhavcopyMemberSelection(requestedMembers, listing.members);
      const memberMetadata = new Map(listing.members.map(member => [`${member.archive}\0${member.member}`, member] as const));
      const selectedMembers = members.map(member => {
        const metadata = memberMetadata.get(`${member.archive}\0${member.member}`);
        if (!metadata) throw new Error(`Selected member ${member.archive}:${member.member} is no longer available.`);
        return { ...member, tradeDate: metadata.tradeDate, dataset: metadata.dataset };
      });
      const weekendDates = getWeekendBhavcopyDates(selectedMembers);
      if (apply && weekendDates.length > 0 && !confirmWeekendMembers) {
        res.status(400).json({
          ok: false,
          error: `Weekend-dated Bhavcopy files require explicit confirmation before OCI loading: ${weekendDates.join(', ')}. Confirm that these are official special-session files and retry.`
        });
        return;
      }
      const jobId = crypto.randomUUID();
      if (apply && !bhavcopyApplyLock.acquire(jobId)) {
        res.status(409).json({ ok: false, error: 'Another Bhavcopy OCI import is already running. Wait for it to finish before starting another apply job.' });
        return;
      }
      let job;
      try {
        job = bhavcopyJobRegistry.create(jobId, selectedMembers, apply);
      } catch (error: any) {
        bhavcopyApplyLock.release(jobId);
        res.status(503).json({ ok: false, error: error?.message || 'Bhavcopy job registry is unavailable.' });
        return;
      }
      res.status(202).json({
        ok: true,
        jobId,
        state: job.state,
        targetTable: job.targetTable,
        totalCount: job.totalCount
      });
      setImmediate(() => startBhavcopyBackgroundJob(jobId, selectedMembers, apply, reuseExtracted, confirmWeekendMembers));
    } catch (error: any) {
      const executableMissing = error?.code === 'ENOENT';
      const message = executableMissing
        ? 'Python was not found. Install Python and set PYTHON_EXECUTABLE on the server if the command is not named python.'
        : error?.message || 'Bhavcopy member selection could not be revalidated.';
      logOciPersistenceToTerminal(apply ? 'BHAVCOPY_IMPORT_FAILED' : 'BHAVCOPY_VALIDATION_FAILED', {
        archives,
        targetTable: 'RAW_NSE_BSE_BHAVCOPY',
        mode: apply ? 'apply' : 'dry-run',
        error: message
      }, 'ERROR');
      res.status(executableMissing ? 503 : 422).json({
        ok: false,
        apply,
        targetTable: 'RAW_NSE_BSE_BHAVCOPY',
        archives,
        error: message
      });
    }
  });

  app.get('/api/mstock/data-downloader/bhavcopy/jobs/:jobId', requireLocalBhavcopyRequest, (req: Request, res: Response) => {
    const jobId = typeof req.params.jobId === 'string' ? req.params.jobId : '';
    const job = bhavcopyJobRegistry.get(jobId);
    if (!job) {
      res.status(404).json({ ok: false, error: 'Bhavcopy job was not found or has expired.' });
      return;
    }
    res.json({ ok: true, ...job });
  });

  app.post('/api/mstock/data-downloader/persist', requireAuthenticatedSession, async (req: Request, res: Response) => {
    if (!isOracleConfigured()) {
      const error = 'OCI Autonomous Database is not configured. Set ORACLE_DB_USER, ORACLE_DB_PASSWORD, and ORACLE_DB_DSN in .env.';
      appLogger.log('OCI_PERSISTENCE', 'MSTOCK_BULK_PERSISTENCE_NOT_CONFIGURED', { indexKey: req.body?.indexKey, error }, 'ERROR');
      logOciPersistenceToTerminal('MSTOCK_BULK_PERSISTENCE_NOT_CONFIGURED', { indexKey: req.body?.indexKey, error }, 'ERROR');
      res.status(503).json({
        ok: false,
        error
      });
      return;
    }

    try {
      const { stocks, indexKey, source, operation } = req.body;
      const interval = req.body?.interval === undefined ? 'ONE_MINUTE' : req.body.interval;
      if ((interval !== 'ONE_MINUTE' && interval !== 'ONE_DAY') || (operation === 'intraday' && interval !== 'ONE_MINUTE')) {
        res.status(400).json({ ok: false, error: 'Choose a supported bulk candle interval.' });
        return;
      }
      if (!Array.isArray(stocks) || stocks.length === 0) {
        res.status(400).json({ ok: false, error: 'No stock candle data provided for persistence.' });
        return;
      }

      const oracleDb = getOracleLakehouseDb();
      await oracleDb.ensureRawTables();

      const startedAtUtc = new Date().toISOString();
      const batchKey = String(indexKey || 'INDEX').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 12) || 'INDEX';
      const batchId = `BULK_${batchKey}_${crypto.randomBytes(16).toString('hex')}`;
      const targetTable = getMStockBulkPersistenceTable(interval);
      let rowsAffected = 0;
      let symbolsStored = 0;
      const errors: string[] = [];

      for (const stock of stocks) {
        if (stock.status !== 'ok' || !Array.isArray(stock.candles) || stock.candles.length === 0) continue;
        try {
          const written = interval === 'ONE_DAY'
            ? (await oracleDb.upsertRawOhlc({
              exchange: stock.exchange || 'NSE',
              token: String(stock.token || '0'),
              tradingSymbol: stock.scripSymbol || `${stock.symbol}-EQ`,
              underlyingSymbol: stock.symbol,
              dataSource: source || 'MSTOCK_DOWNLOADER',
              rows: stock.candles,
              lotSize: stock.lotSize || 1,
              batchId
            })).rowsWritten
            : (await oracleDb.upsertRawCandles({
              exchange: stock.exchange || 'NSE',
              token: String(stock.token || '0'),
              tradingSymbol: stock.scripSymbol || `${stock.symbol}-EQ`,
              underlyingSymbol: stock.symbol,
              timeframe: '1M',
              dataSource: source || 'MSTOCK_DOWNLOADER',
              candles: stock.candles,
              lotSize: stock.lotSize || 1,
              batchId
            })).candlesWritten;
          rowsAffected += written;
          if (written > 0) symbolsStored++;
        } catch (err: any) {
          errors.push(`${stock.symbol}: ${err?.message || `OCI ${targetTable} ingestion failed`}`);
        }
      }

      let rowsVerified = 0;
      let schemaName: string | null = null;
      try {
        const verification = await oracleDb.verifyRawBatch(targetTable, batchId);
        rowsVerified = verification.rows;
        schemaName = verification.schemaName;
      } catch (err: any) {
        errors.push(`Batch verification: ${err?.message || 'OCI could not verify the persisted rows.'}`);
      }

      const status = getMStockBulkPersistenceStatus(rowsAffected, rowsVerified, errors.length);
      const ok = status === 'SUCCESS';
      const errorMessage = ok
        ? undefined
        : status === 'FAILED'
          ? `No OCI rows were confirmed for batch ${batchId} in ${schemaName || 'the configured OCI schema'}.${rowsAffected > 0 ? ` Oracle reported ${rowsAffected} affected rows, but the batch query found ${rowsVerified}.` : ' No valid rows were written for this request.'}${errors.length ? ` ${errors.slice(0, 5).join('; ')}` : ''}`
          : `Partial OCI persistence: ${rowsVerified} of ${rowsAffected} affected rows were confirmed for batch ${batchId} in ${schemaName || 'the configured OCI schema'}.${errors.length ? ` ${errors.slice(0, 5).join('; ')}` : ''}`;

      let auditError: string | null = null;
      try {
        await oracleDb.recordRawIngestionRun({
          tradeDate: getIstDateStr(),
          dataSource: source || 'MSTOCK_DOWNLOADER',
          runType: operation === 'intraday' ? 'BULK_INTRA_PERSIST' : interval === 'ONE_DAY' ? 'BULK_DAILY_OHLC_PERSIST' : 'BULK_HIST_PERSIST',
          targetTable,
          status,
          instrumentsCount: symbolsStored,
          rowsWritten: rowsVerified,
          startedAtUtc,
          details: {
            batchId,
            indexKey,
            interval,
            symbolsStored,
            rowsAffected,
            rowsVerified,
            schemaName,
            errorSample: errors.slice(0, 10)
          }
        });
      } catch (err: any) {
        auditError = err?.message || 'OCI ingestion audit record could not be saved.';
      }

      appLogger.log('OCI_PERSISTENCE', 'MSTOCK_BULK_PERSISTENCE_RESULT', {
        indexKey,
        interval,
        targetTable,
        batchId,
        status,
        symbolsStored,
        rowsAffected,
        rowsVerified,
        schemaName,
        errors: errors.slice(0, 10),
        auditError
      }, ok ? 'INFO' : 'ERROR');
      logOciPersistenceToTerminal('MSTOCK_BULK_PERSISTENCE_RESULT', {
        indexKey,
        interval,
        targetTable,
        batchId,
        status,
        symbolsStored,
        rowsAffected,
        rowsVerified,
        schemaName,
        errors: errors.slice(0, 10),
        auditError
      }, status === 'FAILED' ? 'ERROR' : status === 'PARTIAL' ? 'WARN' : 'INFO');

      res.json({
        ok,
        status,
        targetTable,
        batchId,
        symbolsStored,
        rowsAffected,
        rowsWritten: rowsVerified,
        schemaName,
        errors,
        ...(errorMessage ? { error: errorMessage } : {}),
        ...(auditError ? { auditError } : {})
      });
    } catch (err: any) {
      appLogger.log('OCI_PERSISTENCE', 'MSTOCK_BULK_PERSISTENCE_FAILED', {
        indexKey: req.body?.indexKey,
        interval: req.body?.interval,
        error: err?.message || 'OCI raw persistence failed.'
      }, 'ERROR');
      logOciPersistenceToTerminal('MSTOCK_BULK_PERSISTENCE_FAILED', {
        indexKey: req.body?.indexKey,
        interval: req.body?.interval,
        error: err?.message || 'OCI raw persistence failed.'
      }, 'ERROR');
      res.status(500).json({ ok: false, error: err?.message || 'OCI raw persistence failed.' });
    }
  });

  app.post('/api/mstock/data-downloader/persist-single', requireAuthenticatedSession, async (req: Request, res: Response) => {
    if (!isOracleConfigured()) {
      res.status(503).json({
        ok: false,
        error: 'OCI Autonomous Database is not configured. Set ORACLE_DB_USER, ORACLE_DB_PASSWORD, and ORACLE_DB_DSN in .env.'
      });
      return;
    }

    try {
      const { operation, instrument, interval, response, source } = req.body || {};
      if (!instrument?.token || !instrument?.symbol) {
        res.status(400).json({ ok: false, error: 'Missing instrument metadata (token, symbol).' });
        return;
      }

      const oracleDb = getOracleLakehouseDb();
      await oracleDb.ensureRawTables();

      const startedAtUtc = new Date().toISOString();
      const dataSource = String(source || 'MSTOCK_DOWNLOADER').slice(0, 32);

      if (operation === 'quote') {
        const fetched = Array.isArray(response?.data?.fetched) ? response.data.fetched : [];
        const q = fetched[0] || {};
        const ohlc = q.ohlc || {};
        const { quoteId } = await oracleDb.insertRawQuote({
          exchange: instrument.exchange || 'NSE',
          token: String(instrument.token),
          tradingSymbol: String(instrument.symbol),
          quoteMode: q.ohlc ? 'OHLC' : 'LTP',
          ltp: q.last_price ?? q.ltp ?? null,
          open: ohlc.open ?? null,
          high: ohlc.high ?? null,
          low: ohlc.low ?? null,
          close: ohlc.close ?? null,
          volume: q.volume ?? 0,
          quoteTsIst: q.last_trade_time || null,
          rawPayload: response,
          dataSource
        });

        await oracleDb.recordRawIngestionRun({
          tradeDate: getIstDateStr(),
          dataSource,
          runType: 'SINGLE_QUOTE_PERSIST',
          targetTable: 'RAW_MSTOCK_QUOTES',
          status: 'SUCCESS',
          instrumentsCount: 1,
          rowsWritten: 1,
          startedAtUtc,
          details: { quoteId, symbol: instrument.symbol, exchange: instrument.exchange }
        });

        res.json({
          ok: true,
          targetTable: 'RAW_MSTOCK_QUOTES',
          rowsWritten: 1,
          quoteId
        });
        return;
      }

      const data = response?.data;
      const rawCandles = Array.isArray(data?.candles)
        ? data.candles
        : Array.isArray(data) && data.every(Array.isArray)
        ? data
        : [];
      if (rawCandles.length === 0) {
        res.status(400).json({ ok: false, error: 'No candle rows found in MStock response to persist.' });
        return;
      }

      const tfMap: Record<string, string> = {
        ONE_MINUTE: '1M',
        THREE_MINUTE: '3M',
        FIVE_MINUTE: '5M',
        TEN_MINUTE: '10M',
        FIFTEEN_MINUTE: '15M',
        THIRTY_MINUTE: '30M',
        ONE_HOUR: '1H',
        ONE_DAY: '1D'
      };
      const tf = tfMap[String(interval || '').toUpperCase()] || String(interval || '1M').slice(0, 16);
      const batchId = `SINGLE_${instrument.symbol}_${Date.now()}`;

      const dbRes = await oracleDb.upsertRawCandles({
        exchange: instrument.exchange || 'NSE',
        token: String(instrument.token),
        tradingSymbol: String(instrument.symbol),
        underlyingSymbol: String(instrument.name || instrument.symbol).replace(/-EQ$/i, ''),
        timeframe: tf,
        dataSource,
        candles: rawCandles,
        lotSize: Number(instrument.lotSize || 1),
        batchId
      });

      await oracleDb.recordRawIngestionRun({
        tradeDate: getIstDateStr(),
        dataSource,
        runType: 'SINGLE_CANDLE_PERSIST',
        targetTable: 'RAW_MSTOCK_CANDLES',
        status: 'SUCCESS',
        instrumentsCount: 1,
        rowsWritten: dbRes.candlesWritten,
        startedAtUtc,
        details: { batchId, symbol: instrument.symbol, timeframe: tf }
      });

      res.json({
        ok: true,
        targetTable: 'RAW_MSTOCK_CANDLES',
        batchId,
        rowsWritten: dbRes.candlesWritten
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Single instrument OCI persistence failed.' });
    }
  });

  // POST /api/oci/candles/ingest-daily - Ingest daily OHLC data into candles table
  // Supports two input formats:
  // 1. CSV format: { rows: [{ symbol, token?, timestamp (DD-MM-YYYY HH:MM or ISO), open, high, low, close, volume }] }
  // 2. MStock API response format: { symbol, token?, candles: [[timestamp, open, high, low, close, volume], ...] }
  // Maps symbols to instrument_id via instruments table
  app.post('/api/oci/candles/ingest-daily', requireAuthenticatedSession, async (req: Request, res: Response) => {
    if (!process.env.ORACLE_DB_DSN) {
      res.status(503).json({ ok: false, error: 'OCI not configured.' });
      return;
    }
    const session: MStockSession = (req as any).mstockSession;
    if (session.apiType !== 'typeb' || !session.accessToken) {
      res.status(503).json({ ok: false, error: 'Requires MStock Type B session.' });
      return;
    }

    const exchange = String(req.body?.exchange || 'NSE').toUpperCase();
    let rows: Array<{
      symbol: string;
      token?: string;
      timestamp: string;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
    }> = [];

    // Format 1: CSV-style rows array
    if (Array.isArray(req.body?.rows)) {
      rows = req.body.rows;
    }
    // Format 2: MStock API response - candles array per symbol
    else if (req.body?.candles && typeof req.body.candles === 'object') {
      const symbol = String(req.body.symbol || '').toUpperCase();
      const token = String(req.body.token || '');
      if (!symbol) {
        res.status(400).json({ ok: false, error: 'symbol required when using MStock candles format' });
        return;
      }
      const candleArrays = req.body.candles as any[];
      if (!Array.isArray(candleArrays)) {
        res.status(400).json({ ok: false, error: 'candles must be an array of [timestamp, open, high, low, close, volume]' });
        return;
      }
      rows = candleArrays.map(c => ({
        symbol,
        token,
        timestamp: c[0],
        open: Number(c[1]),
        high: Number(c[2]),
        low: Number(c[3]),
        close: Number(c[4]),
        volume: Number(c[5] || 0)
      }));
    } else {
      res.status(400).json({ ok: false, error: 'Provide either "rows" array (CSV format) or "candles" array (MStock format) with "symbol"' });
      return;
    }

    if (!rows.length) {
      res.status(400).json({ ok: false, error: 'No valid rows to ingest' });
      return;
    }

    try {
      const oracleDb = getOracleLakehouseDb();

      // Build symbol -> instrument_id map from instruments table
      const symbols = [...new Set(rows.map(r => r.symbol.toUpperCase()))];
      const placeholders = symbols.map((_, i) => `:s${i}`).join(',');
      const symbolBinds: Record<string, any> = {};
      symbols.forEach((s, i) => { symbolBinds[`s${i}`] = s; });

      const instrumentMap = new Map<string, number>();
      await oracleDb.withConnection(async conn => {
        const sql = `SELECT instrument_id, symbol FROM instruments WHERE exchange = :exch AND symbol IN (${placeholders})`;
        const result = await conn.execute(sql, { exch: exchange, ...symbolBinds }, { outFormat: oracleDb.oracledb.OUT_FORMAT_OBJECT });
        (result.rows as any[]).forEach(r => instrumentMap.set(String(r.SYMBOL).toUpperCase(), Number(r.INSTRUMENT_ID)));
      });

      const missingSymbols = symbols.filter(s => !instrumentMap.has(s.toUpperCase()));
      if (missingSymbols.length > 0) {
        res.status(400).json({ ok: false, error: `Symbols not found in instruments table: ${missingSymbols.join(', ')}. Run /api/oci/instruments/refresh first.` });
        return;
      }

      // Parse timestamps - support MStock ISO format and CSV DD-MM-YYYY HH:MM format
      function parseTimestamp(ts: string): Date {
        // MStock format: "2026-12-01T09:15:00+05:30" or "2026-12-01T09:15:00Z"
        if (ts.includes('T') || ts.includes('Z') || (ts.match(/-/g) || []).length === 2 && ts.includes(':')) {
          return new Date(ts);
        }
        // CSV format: "01-12-2026 09:15" or "01-12-2026"
        const parts = ts.split(' ');
        const datePart = parts[0];
        const timePart = parts[1] || '09:15';
        const [dd, mm, yyyy] = datePart.split('-').map(Number);
        const [hh, min] = timePart.split(':').map(Number);
        return new Date(yyyy, mm - 1, dd, hh || 9, min || 15);
      }

      // Prepare candle inputs
      const candleInputs = rows.map(r => {
        const instId = instrumentMap.get(r.symbol.toUpperCase())!;
        const ts = parseTimestamp(r.timestamp);
        return {
          instrumentId: instId,
          timeframe: '1d' as const,
          openPrice: r.open,
          highPrice: r.high,
          lowPrice: r.low,
          closePrice: r.close,
          volume: r.volume,
          vwap: undefined,
          oi: undefined,
          oiChange: undefined,
          timestamp: ts,
          isComplete: true,
          source: 'CSV_IMPORT'
        };
      });

      const upserted = await oracleDb.upsertCandlesNew(candleInputs);
      res.json({ ok: true, upserted, processed: rows.length, exchange });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to ingest daily candles.' });
    }
  });

  // Active NFO ScripMaster Lot Sizes for all constituent stocks (auto-serves today's or latest daily disk snapshot)
  app.get('/api/mstock/lot-sizes', async (req: Request, res: Response) => {
    const session = extractSession(req);
    try {
      const avail = await getAvailableScripMasterRecords(session);
      if (avail.records.length === 0) {
        res.json({
          ok: true,
          available: false,
          source: 'NONE',
          dateStr: null,
          isToday: false,
          fetchedAt: null,
          count: 0,
          lotSizes: {}
        });
        return;
      }
      const lotSizes = resolveAllNiftyLotSizesFromScripMaster(avail.records, NIFTY_50_SYMBOLS);
      res.json({
        ok: true,
        available: true,
        source: avail.source,
        dateStr: avail.dateStr,
        isToday: avail.isToday,
        fetchedAt: avail.fetchedAt,
        count: Object.keys(lotSizes).length,
        lotSizes
      });
    } catch (err: any) {
      res.status(502).json({
        ok: false,
        error: `Failed to fetch ScripMaster lot sizes: ${err?.message || 'Error'}`
      });
    }
  });

  // Force re-download and save today's MStock ScripMaster snapshot to disk
  app.post('/api/mstock/scripmaster/refresh', requireAuthenticatedSession, async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    try {
      const records = await getOrFetchScripMaster(session, true);
      const lotSizes = resolveAllNiftyLotSizesFromScripMaster(records, NIFTY_50_SYMBOLS);
      res.json({
        ok: true,
        source: 'MSTOCK_LIVE',
        dateStr: cachedScripMaster?.dateStr || getIstDateStr(),
        isToday: true,
        fetchedAt: cachedScripMaster?.fetchedAt || Date.now(),
        recordCount: records.length,
        lotCount: Object.keys(lotSizes).length,
        lotSizes
      });
    } catch (err: any) {
      res.status(502).json({
        ok: false,
        error: `Failed to refresh daily ScripMaster: ${err?.message || 'Error'}`
      });
    }
  });

  // Real MStock-backed Nifty Top Gainer PE Backtest across custom date ranges (requires active MStock session)
  app.post('/api/mstock/pe-backtest', requireAuthenticatedSession, async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    const startDate = String(req.body?.startDate || '').trim();
    const endDate = String(req.body?.endDate || '').trim();
    const initialCapital = Number(req.body?.initialCapital || 100000);
    const activeWait = Math.max(5, Math.min(45, Number(req.body?.waitMinutes || 15)));
    const targetProfitPct = Math.max(0, Math.min(500, Number(req.body?.targetProfitPct ?? 10)));
    const openingDropThresholdPct = req.body?.openingDropThresholdPct === undefined
      ? DEFAULT_OPENING_DROP_THRESHOLD_PCT
      : Number(req.body.openingDropThresholdPct);
    const entryStartTime = String(req.body?.entryStartTime || DEFAULT_ENTRY_START);
    const entryEndTime = String(req.body?.entryEndTime || DEFAULT_ENTRY_END);
    const waitWindows: number[] | null = Array.isArray(req.body?.waitWindows) && req.body.waitWindows.length > 0
      ? req.body.waitWindows.map((w: any) => Math.max(5, Math.min(45, Number(w))))
      : null;
    const selectedRanks: number[] = Array.isArray(req.body?.selectedRanks) && req.body.selectedRanks.length > 0
      ? req.body.selectedRanks.map((r: any) => Number(r)).filter((r: number) => r >= 1 && r <= 4)
      : [1];
    const selectedTimingMode = String(req.body?.selectedTimingMode || 'custom') as 'custom' | '15m' | '30m' | '45m';
    const universeInfo = resolveUniverseSymbols(req.body?.universe);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      res.status(400).json({ ok: false, error: 'Valid YYYY-MM-DD startDate and endDate are required.' });
      return;
    }
    if (startDate > endDate || !isValidEntryTimeWindow(entryStartTime, entryEndTime)) {
      res.status(400).json({ ok: false, error: 'Choose a valid date range and an IST entry window from 09:15 to 15:30, with End later than Start.' });
      return;
    }
    if (!isValidOpeningDropThresholdPct(openingDropThresholdPct)) {
      res.status(400).json({ ok: false, error: 'Opening-drop threshold must be between 0.01% and 5.00%.' });
      return;
    }

    const formatTimeWithSeconds = (hhmm: string) => `${hhmm}:00`;
    const ranksLabel = selectedRanks.map(r => `#${r}`).join(', ');

    const extractHHMM = (rawTime: string): string => {
      const m = String(rawTime).match(/(\d{2}:\d{2})/);
      return m ? m[1] : '';
    };

    const pickCandleAtOrAfter = (candles: Array<{ time: string; open: number; high: number; low: number; close: number }>, hhmm: string) => {
      return candles.find(c => extractHHMM(c.time) === hhmm) || null;
    };

    const fetchHistoricalCandlesForDate = async (
      exchange: string,
      token: string,
      dateStr: string,
      interval: 'ONE_MINUTE' | 'ONE_DAY' = 'ONE_MINUTE',
      fromOverride?: string
    ): Promise<Array<{ time: string; open: number; high: number; low: number; close: number; volume: number }>> => {
      const cacheKeyDate = interval === 'ONE_DAY' ? `${dateStr}_1D` : dateStr;
      const istNow = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
      const todayStr = istNow.toISOString().split('T')[0];
      const fromPart = fromOverride || dateStr;

      const isValidRange = (list: any[]) => {
        if (!Array.isArray(list) || list.length === 0) return false;
        return list.some(c => {
          const candleDate = getMStockCandleIstDate(c?.[0]);
          const open = Number(c?.[1]);
          const high = Number(c?.[2]);
          const low = Number(c?.[3]);
          const close = Number(c?.[4]);
          const volume = Number(c?.[5] || 0);
          const validOhlc = [open, high, low, close, volume].every(Number.isFinite) &&
            open > 0 && high >= Math.max(open, close, low) && low <= Math.min(open, close) && close > 0 && volume >= 0;
          return validOhlc && candleDate !== null && (interval === 'ONE_DAY'
            ? candleDate >= fromPart && candleDate <= dateStr
            : candleDate === dateStr);
        });
      };

      const filterValidDateRows = (list: any[]) => list.filter(c => {
        const candleDate = getMStockCandleIstDate(c?.[0]);
        const open = Number(c?.[1]);
        const high = Number(c?.[2]);
        const low = Number(c?.[3]);
        const close = Number(c?.[4]);
        const volume = Number(c?.[5] || 0);
        const validOhlc = [open, high, low, close, volume].every(Number.isFinite) &&
          open > 0 && high >= Math.max(open, close, low) && low <= Math.min(open, close) && close > 0 && volume >= 0;
        return validOhlc && candleDate !== null && (interval === 'ONE_DAY'
          ? candleDate >= fromPart && candleDate <= dateStr
          : candleDate === dateStr);
      });

      if (dateStr < todayStr) {
        const cached = readCachedCandles(exchange, token, cacheKeyDate);
        if (cached && isValidRange(cached)) {
          return filterValidDateRows(cached)
            .map((c: any) => ({
              time: String(c[0]),
              open: Number(c[1]),
              high: Number(c[2]),
              low: Number(c[3]),
              close: Number(c[4]),
              volume: Number(c[5] || 0)
            }))
            .sort((a, b) => a.time.localeCompare(b.time));
        }
      }

      const [yyyy, mm, dd] = dateStr.split('-');
      const ddMmYyyy = `${dd}-${mm}-${yyyy}`;
      const [fy, fm, fd] = fromPart.split('-');
      const fromDdMmYyyy = `${fd}-${fm}-${fy}`;

      let rawList: any[] = [];
      if (session.apiType === 'typea') {
        const typeAInt = interval === 'ONE_DAY' ? 'day' : 'minute';
        const url = `${MSTOCK_BASE_URL}/openapi/typea/instruments/historical/${exchange}/${token}/${typeAInt}?from=${fromPart}&to=${dateStr}`;
        const reqHeaders = buildMStockAuthHeaders(session);
        const resp = await httpsJsonRequest('GET', url, reqHeaders);
        const json: any = resp.data;
        if (resp.ok) {
          rawList = Array.isArray(json?.data?.candles) ? json.data.candles : Array.isArray(json?.data) ? json.data : [];
        }
      } else {
        if (dateStr === todayStr && interval === 'ONE_MINUTE') {
          const fullSession = await fetchMStockTypeBFullSessionIntradayCandles(
            session,
            exchange,
            token,
            dateStr
          ).catch(() => null);
          if (fullSession && !fullSession.error && fullSession.candles.length > 0) {
            rawList = fullSession.candles.map(c => [`${dateStr} ${c.time}`, c.open, c.high, c.low, c.close, c.volume]);
          }
        }
        if (rawList.length === 0) {
          const histResp = await callMStockTypeBApi(
            session,
            buildMStockTypeBHistoricalRequest(
              exchange,
              token,
              interval as 'ONE_DAY' | 'ONE_MINUTE',
              interval === 'ONE_DAY' ? fromPart : dateStr,
              dateStr
            )
          ).catch(() => null);
          const j = histResp?.data;
          const candidate1 = Array.isArray(j?.data?.candles) ? j.data.candles : Array.isArray(j?.data) ? j.data : [];
          if (isValidRange(candidate1)) {
            rawList = candidate1;
          }
        }
      }

      rawList = filterValidDateRows(rawList);
      if (isValidRange(rawList)) {
        if (dateStr < todayStr) {
          writeCachedCandles(exchange, token, cacheKeyDate, rawList);
        }
        if (isOracleConfigured()) {
          void getOracleLakehouseDb()
            .upsertRawCandles({
              exchange,
              token,
              tradingSymbol: token,
              timeframe: interval === 'ONE_DAY' ? '1D' : '1M',
              dataSource: 'MSTOCK',
              candles: rawList
            })
            .catch(() => {});
        }
      }

      if (dateStr === todayStr && interval === 'ONE_MINUTE') {
        const validation = validateMStockIntradayCandles(rawList, dateStr, Date.now());
        if (validation.error) return [];
        return validation.candles.map(candle => ({
          time: `${dateStr} ${candle.time}`,
          open: candle.open,
          high: candle.high,
          low: candle.low,
          close: candle.close,
          volume: candle.volume
        }));
      }

      return rawList
        .map((c: any[]) => ({
          time: String(c[0]),
          open: Number(c[1]),
          high: Number(c[2]),
          low: Number(c[3]),
          close: Number(c[4]),
          volume: Number(c[5] || 0)
        }))
        .sort((a, b) => a.time.localeCompare(b.time));
    };

    try {
      const scrip = await getOrFetchScripMaster(session);
      const tokenToSym = new Map<string, string>();
      const symToToken = new Map<string, string>();
      for (const sym of universeInfo.symbols) {
        const found = findEquityScripRecord(scrip, sym);
        if (found?.token) {
          tokenToSym.set(found.token, sym);
          symToToken.set(sym, found.token);
        }
      }

      const istNow = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
      const todayStr = istNow.toISOString().split('T')[0];

      const start = new Date(startDate);
      const end = new Date(endDate);
      const dateList: string[] = [];
      const cur = new Date(start);
      while (cur <= end && dateList.length < 31) {
        const dow = cur.getDay();
        if (dow !== 0 && dow !== 6) {
          dateList.push(cur.toISOString().split('T')[0]);
        }
        cur.setDate(cur.getDate() + 1);
      }

      const trades: any[] = [];
      const matrixRuns: any[] = [];
      const missingDates: string[] = [];
      let tradeCounter = 1;

      const dailyCandlesBySym = new Map<string, Array<{ time: string; open: number; high: number; low: number; close: number; volume: number }>>();
      const dailyDates = dateList.filter(d => d <= todayStr);
      if (dailyDates.length > 0) {
        const rangeLookbackDate = new Date(dailyDates[0]);
        rangeLookbackDate.setDate(rangeLookbackDate.getDate() - 10);
        const rangeLookbackStr = rangeLookbackDate.toISOString().split('T')[0];
        const rangeEndStr = dailyDates[dailyDates.length - 1];

        const syms = Array.from(symToToken.entries());
        for (let i = 0; i < syms.length; i += 5) {
          const batch = syms.slice(i, i + 5);
          await Promise.all(
            batch.map(async ([sym, tok]) => {
              let daily = await fetchHistoricalCandlesForDate('NSE', tok, rangeEndStr, 'ONE_DAY', rangeLookbackStr).catch(() => []);
              if (daily.length === 0) {
                await new Promise(r => setTimeout(r, 350));
                daily = await fetchHistoricalCandlesForDate('NSE', tok, rangeEndStr, 'ONE_DAY', rangeLookbackStr).catch(() => []);
              }
              if (daily.length > 0) {
                dailyCandlesBySym.set(sym, daily);
              }
            })
          );
          if (i + 5 < syms.length) {
            await new Promise(r => setTimeout(r, 120));
          }
        }
      }

      for (const dayStr of dateList) {
        if (dayStr > todayStr) {
          missingDates.push(`${dayStr} (future date)`);
          continue;
        }

        const ranked: Array<{ symbol: string; token: string; open: number; prevClose: number; gapPct: number }> = [];

        // Rank exclusively from date-stamped daily candles, including for the current session.
        for (const [sym, tok] of symToToken.entries()) {
          const daily = dailyCandlesBySym.get(sym) || [];
          const idx = daily.findIndex(c => getMStockCandleIstDate(c.time) === dayStr);
          if (idx >= 1) {
            const open = daily[idx].open;
            const prevClose = daily[idx - 1].close;
            if (open > 0 && prevClose > 0) {
              ranked.push({
                symbol: sym,
                token: tok,
                open,
                prevClose,
                gapPct: Math.round(((open - prevClose) / prevClose) * 10000) / 100
              });
            }
          }
        }

        if (ranked.length === 0) {
          missingDates.push(`${dayStr} (no MStock OHLC/historical bars)`);
          continue;
        }

        ranked.sort((a, b) => b.gapPct - a.gapPct);

        for (const rankNum of selectedRanks) {
          const picked = ranked[rankNum - 1];
          if (!picked) continue;

          const spotCandles = await fetchHistoricalCandlesForDate('NSE', picked.token, dayStr, 'ONE_MINUTE').catch(() => []);
          const openingSpotCandle = spotCandles.find(candle => extractHHMM(candle.time) === '09:15');
          if (!openingSpotCandle) {
            missingDates.push(`${dayStr} (${picked.symbol} 09:15 spot candle unavailable; cannot verify the ${openingDropThresholdPct.toFixed(2)}% opening-drop trigger)`);
            continue;
          }
          const openingDropPct = getOpeningDropPct(openingSpotCandle.open, openingSpotCandle.low);
          if (!isQualifyingOpeningDrop(openingSpotCandle.open, openingSpotCandle.low, openingDropThresholdPct)) {
            missingDates.push(`${dayStr} (${picked.symbol} first-candle drop ${openingDropPct.toFixed(2)}% is below the required ${openingDropThresholdPct.toFixed(2)}%)`);
            continue;
          }

          const underlyingOpen = openingSpotCandle.open;

          const latestSpotCandle = spotCandles[spotCandles.length - 1];
          if (!latestSpotCandle) {
            missingDates.push(`${dayStr} (${picked.symbol} has no date-verified spot candles)`);
            continue;
          }
          if (Math.abs(picked.open - underlyingOpen) > 0.1) {
            missingDates.push(`${dayStr} (${picked.symbol} daily/opening-minute prices disagree; rank omitted)`);
            continue;
          }

          // Resolve authentic ATM PE contract & real lot size from MStock NFO ScripMaster
          const selectedAtmPe = selectNearestAtmPeContract(scrip, picked.symbol, underlyingOpen, dayStr, 'NFO');
          const nearestPe: ScripRecord | null = selectedAtmPe?.contract || null;

          if (!nearestPe) {
            missingDates.push(`${dayStr} (${picked.symbol} ATM PE contract missing in ScripMaster)`);
            continue;
          }

          const normalizedStrike = selectedAtmPe!.normalizedStrike;
          if (Math.abs(normalizedStrike - underlyingOpen) / underlyingOpen > 0.12) {
            missingDates.push(
              `${dayStr} (${picked.symbol} strike sanity check failed: strike ₹${normalizedStrike} mismatches spot ₹${underlyingOpen.toFixed(2)})`
            );
            continue;
          }

          const peSymbol = nearestPe.name.toUpperCase().endsWith('PE') ? nearestPe.name : nearestPe.symbol;
          const lotSize = resolveNfoLotSizeFromScripMaster(scrip, picked.symbol, nearestPe, dayStr);
          if (!lotSize || lotSize <= 1) {
            missingDates.push(`${dayStr} (${picked.symbol} active F&O lot size unavailable in MStock ScripMaster — blocked)`);
            continue;
          }

          const peCandles = await fetchHistoricalCandlesForDate('NFO', nearestPe.token, dayStr, 'ONE_MINUTE').catch(() => []);
          if (peCandles.length === 0) {
            appLogger.log(
              'MSTOCK_BACKTEST',
              'CANDLES_UNAVAILABLE',
              {
                date: dayStr,
                underlyingSymbol: picked.symbol,
                peSymbol,
                nfoToken: nearestPe.token,
                expiry: nearestPe.expiry,
                strike: normalizedStrike,
                apiType: session.apiType,
                reason: '1-min candles unavailable on MStock (likely contract not yet listed on target historical date or expired)'
              },
              'WARN'
            );
            missingDates.push(`${dayStr} (${peSymbol} 1-min candles unavailable on MStock)`);
            continue;
          }

          const peEntry = findFirstQualifyingPeEntry(spotCandles, peCandles, entryStartTime, entryEndTime, openingDropThresholdPct);
          if (!peEntry) {
            missingDates.push(`${dayStr} (${picked.symbol} had no valid PE candle in ${entryStartTime}–${entryEndTime} IST after the opening-drop trigger)`);
            continue;
          }
          const entryTimeHHMM = peEntry.entryTime;
          const entryPrice = Math.round(peEntry.candle.close * 100) / 100;
          const entryAtMs = getIstWindowEndMs(dayStr, entryTimeHHMM);
          const hardExitAtMs = getIstWindowEndMs(dayStr, entryEndTime);
          const configuredExitAtMs = getEntryExitDeadlineMs(entryAtMs, activeWait, hardExitAtMs);
          const configuredHHMM = getIstClock(new Date(configuredExitAtMs)).time;
          const entrySpotCandle = pickCandleAtOrAfter(spotCandles, entryTimeHHMM);
          if (!entrySpotCandle) {
            missingDates.push(`${dayStr} (${picked.symbol} exact ${entryTimeHHMM} spot candle unavailable)`);
            continue;
          }
          const underlyingEntrySpot = entrySpotCandle.close;
          const entryMinutes = Number(entryTimeHHMM.slice(0, 2)) * 60 + Number(entryTimeHHMM.slice(3, 5));
          const getExitForDeadline = (deadlineHHMM: string) => {
            const deadlineCandle = pickCandleAtOrAfter(peCandles, deadlineHHMM);
            if (!deadlineCandle) return null;
            const deadlinePrice = Math.round(deadlineCandle.close * 100) / 100;
            if (targetProfitPct > 0) {
              const targetPrice = Math.round(entryPrice * (1 + targetProfitPct / 100) * 100) / 100;
              const hitBar = peCandles.find(candle => {
                const time = extractHHMM(candle.time);
                return time > entryTimeHHMM && time < deadlineHHMM && candle.high >= targetPrice;
              });
              if (hitBar) {
                return {
                  price: Math.round(Math.max(targetPrice, hitBar.open || targetPrice) * 100) / 100,
                  time: extractHHMM(hitBar.time),
                  targetHit: true
                };
              }
            }
            return { price: deadlinePrice, time: deadlineHHMM, targetHit: false };
          };
          const exit15mAtMs = getEntryExitDeadlineMs(entryAtMs, 15, hardExitAtMs);
          const exit30mAtMs = getEntryExitDeadlineMs(entryAtMs, 30, hardExitAtMs);
          const exit45mAtMs = getEntryExitDeadlineMs(entryAtMs, 45, hardExitAtMs);
          const exit15mTime = getIstClock(new Date(exit15mAtMs)).time;
          const exit30mTime = getIstClock(new Date(exit30mAtMs)).time;
          const exit45mTime = getIstClock(new Date(exit45mAtMs)).time;
          const exit15m = getExitForDeadline(exit15mTime);
          const exit30m = getExitForDeadline(exit30mTime);
          const exit45m = getExitForDeadline(exit45mTime);
          const configuredExit = getExitForDeadline(configuredHHMM);
          if (!exit15m || !exit30m || !exit45m || !configuredExit) {
            missingDates.push(`${dayStr} (${peSymbol} is missing one or more exact configured exit-time candles; no substituted prices were used)`);
            continue;
          }
          const exit15mPrice = exit15m.price;
          const exit30mPrice = exit30m.price;
          const exit45mPrice = exit45m.price;
          const configuredExitPrice = configuredExit.price;
          const configuredExitTime = formatTimeWithSeconds(configuredExit.time);
          const configuredExitSpot = pickCandleAtOrAfter(spotCandles, configuredExit.time);
          if (!configuredExitSpot) {
            missingDates.push(`${dayStr} (${picked.symbol} exact ${configuredExit.time} spot exit candle unavailable)`);
            continue;
          }
          const underlyingExitSpot = configuredExitSpot.close;

          const calcPnl = (ex: number) => Math.round(((ex - entryPrice) * lotSize - 40) * 100) / 100;
          const exit0930Pnl = calcPnl(exit15mPrice);
          const exit0945Pnl = calcPnl(exit30mPrice);
          const exit1000Pnl = calcPnl(exit45mPrice);
          const configuredPnl = calcPnl(configuredExitPrice);

          let finalExitPrice = configuredExitPrice;
          let finalExitTime = configuredExitTime;
          let finalExitSpot = configuredExit.targetHit
            ? pickCandleAtOrAfter(spotCandles, configuredExit.time)?.close || underlyingEntrySpot
            : underlyingExitSpot;
          let finalDurationMinutes = Math.max(1, (Number(configuredExit.time.slice(0, 2)) * 60 + Number(configuredExit.time.slice(3, 5))) - entryMinutes);
          const waitExitIsHardExit = hardExitAtMs <= entryAtMs + activeWait * 60 * 1000;
          let finalExitReason = configuredExit.targetHit
            ? `Profit Target +${targetProfitPct}% hit at ${configuredExitTime} IST, before the hold or window-end exit.`
            : waitExitIsHardExit
            ? `Entry-window hard exit at ${entryEndTime} IST: Put ${peSymbol} exited at ₹${configuredExitPrice.toFixed(2)}.`
            : `Maximum ${activeWait}-minute hold after entry at ${configuredExitTime} IST: Put ${peSymbol} exited at ₹${configuredExitPrice.toFixed(2)}.`;
          const finalPnl = calcPnl(finalExitPrice);

          const optTiming =
            exit0945Pnl > exit0930Pnl && exit0945Pnl >= exit1000Pnl
              ? '30m hold'
              : exit1000Pnl > exit0930Pnl && exit1000Pnl > exit0945Pnl
              ? '45m hold'
              : '15m hold';

          const marketDataValidation = {
            verified: true,
            market_date: dayStr,
            source: 'MStock date-stamped spot and option candles',
            latest_spot_candle_time: extractHHMM(latestSpotCandle.time),
            latest_spot_candle_close: latestSpotCandle.close,
            scrip_master_lot_size: lotSize,
            strike_price: normalizedStrike,
            checked_at: new Date().toISOString()
          };

          if (waitWindows && waitWindows.length > 0) {
            for (const wMins of waitWindows) {
              const wExitAtMs = getEntryExitDeadlineMs(entryAtMs, wMins, hardExitAtMs);
              const wTime = formatTimeWithSeconds(getIstClock(new Date(wExitAtMs)).time);
              const wHHMM = wTime.slice(0, 5);
              const spotWin = pickCandleAtOrAfter(spotCandles, wHHMM);
              const peWin = pickCandleAtOrAfter(peCandles, wHHMM);
              if (!spotWin || !peWin) {
                missingDates.push(`${dayStr} (${wHHMM} wait-window result omitted: exact spot or PE candle unavailable)`);
                continue;
              }
              const peExPrice = Math.round(peWin.close * 100) / 100;
              const winPnl = calcPnl(peExPrice);
              const retPct = entryPrice > 0 ? Math.round(((peExPrice - entryPrice) / entryPrice) * 10000) / 100 : 0;
              matrixRuns.push({
                id: `LIVE_${dayStr}_R${rankNum}_W${wMins}`,
                date: dayStr,
                rank: rankNum,
                waitMinutes: wMins,
                exitTime: wTime,
                underlyingSymbol: picked.symbol,
                peSymbol,
                gapPct: picked.gapPct,
                lotSize,
                underlyingOpen,
                underlyingExitSpot: spotWin.close,
                peEntryPrice: entryPrice,
                peExitPrice: peExPrice,
                netPnl: winPnl,
                returnPct: retPct,
                isWin: winPnl > 0,
                provenance: `MStock date-verified candles (${dayStr}, Lot ${lotSize})`
              });
            }
          }

          const spotByHhmm = new Map<string, { time: string; open: number; high: number; low: number; close: number; volume: number }>();
          for (const c of spotCandles) {
            const hhmm = extractHHMM(c.time);
            if (hhmm >= '09:15' && hhmm <= entryEndTime) {
              spotByHhmm.set(hhmm, c);
            }
          }
          const peByHhmm = new Map<string, { time: string; open: number; high: number; low: number; close: number; volume: number }>();
          for (const c of peCandles) {
            const hhmm = extractHHMM(c.time);
            if (hhmm >= '09:15' && hhmm <= entryEndTime) {
              peByHhmm.set(hhmm, c);
            }
          }

          const minuteCandles: Array<{
            time: string;
            open: number;
            high: number;
            low: number;
            close: number;
            volume: number;
            put_open: number;
            put_high: number;
            put_low: number;
            put_close: number;
            put_volume: number;
          }> = [];
          const endMinutes = Number(entryEndTime.slice(0, 2)) * 60 + Number(entryEndTime.slice(3, 5));
          for (let mOffset = 0; mOffset <= endMinutes - 9 * 60 - 15; mOffset++) {
            const totalM = 9 * 60 + 15 + mOffset;
            const hhmm = `${Math.floor(totalM / 60).toString().padStart(2, '0')}:${(totalM % 60).toString().padStart(2, '0')}`;
            const sc = spotByHhmm.get(hhmm);
            const pc = peByHhmm.get(hhmm);
            if (!sc || !pc) continue;
            minuteCandles.push({
              time: `${hhmm}:00`,
              open: Math.round(sc.open * 100) / 100,
              high: Math.round(sc.high * 100) / 100,
              low: Math.round(sc.low * 100) / 100,
              close: Math.round(sc.close * 100) / 100,
              volume: sc.volume,
              put_open: Math.round(pc.open * 100) / 100,
              put_high: Math.round(pc.high * 100) / 100,
              put_low: Math.round(pc.low * 100) / 100,
              put_close: Math.round(pc.close * 100) / 100,
              put_volume: pc.volume
            });
          }

          function pHOrZero(v: number) {
            return Number.isFinite(v) ? v : 0;
          }

          trades.push({
            id: `MSTOCK_R${rankNum}_${tradeCounter.toString().padStart(3, '0')}`,
            symbol: peSymbol,
            side: 'BUY',
            quantity: lotSize,
            entry_price: entryPrice,
            exit_price: finalExitPrice,
            entry_time: `${dayStr} ${formatTimeWithSeconds(entryTimeHHMM)}`,
            exit_time: `${dayStr} ${finalExitTime}`,
            pnl: finalPnl,
            pnl_pct: entryPrice > 0 ? Math.round(((finalExitPrice - entryPrice) / entryPrice) * 10000) / 100 : 0,
            commission: 40,
            duration_minutes: finalDurationMinutes,
            strategy: 'NIFTY_TOP_GAINER_PE',
            Date: dayStr,
            put_entry_price: entryPrice,
            put_exit_price: finalExitPrice,
            top_gainer_pct: picked.gapPct,
            selection_reason: `Date-stamped MStock daily candles for ${dayStr}: ${picked.symbol} ranked #${rankNum} (Configured Rank Filter: ${ranksLabel}) with an opening gap of ${picked.gapPct}% (Previous close ₹${picked.prevClose.toFixed(2)} -> Open ₹${underlyingOpen.toFixed(2)}). The daily open was cross-checked against the 09:15 spot candle.`,
            entry_reason: `First 09:15 spot candle drop was ${openingDropPct.toFixed(2)}% from Open ₹${underlyingOpen.toFixed(2)} (minimum ${openingDropThresholdPct.toFixed(2)}%). First available PE candle in ${entryStartTime}–${entryEndTime} IST was ${entryTimeHHMM}, filled at ₹${entryPrice.toFixed(2)}.`,
            exit_reason: finalExitReason,
            gainer_rank: rankNum,
            underlying_symbol: picked.symbol,
            underlying_prev_close: picked.prevClose,
            underlying_open: underlyingOpen,
            underlying_opening_low: openingSpotCandle.low,
            opening_drop_pct: openingDropPct,
            underlying_entry_spot: underlyingEntrySpot,
            underlying_exit_spot: finalExitSpot,
            configured_wait_minutes: activeWait,
            entry_window_start_time: entryStartTime,
            entry_window_end_time: entryEndTime,
            configured_exit_time: finalExitTime,
            configured_exit_price: finalExitPrice,
            configured_pnl: finalPnl,
            data_provenance: `MStock date-stamped daily and minute candles (${dayStr}, Rank #${rankNum}, Lot ${lotSize})`,
            market_data_validation: marketDataValidation,
            exit_0930_price: exit15mPrice,
            exit_0930_pnl: exit0930Pnl,
            exit_0930_time: formatTimeWithSeconds(exit15m.time),
            exit_0930_duration_minutes: Math.max(1, Number(exit15m.time.slice(0, 2)) * 60 + Number(exit15m.time.slice(3, 5)) - entryMinutes),
            exit_0945_price: exit30mPrice,
            exit_0945_pnl: exit0945Pnl,
            exit_0945_time: formatTimeWithSeconds(exit30m.time),
            exit_0945_duration_minutes: Math.max(1, Number(exit30m.time.slice(0, 2)) * 60 + Number(exit30m.time.slice(3, 5)) - entryMinutes),
            exit_1000_price: exit45mPrice,
            exit_1000_pnl: exit1000Pnl,
            exit_1000_time: formatTimeWithSeconds(exit45m.time),
            exit_1000_duration_minutes: Math.max(1, Number(exit45m.time.slice(0, 2)) * 60 + Number(exit45m.time.slice(3, 5)) - entryMinutes),
            optimal_timing: optTiming,
            timing_rationale: `Computed from MStock date-stamped Nifty 50 spot and NFO Put candles for ${dayStr}; output is omitted when required source candles are missing.`,
            minute_candles: minuteCandles
          });
          tradeCounter++;
        }
      }

      if (trades.length === 0) {
        res.status(404).json({
          ok: false,
          error: `No verified MStock trades found for ${startDate} to ${endDate}. Details: ${missingDates.join('; ') || 'Market closed or candles unavailable.'}`,
          missingDates
        });
        return;
      }

      const pnl15m = trades.reduce((acc, t) => acc + t.exit_0930_pnl, 0);
      const wins15m = trades.filter(t => t.exit_0930_pnl > 0).length;
      const pnl30m = trades.reduce((acc, t) => acc + t.exit_0945_pnl, 0);
      const wins30m = trades.filter(t => t.exit_0945_pnl > 0).length;
      const pnl45m = trades.reduce((acc, t) => acc + t.exit_1000_pnl, 0);
      const wins45m = trades.filter(t => t.exit_1000_pnl > 0).length;
      const pnlCustom = trades.reduce((acc, t) => acc + t.configured_pnl, 0);
      const winsCustom = trades.filter(t => t.configured_pnl > 0).length;

      const calculateTradePnlMetrics = (pnlKey: string) => {
        const ordered = [...trades].sort((a, b) =>
          String(a.Date).localeCompare(String(b.Date)) || String(a.entry_time).localeCompare(String(b.entry_time))
        );
        const dailyPnl = new Map<string, number>();
        let equity = initialCapital;
        let peak = initialCapital;
        let maxDrawdown = 0;
        let maxDrawdownPct = 0;
        let grossProfit = 0;
        let grossLoss = 0;

        for (const trade of ordered) {
          const pnl = Number(trade[pnlKey]);
          if (!Number.isFinite(pnl)) continue;
          equity += pnl;
          peak = Math.max(peak, equity);
          const drawdown = peak - equity;
          maxDrawdown = Math.max(maxDrawdown, drawdown);
          maxDrawdownPct = Math.max(maxDrawdownPct, peak > 0 ? (drawdown / peak) * 100 : 0);
          if (pnl >= 0) grossProfit += pnl;
          else grossLoss += Math.abs(pnl);
          dailyPnl.set(String(trade.Date), (dailyPnl.get(String(trade.Date)) || 0) + pnl);
        }

        let dayEquity = initialCapital;
        const dailyReturns = Array.from(dailyPnl.entries()).sort(([a], [b]) => a.localeCompare(b)).map(([, pnl]) => {
          const dailyReturn = dayEquity > 0 ? pnl / dayEquity : 0;
          dayEquity += pnl;
          return dailyReturn;
        });
        const mean = dailyReturns.length > 0
          ? dailyReturns.reduce((sum, value) => sum + value, 0) / dailyReturns.length
          : 0;
        const variance = dailyReturns.length > 1
          ? dailyReturns.reduce((sum, value) => sum + ((value - mean) ** 2), 0) / (dailyReturns.length - 1)
          : 0;
        const stdDev = Math.sqrt(variance);

        return {
          maxDrawdown: Math.round(maxDrawdown * 100) / 100,
          maxDrawdownPct: Math.round(maxDrawdownPct * 100) / 100,
          profitFactor: grossLoss > 0 ? Math.round((grossProfit / grossLoss) * 100) / 100 : grossProfit > 0 ? null : 0,
          sharpeRatio: dailyReturns.length > 1 && stdDev > 0
            ? Math.round((mean / stdDev) * Math.sqrt(252) * 100) / 100
            : null
        };
      };

      const activePnl =
        selectedTimingMode === '15m' ? pnl15m : selectedTimingMode === '30m' ? pnl30m : selectedTimingMode === '45m' ? pnl45m : pnlCustom;
      const activeWins =
        selectedTimingMode === '15m' ? wins15m : selectedTimingMode === '30m' ? wins30m : selectedTimingMode === '45m' ? wins45m : winsCustom;
      const activeWinRate = (activeWins / trades.length) * 100;
      const durationKey = selectedTimingMode === '15m'
        ? 'exit_0930_duration_minutes'
        : selectedTimingMode === '30m'
        ? 'exit_0945_duration_minutes'
        : selectedTimingMode === '45m'
        ? 'exit_1000_duration_minutes'
        : 'duration_minutes';
      const averageDuration = trades.reduce((total, trade) => total + Number(trade[durationKey] || 0), 0) / trades.length;
      const activePnlKey = selectedTimingMode === '15m'
        ? 'exit_0930_pnl'
        : selectedTimingMode === '30m'
          ? 'exit_0945_pnl'
          : selectedTimingMode === '45m'
            ? 'exit_1000_pnl'
            : 'configured_pnl';
      const activeMetrics = calculateTradePnlMetrics(activePnlKey);
      const metrics15m = calculateTradePnlMetrics('exit_0930_pnl');
      const metrics30m = calculateTradePnlMetrics('exit_0945_pnl');
      const metrics45m = calculateTradePnlMetrics('exit_1000_pnl');

      res.json({
        ok: true,
        missingDates,
        matrixRuns,
        result: {
          start_date: startDate,
          end_date: endDate,
          initial_capital: initialCapital,
          final_capital: initialCapital + activePnl,
          total_pnl: activePnl,
          total_pnl_pct: (activePnl / initialCapital) * 100,
          max_drawdown: activeMetrics.maxDrawdown,
          max_drawdown_pct: activeMetrics.maxDrawdownPct,
          win_rate: activeWinRate,
          profit_factor: activeMetrics.profitFactor,
          total_trades: trades.length,
          sharpe_ratio: activeMetrics.sharpeRatio,
          avg_trade_duration_min: averageDuration,
          wait_minutes: activeWait,
          entry_window_start_time: entryStartTime,
          entry_window_end_time: entryEndTime,
          opening_drop_threshold_pct: openingDropThresholdPct,
          target_profit_pct: targetProfitPct,
          selected_ranks: selectedRanks,
          missing_ranks_notice: missingDates.length > 0 ? `Skipped dates with unavailable MStock data: ${missingDates.join(', ')}` : null,
          trades,
          strategy_summary: {
            '15m': { total_pnl: pnl15m, win_rate: (wins15m / trades.length) * 100, profit_factor: metrics15m.profitFactor },
            '30m': { total_pnl: pnl30m, win_rate: (wins30m / trades.length) * 100, profit_factor: metrics30m.profitFactor },
            '45m': { total_pnl: pnl45m, win_rate: (wins45m / trades.length) * 100, profit_factor: metrics45m.profitFactor }
          }
        }
      });
    } catch (err: any) {
      res.status(502).json({ ok: false, error: `MStock PE backtest failed: ${err?.message || 'Error'}` });
    }
  });

  // Equity Stock Short / PE-Direction Proxy Backtest (works on historical equity data even when NFO options are expired)
  app.post('/api/mstock/stock-short-backtest', requireAuthenticatedSession, async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    const startDate = String(req.body?.startDate || '').trim();
    const endDate = String(req.body?.endDate || '').trim();
    const positionCapital = Math.max(10000, Number(req.body?.positionCapital || 100000));
    const activeWait = Math.max(5, Math.min(45, Number(req.body?.waitMinutes || 15)));
    const entryMode = String(req.body?.entryMode || 'open_0916') as 'open_0916' | 'open_break';
    const universeInfo = resolveUniverseSymbols(req.body?.universe);
    const selectedRanks: number[] = Array.isArray(req.body?.selectedRanks) && req.body.selectedRanks.length > 0
      ? Array.from(new Set<number>(req.body.selectedRanks.map((r: any) => Number(r)).filter((r: number) => r >= 1 && r <= 10))).sort((a, b) => a - b)
      : [1, 2, 3];

    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || startDate > endDate) {
      res.status(400).json({ ok: false, error: 'Valid YYYY-MM-DD startDate <= endDate are required.' });
      return;
    }

    const formatExitHHMMSS = (mins: number) => {
      const total = 9 * 60 + 15 + Math.max(5, Math.min(45, mins));
      const h = Math.floor(total / 60).toString().padStart(2, '0');
      const m = (total % 60).toString().padStart(2, '0');
      return `${h}:${m}:00`;
    };
    const extractHHMM = (rawTime: string): string => {
      const m = String(rawTime).match(/(\d{2}:\d{2})/);
      return m ? m[1] : '';
    };
    const pickCandleAtOrAfter = (candles: Array<{ time: string; open: number; high: number; low: number; close: number }>, hhmm: string) => {
      return candles.find(c => extractHHMM(c.time) === hhmm) || null;
    };

    const fetchEquityCandles = async (
      token: string,
      symbol: string,
      dateStr: string,
      interval: 'ONE_MINUTE' | 'ONE_DAY',
      fromOverride?: string
    ): Promise<Array<{ time: string; timestamp?: number; open: number; high: number; low: number; close: number; volume: number }>> => {
      const cacheKeyDate = interval === 'ONE_DAY' ? `${dateStr}_1D` : dateStr;
      const todayStr = getIstDateStr();
      const fromPart = fromOverride || dateStr;

      const isValidRange = (list: any[]) => {
        if (!Array.isArray(list) || list.length === 0) return false;
        return list.some(c => {
          const candleDate = getMStockCandleIstDate(c?.[0]);
          const open = Number(c?.[1]);
          const high = Number(c?.[2]);
          const low = Number(c?.[3]);
          const close = Number(c?.[4]);
          const volume = Number(c?.[5] || 0);
          const validOhlc = [open, high, low, close, volume].every(Number.isFinite) &&
            open > 0 && high >= Math.max(open, close, low) && low <= Math.min(open, close) && close > 0 && volume >= 0;
          return validOhlc && candleDate !== null && (interval === 'ONE_DAY'
            ? candleDate >= fromPart && candleDate <= dateStr
            : candleDate === dateStr);
        });
      };

      const filterValidDateRows = (list: any[]) => list.filter(c => {
        const candleDate = getMStockCandleIstDate(c?.[0]);
        const open = Number(c?.[1]);
        const high = Number(c?.[2]);
        const low = Number(c?.[3]);
        const close = Number(c?.[4]);
        const volume = Number(c?.[5] || 0);
        const validOhlc = [open, high, low, close, volume].every(Number.isFinite) &&
          open > 0 && high >= Math.max(open, close, low) && low <= Math.min(open, close) && close > 0 && volume >= 0;
        return validOhlc && candleDate !== null && (interval === 'ONE_DAY'
          ? candleDate >= fromPart && candleDate <= dateStr
          : candleDate === dateStr);
      });

      if (dateStr < todayStr) {
        const cached = readCachedCandles('NSE', token, cacheKeyDate);
        if (cached && isValidRange(cached)) {
          return filterValidDateRows(cached)
            .map((c: any) => ({
              time: String(c[0]),
              open: Number(c[1]),
              high: Number(c[2]),
              low: Number(c[3]),
              close: Number(c[4]),
              volume: Number(c[5] || 0)
            }))
            .sort((a, b) => a.time.localeCompare(b.time));
        }
      }

      const [yyyy, mm, dd] = dateStr.split('-');
      const ddMmYyyy = `${dd}-${mm}-${yyyy}`;
      const [fy, fm, fd] = fromPart.split('-');
      const fromDdMmYyyy = `${fd}-${fm}-${fy}`;

      let rawList: any[] = [];
      if (session.apiType === 'typea') {
        const typeAInt = interval === 'ONE_DAY' ? 'day' : 'minute';
        const url = `${MSTOCK_BASE_URL}/openapi/typea/instruments/historical/NSE/${token}/${typeAInt}?from=${fromPart}&to=${dateStr}`;
        const reqHeaders = buildMStockAuthHeaders(session);
        const resp = await httpsJsonRequest('GET', url, reqHeaders);
        const json: any = resp.data;
        if (resp.ok) {
          rawList = Array.isArray(json?.data?.candles) ? json.data.candles : Array.isArray(json?.data) ? json.data : [];
        }
      } else {
        if (dateStr === todayStr && interval === 'ONE_MINUTE') {
          const fullSession = await fetchMStockTypeBFullSessionIntradayCandles(
            session,
            'NSE',
            token,
            dateStr
          ).catch(() => null);
          if (fullSession && !fullSession.error && fullSession.candles.length > 0) {
            rawList = fullSession.candles.map(c => [`${dateStr} ${c.time}`, c.open, c.high, c.low, c.close, c.volume]);
          }
        }
        if (rawList.length === 0) {
          const histResp = await callMStockTypeBApi(
            session,
            buildMStockTypeBHistoricalRequest(
              'NSE',
              token,
              interval as 'ONE_DAY' | 'ONE_MINUTE',
              interval === 'ONE_DAY' ? fromPart : dateStr,
              dateStr
            )
          ).catch(() => null);
          const j = histResp?.data;
          const candidate1 = Array.isArray(j?.data?.candles) ? j.data.candles : Array.isArray(j?.data) ? j.data : [];
          if (isValidRange(candidate1)) {
            rawList = candidate1;
          }
        }
      }

      rawList = filterValidDateRows(rawList);
      if (isValidRange(rawList)) {
        if (dateStr < todayStr) {
          writeCachedCandles('NSE', token, cacheKeyDate, rawList);
        }
        if (isOracleConfigured()) {
          void getOracleLakehouseDb()
            .upsertRawCandles({
              exchange: 'NSE',
              token,
              tradingSymbol: `${symbol}-EQ`,
              underlyingSymbol: symbol,
              timeframe: interval === 'ONE_DAY' ? '1D' : '1M',
              dataSource: 'MSTOCK',
              candles: rawList
            })
            .catch(() => {});
        }
      }

      if (dateStr === todayStr && interval === 'ONE_MINUTE') {
        const validation = validateMStockIntradayCandles(rawList, dateStr, Date.now());
        if (validation.error) return [];
        return validation.candles.map(candle => ({
          time: `${dateStr} ${candle.time}`,
          timestamp: candle.timestamp,
          open: candle.open,
          high: candle.high,
          low: candle.low,
          close: candle.close,
          volume: candle.volume
        }));
      }

      return rawList
        .map((c: any[]) => ({
          time: String(c[0]),
          open: Number(c[1]),
          high: Number(c[2]),
          low: Number(c[3]),
          close: Number(c[4]),
          volume: Number(c[5] || 0)
        }))
        .sort((a, b) => a.time.localeCompare(b.time));
    };

    try {
      const scrip = await getOrFetchScripMaster(session);
      const tokenToSym = new Map<string, string>();
      const symToToken = new Map<string, string>();
      for (const sym of universeInfo.symbols) {
        const found = findEquityScripRecord(scrip, sym);
        if (found?.token) {
          tokenToSym.set(found.token, sym);
          symToToken.set(sym, found.token);
        }
      }

      const todayStr = getIstDateStr();
      const start = new Date(startDate);
      const end = new Date(endDate);
      const dateList: string[] = [];
      const cur = new Date(start);
      while (cur <= end && dateList.length < 45) {
        const dow = cur.getDay();
        if (dow !== 0 && dow !== 6) dateList.push(cur.toISOString().split('T')[0]);
        cur.setDate(cur.getDate() + 1);
      }

      const trades: any[] = [];
      const missingDates: string[] = [];
      const windowsToEvaluate = [5, 10, 15, 20, 30, 45];
      const configuredExitTime = formatExitHHMMSS(activeWait);
      const configuredHHMM = configuredExitTime.slice(0, 5);
      let tradeCounter = 1;

      for (const dayStr of dateList) {
        if (dayStr > todayStr) {
          missingDates.push(`${dayStr} (future date)`);
          continue;
        }

        const ranked: Array<{ symbol: string; token: string; open: number; prevClose: number; gapPct: number }> = [];
        if (dayStr > todayStr && session.apiType === 'typeb') {
          const tokens = Array.from(tokenToSym.keys());
          for (let i = 0; i < tokens.length; i += 25) {
            const batch = tokens.slice(i, i + 25);
            const qResp = await callMStockTypeBApi(
              session,
              buildMStockTypeBQuoteRequest('OHLC', 'NSE', batch)
            ).catch(() => null);
            const fetched = qResp?.data?.data?.fetched || qResp?.data?.data || [];
            if (Array.isArray(fetched)) {
              for (const item of fetched) {
                const tok = String(item.symbolToken || item.instrument_token || '');
                const sym = tokenToSym.get(tok) || String(item.tradingSymbol || '').replace(/-EQ$/, '');
                const open = Number(item.open || item.ohlc?.open || 0);
                const prevClose = Number(item.close || item.ohlc?.close || 0);
                if (open > 0 && prevClose > 0 && sym) {
                  ranked.push({
                    symbol: sym,
                    token: tok,
                    open,
                    prevClose,
                    gapPct: Math.round(((open - prevClose) / prevClose) * 10000) / 100
                  });
                }
              }
            }
          }
        } else if (dayStr > todayStr && session.apiType === 'typea') {
          const params = new URLSearchParams();
          for (const sym of universeInfo.symbols) params.append('i', `NSE:${sym}-EQ`);
          const resp = await httpsJsonRequest(
            'GET',
            `${MSTOCK_BASE_URL}/openapi/typea/instruments/quote/ohlc?${params.toString()}`,
            buildMStockAuthHeaders(session)
          );
          const json: any = resp.data;
          if (resp.ok && json?.data) {
            for (const sym of universeInfo.symbols) {
              const item = json.data[`NSE:${sym}-EQ`] || json.data[`NSE:${sym}`];
              const tok = symToToken.get(sym) || String(item?.instrument_token || '');
              const open = Number(item?.ohlc?.open || 0);
              const prevClose = Number(item?.ohlc?.close || 0);
              if (open > 0 && prevClose > 0) {
                ranked.push({
                  symbol: sym,
                  token: tok,
                  open,
                  prevClose,
                  gapPct: Math.round(((open - prevClose) / prevClose) * 10000) / 100
                });
              }
            }
          }
        } else {
          const lookbackDate = new Date(dayStr);
          lookbackDate.setDate(lookbackDate.getDate() - 10);
          const lookbackStr = lookbackDate.toISOString().split('T')[0];
          const syms = Array.from(symToToken.entries());
          for (let i = 0; i < syms.length; i += 10) {
            const batch = syms.slice(i, i + 10);
            const results = await Promise.all(
              batch.map(async ([sym, tok]) => {
                const daily = await fetchEquityCandles(tok, sym, dayStr, 'ONE_DAY', lookbackStr).catch(() => []);
                const idx = daily.findIndex(c => getMStockCandleIstDate(c.time) === dayStr);
                if (idx >= 1) {
                  const open = daily[idx].open;
                  const prevClose = daily[idx - 1].close;
                  if (open > 0 && prevClose > 0) {
                    return {
                      symbol: sym,
                      token: tok,
                      open,
                      prevClose,
                      gapPct: Math.round(((open - prevClose) / prevClose) * 10000) / 100
                    };
                  }
                }
                return null;
              })
            );
            for (const r of results) if (r) ranked.push(r);
          }
        }

        if (ranked.length === 0) {
          missingDates.push(`${dayStr} (no MStock equity OHLC/daily bars)`);
          continue;
        }
        ranked.sort((a, b) => b.gapPct - a.gapPct);

        for (const rankNum of selectedRanks) {
          const picked = ranked[rankNum - 1];
          if (!picked) continue;

          const spotCandles = await fetchEquityCandles(picked.token, picked.symbol, dayStr, 'ONE_MINUTE').catch(() => []);
          if (spotCandles.length === 0) {
            missingDates.push(`${dayStr} (${picked.symbol} 1-min NSE equity candles unavailable)`);
            continue;
          }

          const c0915 = pickCandleAtOrAfter(spotCandles, '09:15');
          const c0916 = pickCandleAtOrAfter(spotCandles, '09:16');
          const cConfigured = pickCandleAtOrAfter(spotCandles, configuredHHMM);
          if (!c0915 || !cConfigured || (entryMode === 'open_0916' && !c0916)) {
            missingDates.push(`${dayStr} (${picked.symbol} exact opening, entry, or ${configuredHHMM} exit candle unavailable)`);
            continue;
          }
          if (Math.abs(c0915.open - picked.open) > 0.1) {
            missingDates.push(`${dayStr} (${picked.symbol} daily and 09:15 candle opens disagree; rank omitted)`);
            continue;
          }
          const openPrice = Math.round(c0915.open * 100) / 100;

          // Build 09:15 -> 10:00 (45m) minute series and detect Open-Price Break
          const byHhmm = new Map<string, { time: string; open: number; high: number; low: number; close: number; volume: number }>();
          for (const c of spotCandles) {
            const hhmm = extractHHMM(c.time);
            if (hhmm >= '09:15' && hhmm <= '10:00') byHhmm.set(hhmm, c);
          }

          let firstLowBreakTime: string | null = null;
          let firstCloseBreakTime: string | null = null;
          let minLow45m = Infinity;
          let maxHigh45m = -Infinity;
          const minuteCandles: Array<{
            time: string;
            open: number;
            high: number;
            low: number;
            close: number;
            volume: number;
            below_open: boolean;
          }> = [];

          for (let mOffset = 0; mOffset <= 45; mOffset++) {
            const totalM = 9 * 60 + 15 + mOffset;
            const hhmm = `${Math.floor(totalM / 60).toString().padStart(2, '0')}:${(totalM % 60).toString().padStart(2, '0')}`;
            const sc = byHhmm.get(hhmm);
            if (!sc) continue;
            const o = sc.open;
            const h = sc.high;
            const l = sc.low;
            const c = sc.close;
            const v = sc.volume;

            if (mOffset >= 1) {
              if (l < minLow45m) minLow45m = l;
              if (h > maxHigh45m) maxHigh45m = h;
              if (!firstLowBreakTime && l < openPrice) firstLowBreakTime = `${hhmm}:00`;
              if (!firstCloseBreakTime && c < openPrice) firstCloseBreakTime = `${hhmm}:00`;
            }

            minuteCandles.push({
              time: `${hhmm}:00`,
              open: Math.round(o * 100) / 100,
              high: Math.round(h * 100) / 100,
              low: Math.round(l * 100) / 100,
              close: Math.round(c * 100) / 100,
              volume: v,
              below_open: c < openPrice
            });
          }

          const entryPriceRaw =
            entryMode === 'open_break' && firstLowBreakTime
              ? openPrice
              : c0916?.close ?? null;
          if (typeof entryPriceRaw !== 'number' || !Number.isFinite(entryPriceRaw) || entryPriceRaw <= 0) {
            missingDates.push(`${dayStr} (${picked.symbol} exact 09:16 entry price unavailable)`);
            continue;
          }
          const entryPrice = Math.round(entryPriceRaw * 100) / 100;
          const exitPrice = Math.round(cConfigured.close * 100) / 100;
          const virtualQty = entryPrice > 0 ? Math.max(1, Math.floor(positionCapital / entryPrice)) : 1;

          const didBreakBeforeExit = Boolean(
            firstLowBreakTime && firstLowBreakTime.slice(0, 5) <= configuredHHMM
          );
          const entryTriggered = entryMode === 'open_0916' || didBreakBeforeExit;
          if (!entryTriggered) {
            missingDates.push(`${dayStr} (${picked.symbol} open-break entry signal did not occur before ${configuredHHMM})`);
            continue;
          }
          const shortDropPct = entryPrice > 0 && entryTriggered
            ? Math.round(((entryPrice - exitPrice) / entryPrice) * 10000) / 100
            : 0;
          const shortPnl = entryTriggered
            ? Math.round(((entryPrice - exitPrice) * virtualQty) * 100) / 100
            : 0;
          const dropFromOpenAtExitPct = openPrice > 0
            ? Math.round(((openPrice - exitPrice) / openPrice) * 10000) / 100
            : 0;

          const checkpoints: Record<string, { time: string; price: number; dropFromOpenPct: number; shortReturnPct: number; shortPnl: number; belowOpen: boolean }> = {};
          let missingCheckpoint = false;
          for (const w of windowsToEvaluate) {
            const wt = formatExitHHMMSS(w);
            const wh = wt.slice(0, 5);
            const cw = pickCandleAtOrAfter(spotCandles, wh);
            if (!cw) {
              missingCheckpoint = true;
              break;
            }
            const p = Math.round(cw.close * 100) / 100;
            const dOpen = openPrice > 0 ? Math.round(((openPrice - p) / openPrice) * 10000) / 100 : 0;
            const sRet = entryPrice > 0 ? Math.round(((entryPrice - p) / entryPrice) * 10000) / 100 : 0;
            const sPnl = Math.round(((entryPrice - p) * virtualQty) * 100) / 100;
            checkpoints[`${w}m`] = {
              time: wt,
              price: p,
              dropFromOpenPct: dOpen,
              shortReturnPct: sRet,
              shortPnl: sPnl,
              belowOpen: p < openPrice
            };
          }
          if (missingCheckpoint) {
            missingDates.push(`${dayStr} (${picked.symbol} exact checkpoint candle unavailable; incomplete results omitted)`);
            continue;
          }

          const maxDrop45mPct = Number.isFinite(minLow45m) && openPrice > 0
            ? Math.round(((openPrice - minLow45m) / openPrice) * 10000) / 100
            : 0;
          const maxRise45mPct = Number.isFinite(maxHigh45m) && openPrice > 0
            ? Math.round(((maxHigh45m - openPrice) / openPrice) * 10000) / 100
            : 0;

          trades.push({
            id: `EQ_SHORT_${dayStr}_R${rankNum}_${tradeCounter++}`,
            date: dayStr,
            rank: rankNum,
            symbol: picked.symbol,
            data_source: 'MStock date-stamped candles',
            latest_candle_time: extractHHMM(spotCandles[spotCandles.length - 1]?.time || ''),
            prev_close: Math.round(picked.prevClose * 100) / 100,
            open_price: openPrice,
            gap_pct: picked.gapPct,
            entry_mode: entryMode,
            entry_triggered: entryTriggered,
            entry_time: entryMode === 'open_break' && firstLowBreakTime ? firstLowBreakTime : '09:16:00',
            entry_price: entryPrice,
            exit_time: configuredExitTime,
            exit_price: exitPrice,
            virtual_qty: virtualQty,
            short_pnl: shortPnl,
            short_return_pct: shortDropPct,
            drop_from_open_pct: dropFromOpenAtExitPct,
            closed_below_open_at_exit: exitPrice < openPrice,
            open_broken_in_window: didBreakBeforeExit,
            open_broken_in_45m: Boolean(firstLowBreakTime),
            first_low_break_time: firstLowBreakTime,
            first_close_break_time: firstCloseBreakTime,
            max_drop_45m_pct: maxDrop45mPct,
            max_rise_45m_pct: maxRise45mPct,
            checkpoints,
            minute_candles: minuteCandles
          });
        }
      }

      if (trades.length === 0) {
        res.status(404).json({
          ok: false,
          error: `No NSE equity historical candles found for ${startDate} to ${endDate}. Details: ${missingDates.slice(0, 5).join('; ')}`,
          missingDates
        });
        return;
      }

      const triggered = trades.filter(t => t.entry_triggered);
      const totalPnl = triggered.reduce((acc, t) => acc + t.short_pnl, 0);
      const wins = triggered.filter(t => t.short_pnl > 0).length;
      const avgDropPct = triggered.length > 0
        ? Math.round((triggered.reduce((acc, t) => acc + t.drop_from_open_pct, 0) / triggered.length) * 100) / 100
        : 0;

      // Open-Price Break Follow-Through Correlation
      const broken = trades.filter(t => t.open_broken_in_window);
      const brokenDownAtExit = broken.filter(t => t.closed_below_open_at_exit);
      const held = trades.filter(t => !t.open_broken_in_window);
      const heldDownAtExit = held.filter(t => t.closed_below_open_at_exit);

      const durationSummary = windowsToEvaluate.map(w => {
        const key = `${w}m`;
        const wWins = trades.filter(t => t.checkpoints[key]?.belowOpen).length;
        const avgD = trades.reduce((acc, t) => acc + (t.checkpoints[key]?.dropFromOpenPct || 0), 0) / trades.length;
        const sumPnl = trades.reduce((acc, t) => acc + (t.checkpoints[key]?.shortPnl || 0), 0);
        return {
          waitMinutes: w,
          exitTime: formatExitHHMMSS(w),
          belowOpenCount: wWins,
          belowOpenRatePct: Math.round((wWins / trades.length) * 1000) / 10,
          avgDropFromOpenPct: Math.round(avgD * 100) / 100,
          totalShortPnl: Math.round(sumPnl * 100) / 100
        };
      });

      res.json({
        ok: true,
        missingDates,
        summary: {
          universe: universeInfo.key,
          universeLabel: universeInfo.label,
          universeSize: universeInfo.symbols.length,
          startDate,
          endDate,
          waitMinutes: activeWait,
          exitTime: configuredExitTime,
          entryMode,
          positionCapital,
          selectedRanks,
          totalSignals: trades.length,
          triggeredTrades: triggered.length,
          winCount: wins,
          winRatePct: triggered.length > 0 ? Math.round((wins / triggered.length) * 1000) / 10 : 0,
          totalShortPnl: Math.round(totalPnl * 100) / 100,
          avgDropFromOpenPct: avgDropPct,
          openBreakAnalysis: {
            brokenCount: broken.length,
            brokenContinuedDownCount: brokenDownAtExit.length,
            followThroughRatePct: broken.length > 0 ? Math.round((brokenDownAtExit.length / broken.length) * 1000) / 10 : 0,
            avgDropWhenBrokenPct: broken.length > 0
              ? Math.round((broken.reduce((a, b) => a + b.drop_from_open_pct, 0) / broken.length) * 100) / 100
              : 0,
            heldCount: held.length,
            heldDownAtExitCount: heldDownAtExit.length,
            avgMoveWhenHeldPct: held.length > 0
              ? Math.round((held.reduce((a, b) => a + b.drop_from_open_pct, 0) / held.length) * 100) / 100
              : 0
          },
          durationSummary
        },
        trades
      });
    } catch (err: any) {
      res.status(502).json({ ok: false, error: `Stock short backtest failed: ${err?.message || 'Error'}` });
    }
  });

  // =========================================================================
  // Oracle Cloud Autonomous Database (OCI) Raw Tables Lakehouse (/api/db/*)
  // Zero SQLite — lands raw broker data directly in OCI RAW_* tables first
  // =========================================================================
  app.get('/api/db/stats', async (_req: Request, res: Response) => {
    if (!isOracleConfigured()) {
      res.json({
        ok: true,
        configured: false,
        connected: false,
        rawTablesReady: false,
        tables: Object.fromEntries(OCI_RAW_TABLES.map(t => [t, {
          exists: false,
          rows: 0,
          availableDays: 0,
          minDate: null,
          maxDate: null,
          monthlyCoverage: []
        }])),
        dateRange: { minDate: null, maxDate: null },
        recentRuns: [],
        error: 'OCI credentials not configured in .env (ORACLE_DB_USER, ORACLE_DB_PASSWORD, ORACLE_DB_DSN).'
      });
      return;
    }

    try {
      const oracleDb = getOracleLakehouseDb();
      const status = await oracleDb.getRawTableStatus();
      res.json({ ok: true, ...status });
    } catch (err: any) {
      res.json({
        ok: true,
        configured: true,
        connected: false,
        rawTablesReady: false,
        tables: Object.fromEntries(OCI_RAW_TABLES.map(t => [t, {
          exists: false,
          rows: 0,
          availableDays: 0,
          minDate: null,
          maxDate: null,
          monthlyCoverage: []
        }])),
        dateRange: { minDate: null, maxDate: null },
        recentRuns: [],
        error: err?.message || 'Could not query OCI raw table stats.'
      });
    }
  });

  app.post('/api/db/oracle/init-raw-tables', async (_req: Request, res: Response) => {
    if (!isOracleConfigured()) {
      res.status(400).json({
        ok: false,
        error: 'Missing OCI credentials in .env (ORACLE_DB_USER, ORACLE_DB_PASSWORD, ORACLE_DB_DSN).'
      });
      return;
    }

    try {
      const oracleDb = getOracleLakehouseDb();
      const result = await oracleDb.ensureRawTables();
      appLogger.log('MARKET_DB', 'OCI_INIT_RAW_TABLES', result);
      res.json({
        ok: result.errors.length === 0,
        ...result,
        message:
          result.errors.length > 0
            ? `Raw tables initialization completed with ${result.errors.length} error(s).`
            : `OCI Raw Tables ready: ${result.created.length} created, ${result.alreadyExists.length} already existed.`
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to create OCI raw tables.' });
    }
  });

  app.post('/api/db/oracle/test', async (req: Request, res: Response) => {
    const connectionMode = req.body?.connectionMode;
    if (connectionMode !== 'tls' && connectionMode !== 'mtls') {
      res.status(400).json({ ok: false, error: 'Choose either TLS or mTLS for the Oracle connection test.' });
      return;
    }

    const startedAt = Date.now();
    let oracleDb: OracleLakehouseDb | null = null;
    try {
      oracleDb = new OracleLakehouseDb({ connectionMode: connectionMode as OracleConnectionMode });
      const ok = await oracleDb.healthCheck();
      const latencyMs = Date.now() - startedAt;
      if (!ok) {
        res.status(502).json({ ok: false, latencyMs, error: 'Oracle health check returned unexpected result' });
        return;
      }
      const status = await oracleDb.getRawTableStatus();
      appLogger.log('MARKET_DB', 'ORACLE_HEALTH_CHECK_OK', { latencyMs, connectionMode, rawTablesReady: status.rawTablesReady });
      res.json({
        ok: true,
        latencyMs,
        connectionMode,
        rawTablesReady: status.rawTablesReady,
        message: `Connected to Oracle Cloud (${connectionMode === 'mtls' ? 'mTLS wallet' : 'TLS'}) in ${latencyMs} ms. Raw tables: ${status.rawTablesReady ? 'READY' : 'NOT CREATED YET'}.`
      });
    } catch (err: any) {
      const latencyMs = Date.now() - startedAt;
      appLogger.log('MARKET_DB', 'ORACLE_HEALTH_CHECK_ERR', { latencyMs, connectionMode, error: err?.message || String(err) });
      res.status(500).json({
        ok: false,
        latencyMs,
        error: err?.message || 'Failed to connect to Oracle Cloud Lakehouse'
      });
    } finally {
      if (oracleDb) {
        try {
          await oracleDb.close();
        } catch (err: any) {
          appLogger.log('MARKET_DB', 'ORACLE_HEALTH_CHECK_CLOSE_ERR', {
            connectionMode,
            error: err?.message || String(err)
          });
        }
      }
    }
  });

  app.get('/api/db/ddl', (req: Request, res: Response) => {
    const rawDialect = String(req.query.dialect || 'oracle-raw').toLowerCase();
    const dialect = rawDialect === 'oracle-curated' ? 'oracle-curated' : 'oracle-raw';
    let ddl = '';
    if (dialect === 'oracle-curated') {
      const curatedPath = path.resolve(__dirname, 'src', 'db', 'marketDataSchema.sql');
      ddl = fs.existsSync(curatedPath) ? fs.readFileSync(curatedPath, 'utf-8') : getOciRawSchemaSql();
    } else {
      ddl = getOciRawSchemaSql();
    }
    if (String(req.query.download || '') === '1') {
      res.setHeader('Content-Type', 'application/sql; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="oci_${dialect}.sql"`);
      res.send(ddl);
      return;
    }
    res.json({ ok: true, dialect, ddl });
  });

  app.get('/api/db/instruments', async (req: Request, res: Response) => {
    if (!isOracleConfigured()) {
      res.json({ ok: true, instruments: [] });
      return;
    }
    try {
      const instruments = await getOracleLakehouseDb().queryRawInstruments({
        search: String(req.query.search || ''),
        exchange: String(req.query.exchange || ''),
        limit: Number(req.query.limit || 150)
      });
      res.json({ ok: true, instruments });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to query OCI RAW_MSTOCK_SCRIP_MASTER' });
    }
  });

  app.get('/api/db/candles', async (req: Request, res: Response) => {
    if (!isOracleConfigured()) {
      res.json({ ok: true, candles: [] });
      return;
    }
    try {
      const candles = await getOracleLakehouseDb().queryRawCandles({
        symbol: String(req.query.symbol || ''),
        timeframe: String(req.query.timeframe || ''),
        startDate: String(req.query.startDate || ''),
        endDate: String(req.query.endDate || ''),
        limit: Number(req.query.limit || 200)
      });
      res.json({ ok: true, candles });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to query OCI RAW_MSTOCK_CANDLES' });
    }
  });

  app.post('/api/db/sync-cache', async (_req: Request, res: Response) => {
    if (!isOracleConfigured()) {
      res.status(400).json({ ok: false, error: 'Configure OCI credentials in .env first.' });
      return;
    }
    try {
      const oracleDb = getOracleLakehouseDb();
      await oracleDb.ensureRawTables();

      let scripFilesProcessed = 0;
      let instrumentsUpserted = 0;
      let candleFilesProcessed = 0;
      let candlesWritten = 0;

      const scripDir = path.resolve(process.cwd(), 'cache', 'scripmaster');
      if (fs.existsSync(scripDir)) {
        const files = fs.readdirSync(scripDir).filter(f => /^scripmaster_\d{4}-\d{2}-\d{2}\.json$/.test(f));
        for (const f of files) {
          try {
            const parsed = JSON.parse(fs.readFileSync(path.join(scripDir, f), 'utf-8'));
            const dateStr = parsed?.dateStr || f.replace('scripmaster_', '').replace('.json', '');
            const recs = Array.isArray(parsed?.records) ? parsed.records : [];
            if (recs.length > 0) {
              const r = await oracleDb.upsertRawScripMaster(recs, dateStr, 'MSTOCK');
              instrumentsUpserted += r.recordsUpserted;
              scripFilesProcessed++;
            }
          } catch {
            // skip unreadable snapshot
          }
        }
      }

      const candlesRoot = path.resolve(process.cwd(), 'cache', 'candles');
      if (fs.existsSync(candlesRoot)) {
        for (const exch of fs.readdirSync(candlesRoot)) {
          const exchDir = path.join(candlesRoot, exch);
          if (!fs.statSync(exchDir).isDirectory()) continue;
          for (const token of fs.readdirSync(exchDir)) {
            const tokDir = path.join(exchDir, token);
            if (!fs.statSync(tokDir).isDirectory()) continue;
            for (const file of fs.readdirSync(tokDir).filter(f => f.endsWith('.json'))) {
              try {
                const rawList = JSON.parse(fs.readFileSync(path.join(tokDir, file), 'utf-8'));
                if (!Array.isArray(rawList) || rawList.length === 0) continue;
                const tf = file.includes('_1D') ? '1D' : '1M';
                const r = await oracleDb.upsertRawCandles({
                  exchange: exch,
                  token,
                  tradingSymbol: token,
                  timeframe: tf,
                  dataSource: 'DISK_CACHE',
                  candles: rawList
                });
                candlesWritten += r.candlesWritten;
                candleFilesProcessed++;
              } catch {
                // skip unreadable candle cache
              }
            }
          }
        }
      }

      await oracleDb.recordRawIngestionRun({
        tradeDate: getIstDateStr(),
        dataSource: 'DISK_CACHE',
        runType: 'CACHE_TO_OCI_RAW',
        targetTable: 'RAW_MSTOCK_CANDLES',
        status: 'SUCCESS',
        instrumentsCount: instrumentsUpserted,
        rowsWritten: candlesWritten,
        details: { scripFilesProcessed, candleFilesProcessed }
      });

      appLogger.log('MARKET_DB', 'SYNC_CACHE_TO_OCI_RAW', { scripFilesProcessed, instrumentsUpserted, candleFilesProcessed, candlesWritten });
      res.json({ ok: true, scripFilesProcessed, instrumentsUpserted, candleFilesProcessed, candlesWritten });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to sync disk cache into OCI Raw Tables' });
    }
  });

  app.post('/api/db/import-csv', async (req: Request, res: Response) => {
    if (!isOracleConfigured()) {
      res.status(400).json({ ok: false, error: 'Configure OCI credentials in .env first.' });
      return;
    }

    try {
      const oracleDb = getOracleLakehouseDb();
      await oracleDb.ensureRawTables();

      const dataSource = String(req.body?.dataSource || 'MANUAL_CSV').trim().slice(0, 32);
      let rows: any[] = [];

      if (Array.isArray(req.body?.rows)) {
        rows = req.body.rows.slice(0, 10000);
      } else if (typeof req.body?.csvText === 'string') {
        const lines = req.body.csvText
          .split(/\r?\n/)
          .map((l: string) => l.trim())
          .filter(Boolean);
        if (lines.length < 2) {
          res.status(400).json({ ok: false, error: 'CSV must include a header row and at least one data row.' });
          return;
        }
        const headers = lines[0].split(',').map((h: string) => h.trim().toLowerCase());
        const idx = (names: string[]) => headers.findIndex((h: string) => names.includes(h));
        const iSym = idx(['symbol', 'trading_symbol', 'tradingsymbol']);
        const iExch = idx(['exchange', 'exchange_code']);
        const iDate = idx(['date', 'trade_date', 'tradedate', 'timestamp']);
        const iTime = idx(['time', 'candle_time']);
        const iTf = idx(['timeframe', 'interval']);
        const iOpen = idx(['open', 'open_price']);
        const iHigh = idx(['high', 'high_price']);
        const iLow = idx(['low', 'low_price']);
        const iClose = idx(['close', 'close_price']);
        const iVol = idx(['volume', 'vol']);
        const iOi = idx(['oi', 'open_interest', 'openinterest']);
        const iLot = idx(['lot_size', 'lotsize']);

        if (iSym < 0 || iDate < 0 || iOpen < 0 || iHigh < 0 || iLow < 0 || iClose < 0) {
          res.status(400).json({
            ok: false,
            error: 'CSV header must include symbol, trade_date (or date), open, high, low, close.'
          });
          return;
        }

        for (const line of lines.slice(1, 10001)) {
          const cols = line.split(',').map((c: string) => c.trim().replace(/^"|"$/g, ''));
          rows.push({
            symbol: cols[iSym],
            exchange: iExch >= 0 ? cols[iExch] : 'NSE',
            tradeDate: cols[iDate],
            candleTime: iTime >= 0 ? cols[iTime] : undefined,
            timeframe: iTf >= 0 ? cols[iTf] : '1D',
            open: Number(cols[iOpen]),
            high: Number(cols[iHigh]),
            low: Number(cols[iLow]),
            close: Number(cols[iClose]),
            volume: iVol >= 0 ? Number(cols[iVol] || 0) : 0,
            openInterest: iOi >= 0 ? Number(cols[iOi] || 0) : 0,
            lotSize: iLot >= 0 ? Number(cols[iLot] || 1) : 1
          });
        }
      } else {
        res.status(400).json({ ok: false, error: 'Provide csvText or rows array.' });
        return;
      }

      const byGroup = new Map<string, { exchange: string; symbol: string; timeframe: string; lotSize: number; candles: any[] }>();
      for (const r of rows) {
        if (!r.symbol || !Number.isFinite(r.open) || !Number.isFinite(r.close)) continue;
        const sym = String(r.symbol).trim().toUpperCase();
        const exch = String(r.exchange || 'NSE').trim().toUpperCase();
        const tf = String(r.timeframe || '1D').trim().toUpperCase();
        const ts = r.candleTime ? `${r.tradeDate}T${r.candleTime}` : String(r.tradeDate);
        const key = `${exch}|${sym}|${tf}`;
        if (!byGroup.has(key)) {
          byGroup.set(key, { exchange: exch, symbol: sym, timeframe: tf, lotSize: Number(r.lotSize || 1), candles: [] });
        }
        byGroup.get(key)!.candles.push([ts, r.open, r.high, r.low, r.close, r.volume || 0, r.openInterest || 0]);
      }

      let candlesWritten = 0;
      const batchId = `CSV_${Date.now()}`;
      for (const grp of byGroup.values()) {
        const resUpsert = await oracleDb.upsertRawCandles({
          exchange: grp.exchange,
          token: grp.symbol,
          tradingSymbol: grp.symbol,
          underlyingSymbol: grp.symbol.replace(/-EQ$/i, ''),
          timeframe: grp.timeframe,
          dataSource,
          candles: grp.candles,
          lotSize: grp.lotSize,
          batchId
        });
        candlesWritten += resUpsert.candlesWritten;
      }

      await oracleDb.recordRawIngestionRun({
        tradeDate: getIstDateStr(),
        dataSource,
        runType: 'CSV_IMPORT',
        targetTable: 'RAW_MSTOCK_CANDLES',
        status: 'SUCCESS',
        instrumentsCount: byGroup.size,
        rowsWritten: candlesWritten,
        details: { batchId }
      });

      appLogger.log('MARKET_DB', 'IMPORT_CSV_CANDLES_OCI', { dataSource, instrumentsCount: byGroup.size, candlesWritten });
      res.json({ ok: true, instrumentsCount: byGroup.size, candlesWritten });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'CSV import to OCI failed' });
    }
  });

  app.post('/api/db/capture-daily', requireAuthenticatedSession, async (req: Request, res: Response) => {
    if (!isOracleConfigured()) {
      res.status(400).json({ ok: false, error: 'Configure OCI credentials in .env first.' });
      return;
    }

    const session: MStockSession = (req as any).mstockSession;
    const startDate = String(req.body?.startDate || getIstDateStr(-7)).trim();
    const endDate = String(req.body?.endDate || getIstDateStr()).trim();
    const rawSymbols: string[] = Array.isArray(req.body?.symbols) && req.body.symbols.length > 0
      ? req.body.symbols.map((s: any) => String(s).trim().toUpperCase()).filter(Boolean).slice(0, 50)
      : NIFTY_50_SYMBOLS;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || startDate > endDate) {
      res.status(400).json({ ok: false, error: 'Valid YYYY-MM-DD startDate <= endDate required.' });
      return;
    }

    const startedAtUtc = new Date().toISOString();
    try {
      const oracleDb = getOracleLakehouseDb();
      await oracleDb.ensureRawTables();

      const scrip = await getOrFetchScripMaster(session, Boolean(req.body?.refreshScripMaster));
      let symbolsStored = 0;
      let candlesStored = 0;
      const errors: string[] = [];
      const batchId = `DAILY_${endDate}_${Date.now()}`;

      for (const sym of rawSymbols) {
        const found = findNseEquityScripRecord(scrip, sym);
        if (!found?.token) {
          errors.push(`${sym}: NSE token not found`);
          continue;
        }

        let rawList: any[] = [];
        try {
          if (session.apiType === 'typea') {
            const url = `${MSTOCK_BASE_URL}/openapi/typea/instruments/historical/NSE/${found.token}/day?from=${startDate}&to=${endDate}`;
            const resp = await httpsJsonRequest('GET', url, buildMStockAuthHeaders(session));
            const json: any = resp.data;
            if (resp.ok) {
              rawList = Array.isArray(json?.data?.candles) ? json.data.candles : Array.isArray(json?.data) ? json.data : [];
            }
          } else {
            const resp = await callMStockTypeBApi(
              session,
              buildMStockTypeBHistoricalRequest('NSE', found.token, 'ONE_DAY', startDate, endDate)
            );
            const d = resp?.data?.data;
            rawList = Array.isArray(d?.candles) ? d.candles : Array.isArray(d) ? d : [];
          }

          if (rawList.length > 0) {
            const dbRes = await oracleDb.upsertRawCandles({
              exchange: 'NSE',
              token: found.token,
              tradingSymbol: `${sym}-EQ`,
              underlyingSymbol: sym,
              timeframe: '1D',
              dataSource: 'MSTOCK',
              candles: rawList,
              lotSize: found.lotSize || 1,
              batchId
            });
            candlesStored += dbRes.candlesWritten;
            symbolsStored++;
          }
        } catch (symErr: any) {
          errors.push(`${sym}: ${symErr?.message || 'fetch failed'}`);
        }
      }

      await oracleDb.recordRawIngestionRun({
        tradeDate: endDate,
        dataSource: 'MSTOCK',
        runType: 'DAILY_CANDLES',
        targetTable: 'RAW_MSTOCK_CANDLES',
        status: errors.length > 0 && candlesStored === 0 ? 'FAILED' : errors.length > 0 ? 'PARTIAL' : 'SUCCESS',
        instrumentsCount: symbolsStored,
        rowsWritten: candlesStored,
        startedAtUtc,
        details: { batchId, startDate, endDate, requestedSymbols: rawSymbols.length, errorSample: errors.slice(0, 10) }
      });

      res.json({
        ok: true,
        startDate,
        endDate,
        symbolsStored,
        candlesStored,
        errors
      });
    } catch (err: any) {
      res.status(502).json({ ok: false, error: `Daily candle capture to OCI failed: ${err?.message || 'Error'}` });
    }
  });

  app.get('/api/db/export', async (req: Request, res: Response) => {
    if (!isOracleConfigured()) {
      res.status(400).json({ ok: false, error: 'Configure OCI credentials in .env first.' });
      return;
    }
    const rawTable = String(req.query.table || 'RAW_MSTOCK_CANDLES').toUpperCase();
    if (!OCI_RAW_TABLES.includes(rawTable as OciRawTableName)) {
      res.status(400).json({ ok: false, error: `Invalid table. Allowed: ${OCI_RAW_TABLES.join(', ')}` });
      return;
    }
    try {
      const format = String(req.query.format || 'sql').toLowerCase() === 'csv' ? 'csv' : 'sql';
      const limit = Number(req.query.limit || 5000);
      const exported = await getOracleLakehouseDb().exportRawTable(rawTable as OciRawTableName, format, limit);
      res.setHeader('Content-Type', exported.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
      res.send(exported.content);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'OCI table export failed' });
    }
  });

  // Mount Vite middleware in dev OR serve built dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { port: Number(process.env.VITE_HMR_PORT || 24679) }
      },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    startLivePeTradeMonitor();
    appLogger.log('SYSTEM', 'SERVER_STARTED', {
      port,
      liveTradingEnabled: LIVE_TRADING_ENABLED,
      genericOrderRoutesBlocked: true
    });
    console.log(`Server listening on http://0.0.0.0:${port} (MStock live strategy orders ${LIVE_TRADING_ENABLED ? 'opt-in enabled' : 'disabled'})`);
  });
}

createServer().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
