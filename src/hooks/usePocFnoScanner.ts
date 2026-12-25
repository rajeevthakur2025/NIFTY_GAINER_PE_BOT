import { useCallback, useEffect, useRef, useState } from 'react';
import { apiJson } from '../utils/apiClient';
import type { FnoPocMarketMover } from '../utils/mstockMarketMovers';
import type { FnoPocDbMover, FnoPocDbUnavailable } from '../utils/fnoPocDbRanking';
import {
  getPocFnoExitReason,
  getPocFnoEntryBlockReason,
  getPocFnoPaperEntryModeBlockReason,
  getPocFnoIstClock,
  getPocFnoScanWindowDurationMinutes,
  getPocFnoUnpersistedPaperTrades,
  getPocFnoWindowEndMs,
  isValidPocFnoScanWindow,
  POC_FNO_MAX_CANDIDATES,
  POC_FNO_DEFAULT_END_TIME,
  POC_FNO_DEFAULT_START_TIME,
  POC_FNO_MAX_QUOTE_AGE_MS,
  POC_FNO_PROFIT_TARGET_RUPEES,
  POC_FNO_MAX_LOSS_RUPEES,
  POC_FNO_PAPER_TRADING_DEFAULT_ENABLED
} from '../utils/pocFnoScanner';
import {
  logPocFnoPaperDiagnostic,
  type PocFnoDiagnosticReasonCode
} from '../utils/pocFnoDiagnostics';

export type POCFnoMode = 'MStock Provided' | 'DB OHLC + MStock LTP';
export type POCFnoMover = FnoPocMarketMover | FnoPocDbMover;

export interface DirectionResults {
  direction: 'G' | 'L';
  providerResultCount?: number;
  matchedFnoCount?: number;
  invalidEligibleSymbols?: string[];
  ranked: POCFnoMover[];
}

export interface POCFnoScanCandidate {
  rank: number;
  symbol: string;
  instrumentToken: string;
  changePct: number;
}

export interface POCFnoScanSnapshot {
  scanId: string;
  mode: POCFnoMode;
  scanStartTime: string;
  scanEndTime: string;
  capturedAt: string;
  topLosers: POCFnoScanCandidate[];
}

export interface POCFnoResponse {
  ok: boolean;
  mode: POCFnoMode;
  marketDate: string;
  previousCloseDate?: string;
  receivedAt: string;
  eligibleFnoCount: number;
  availableCount?: number;
  missingCloseCount?: number;
  missingQuoteCount?: number;
  universe: string[];
  gainers: DirectionResults;
  losers: DirectionResults;
  unavailable?: FnoPocDbUnavailable[];
  dataNotice: string;
  scan?: POCFnoScanSnapshot | null;
  error?: string;
}

export interface POCFnoWatchCandidate {
  rank: number;
  symbol: string;
  changePct: number;
  instrumentToken: string;
  openingPrice: number | null;
  spotLtp: number | null;
  stockCandleAsOfMs: number | null;
  signal: boolean;
  canEnter: boolean;
  peContract: {
    symbol: string;
    token: string;
    strike: number;
    expiry: string;
    lotSize: number;
  } | null;
  peLtp: number | null;
  peLtpTimestamp: number | null;
  error: string | null;
}

interface POCFnoWatchResponse {
  ok: boolean;
  scanId: string;
  marketDate: string;
  scanStartTime: string;
  scanEndTime: string;
  receivedAt: string;
  spotQuoteReceivedAtMs: number | null;
  optionPriceTimestamps: Record<string, number>;
  candidates: POCFnoWatchCandidate[];
  optionPrices: Record<string, number>;
  dataNotice: string;
}

export interface POCFnoPaperTrade {
  id: string;
  scanId: string;
  marketDate: string;
  symbol: string;
  rank: number;
  changePct: number;
  peSymbol: string;
  peToken: string;
  lotSize: number;
  quantity: number;
  entryPrice: number;
  currentPrice: number | null;
  entryAtMs: number;
  exitAtMs: number;
  status: 'OPEN' | 'CLOSED';
  exitPrice: number | null;
  exitAtMsActual: number | null;
  exitReason: string | null;
  pnl: number | null;
  lastPriceAtMs: number | null;
  lastPriceSource: string | null;
}

interface PocLiveTrade {
  id: string;
  underlyingSymbol: string;
  peSymbol: string;
  peToken: string;
  strategyType: string;
  rank: number;
  quantity: number;
  status: string;
  entryAveragePrice: number | null;
  currentPrice: number | null;
  currentPriceAsOfMs?: number | null;
  entryAtMs: number;
  exitAtMs: number;
  exitAveragePrice: number | null;
  exitReason: string | null;
  error: string | null;
}

type PocScanState = 'IDLE' | 'SCHEDULED' | 'CAPTURING' | 'ACTIVE' | 'ENDED' | 'FAILED';

interface PersistedPocState {
  mode: POCFnoMode;
  scanStartTime: string;
  scanEndTime: string;
  result: POCFnoResponse | null;
  scan: POCFnoScanSnapshot | null;
  scanDate: string | null;
  scanState: PocScanState;
  recoveryNotice: string | null;
  entriesStopped: boolean;
  paperTrades: POCFnoPaperTrade[];
}

type PocStateStorageStatus = 'RESTORED' | 'EMPTY' | 'READ_FAILED' | 'INVALID_FORMAT' | 'UNAVAILABLE';
type InitialPersistedPocState = PersistedPocState & { storageStatus: PocStateStorageStatus };

const STORAGE_KEY = 'poc-fno-scanner-state-v1';

function getDefaultPersistedPocState(): PersistedPocState {
  return {
    mode: 'MStock Provided',
    scanStartTime: POC_FNO_DEFAULT_START_TIME,
    scanEndTime: POC_FNO_DEFAULT_END_TIME,
    result: null,
    scan: null,
    scanDate: null,
    scanState: 'IDLE',
    recoveryNotice: null,
    entriesStopped: false,
    paperTrades: []
  };
}

export function parsePersistedPocState(stored: string | null): InitialPersistedPocState {
  const defaults = getDefaultPersistedPocState();
  if (stored === null) return { ...defaults, storageStatus: 'EMPTY' };
  try {
    const saved = JSON.parse(stored);
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
      return { ...defaults, storageStatus: 'INVALID_FORMAT' };
    }
    const mode: POCFnoMode = saved.mode === 'DB OHLC + MStock LTP' ? saved.mode : 'MStock Provided';
    const scanStartTime = String(saved.scanStartTime || defaults.scanStartTime);
    const scanEndTime = String(saved.scanEndTime || defaults.scanEndTime);
    const savedScanState: PocScanState = ['SCHEDULED', 'CAPTURING', 'ACTIVE', 'ENDED', 'FAILED'].includes(saved.scanState)
      ? saved.scanState
      : 'IDLE';
    const scan = saved.scan && typeof saved.scan === 'object' ? saved.scan as POCFnoScanSnapshot : null;
    const hasUsableSnapshot = Boolean(
      scan && typeof scan.scanId === 'string' && scan.scanId.length > 0 &&
      Array.isArray(scan.topLosers) && scan.topLosers.length > 0
    );
    const paperTrades = Array.isArray(saved.paperTrades) ? saved.paperTrades : [];
    const openPaperTradeCount = paperTrades.filter((trade: POCFnoPaperTrade) => trade?.status === 'OPEN').length;
    let scanState = savedScanState;
    let recoveryNotice = typeof saved.recoveryNotice === 'string' ? saved.recoveryNotice : null;
    if (savedScanState === 'CAPTURING') {
      scanState = 'FAILED';
      recoveryNotice = 'The page reloaded while the ranking snapshot was being captured. No confirmed snapshot was saved; schedule a new scan. Saved paper positions remain available below.';
    } else if (savedScanState === 'ACTIVE' && !hasUsableSnapshot) {
      scanState = 'FAILED';
      recoveryNotice = 'The saved scan was marked active, but its snapshot ID is unavailable in this browser. Schedule a new scan; saved paper positions remain available below.';
    } else if (savedScanState === 'ACTIVE' && !recoveryNotice) {
      recoveryNotice = `Recovered scan ${scan!.scanId.slice(0, 8)} from this browser. Its server snapshot and fresh market data must be verified before entries are available; live entries still require your explicit confirmation.${openPaperTradeCount ? ` Restored ${openPaperTradeCount} open paper position${openPaperTradeCount === 1 ? '' : 's'}.` : ''}`;
    } else if (savedScanState === 'SCHEDULED' && !recoveryNotice) {
      recoveryNotice = `Recovered the scheduled scan for ${String(saved.scanDate || 'today')} at ${scanStartTime} IST. It will only capture at the configured start time.`;
    } else if (savedScanState === 'ENDED' && !recoveryNotice && (scan || openPaperTradeCount > 0)) {
      recoveryNotice = `Restored the completed scan and saved paper-trade history${openPaperTradeCount ? `, including ${openPaperTradeCount} open paper position${openPaperTradeCount === 1 ? '' : 's'}` : ''}.`;
    }
    return {
      mode,
      scanStartTime,
      scanEndTime,
      result: saved.result || null,
      scan,
      scanDate: typeof saved.scanDate === 'string' ? saved.scanDate : null,
      scanState,
      recoveryNotice,
      entriesStopped: Boolean(saved.entriesStopped),
      paperTrades,
      storageStatus: 'RESTORED'
    };
  } catch {
    return { ...defaults, storageStatus: 'READ_FAILED' };
  }
}

function readPersistedState(): InitialPersistedPocState {
  if (typeof window === 'undefined') return { ...getDefaultPersistedPocState(), storageStatus: 'UNAVAILABLE' };
  try {
    return parsePersistedPocState(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return { ...getDefaultPersistedPocState(), storageStatus: 'READ_FAILED' };
  }
}

class PocFnoEntryCheckError extends Error {
  constructor(readonly reasonCode: PocFnoDiagnosticReasonCode, message: string) {
    super(message);
    this.name = 'PocFnoEntryCheckError';
  }
}

function getEntryDiagnosticFacts(candidate: POCFnoWatchCandidate | null, now: number) {
  return {
    rank: candidate?.rank,
    quoteAgeMs: candidate?.peLtpTimestamp ? now - candidate.peLtpTimestamp : null,
    signalEligible: Boolean(candidate?.signal),
    entryEligible: Boolean(candidate?.canEnter),
    hasPeContract: Boolean(candidate?.peContract),
    hasPePrice: typeof candidate?.peLtp === 'number' && Number.isFinite(candidate.peLtp) && candidate.peLtp > 0,
    hasPeTimestamp: typeof candidate?.peLtpTimestamp === 'number' && Number.isFinite(candidate.peLtpTimestamp)
  };
}

function getSafeStorageErrorName(error: unknown): 'QuotaExceededError' | 'SecurityError' | 'UnknownStorageError' {
  const name = error && typeof error === 'object' && 'name' in error ? String(error.name) : '';
  return name === 'QuotaExceededError' || name === 'SecurityError' ? name : 'UnknownStorageError';
}

function logPaperPositionExit(
  trade: POCFnoPaperTrade,
  exitReason: 'STOP_LOSS' | 'PROFIT_TARGET' | 'TIME_LIMIT',
  exitPrice: number | null,
  pnl: number | null,
  priceTimestampMs: number | null,
  eventAtMs: number
): void {
  logPocFnoPaperDiagnostic('POC_FNO_PAPER_POSITION_EXITED', {
    scanId: trade.scanId,
    marketDate: trade.marketDate,
    symbol: trade.symbol,
    eventAtMs
  }, {
    paperTradeStatus: 'CLOSED',
    exitReason,
    entryPrice: trade.entryPrice,
    exitPrice,
    quantity: trade.quantity,
    pnl,
    priceTimestampMs
  });
}

async function requestPocApi<T extends { ok?: boolean; error?: string }>(
  sessionToken: string,
  path: string,
  label: string,
  init?: RequestInit
): Promise<T> {
  const { response, data } = await apiJson<T>(path, label, {
    ...init,
    headers: {
      ...(init?.headers || {}),
      Authorization: `Bearer ${sessionToken}`
    }
  });
  if (!response.ok || !data?.ok) {
    throw new Error(data?.error || `${label} failed (HTTP ${response.status}).`);
  }
  return data;
}

export function usePocFnoScanner(sessionToken: string | null) {
  const [initialState] = useState(readPersistedState);
  const [mode, setModeState] = useState(initialState.mode);
  const [scanStartTime, setScanStartTime] = useState(initialState.scanStartTime);
  const [scanEndTime, setScanEndTime] = useState(initialState.scanEndTime);
  const [result, setResult] = useState<POCFnoResponse | null>(initialState.result);
  const [scan, setScan] = useState<POCFnoScanSnapshot | null>(initialState.scan);
  const [scanDate, setScanDate] = useState<string | null>(initialState.scanDate);
  const [scanState, setScanState] = useState<PocScanState>(initialState.scanState);
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(initialState.recoveryNotice);
  const [entriesStopped, setEntriesStopped] = useState(initialState.entriesStopped);
  const [paperTrades, setPaperTrades] = useState<POCFnoPaperTrade[]>(initialState.paperTrades);
  const [paperTradingEnabled, setPaperTradingEnabled] = useState(POC_FNO_PAPER_TRADING_DEFAULT_ENABLED);
  const [watch, setWatch] = useState<POCFnoWatchResponse | null>(null);
  const [liveTrades, setLiveTrades] = useState<PocLiveTrade[]>([]);
  const [liveTradingEnabled, setLiveTradingEnabled] = useState(false);
  const [loading, setLoading] = useState(false);
  const [watchLoading, setWatchLoading] = useState(false);
  const [actionSymbol, setActionSymbol] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [watchError, setWatchError] = useState<string | null>(null);
  const captureInFlight = useRef(false);
  const watchInFlight = useRef(false);
  const watchResultRef = useRef<POCFnoWatchResponse | null>(null);
  const watchWaitersRef = useRef<Array<(response: POCFnoWatchResponse | null) => void>>([]);
  const hydrationLoggedRef = useRef(false);
  const paperTradingEnabledRef = useRef(POC_FNO_PAPER_TRADING_DEFAULT_ENABLED);
  const persistedPaperTradeIdsRef = useRef(new Set(initialState.paperTrades.map(trade => trade.id)));
  const persistenceFailureKeysRef = useRef(new Set<string>());
  const loggedPaperExitKeysRef = useRef(new Set<string>());

  const openPaperTrades = paperTrades.filter(trade => trade.status === 'OPEN');
  const openLiveTrades = liveTrades.filter(trade => !['CLOSED', 'ENTRY_REJECTED', 'ENTRY_CANCELLED'].includes(trade.status));
  const hasOpenPositions = openPaperTrades.length > 0 || openLiveTrades.length > 0;
  const canChangeMode = !['SCHEDULED', 'CAPTURING', 'ACTIVE'].includes(scanState) && !hasOpenPositions;

  const enablePaperTrading = useCallback(() => {
    paperTradingEnabledRef.current = true;
    setPaperTradingEnabled(true);
  }, []);

  const disablePaperTrading = useCallback(() => {
    paperTradingEnabledRef.current = false;
    setPaperTradingEnabled(false);
  }, []);

  useEffect(() => {
    if (hydrationLoggedRef.current) return;
    hydrationLoggedRef.current = true;
    const openTradeCount = initialState.paperTrades.filter(trade => trade.status === 'OPEN').length;
    logPocFnoPaperDiagnostic('POC_FNO_STATE_HYDRATED', {
      scanId: initialState.scan?.scanId,
      marketDate: initialState.scanDate,
      eventAtMs: Date.now()
    }, {
      mode: initialState.mode,
      storageStatus: initialState.storageStatus,
      paperTradeCount: initialState.paperTrades.length,
      openPaperTradeCount: openTradeCount,
      closedPaperTradeCount: initialState.paperTrades.length - openTradeCount
    }, initialState.storageStatus === 'READ_FAILED' ? 'WARN' : 'INFO');
    for (const trade of initialState.paperTrades) {
      if (!trade || typeof trade.scanId !== 'string' || typeof trade.marketDate !== 'string' || typeof trade.symbol !== 'string') continue;
      logPocFnoPaperDiagnostic('POC_FNO_PAPER_TRADE_HYDRATED', {
        scanId: trade.scanId,
        marketDate: trade.marketDate,
        symbol: trade.symbol,
        eventAtMs: Date.now()
      }, {
        paperTradeStatus: trade.status === 'OPEN' ? 'OPEN' : 'CLOSED',
        paperTradePresent: true,
        entryPrice: Number.isFinite(trade.entryPrice) ? trade.entryPrice : undefined,
        quantity: Number.isFinite(trade.quantity) ? trade.quantity : undefined,
        pnl: Number.isFinite(trade.pnl) ? trade.pnl : null
      });
    }
  }, [initialState]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
        mode,
        scanStartTime,
        scanEndTime,
        result,
        scan,
        scanDate,
        scanState,
        recoveryNotice,
        entriesStopped,
        paperTrades
      } satisfies PersistedPocState));
      persistenceFailureKeysRef.current.clear();
      for (const trade of getPocFnoUnpersistedPaperTrades(paperTrades, persistedPaperTradeIdsRef.current)) {
        persistedPaperTradeIdsRef.current.add(trade.id);
        logPocFnoPaperDiagnostic('POC_FNO_PAPER_TRADE_PERSISTED', {
          scanId: trade.scanId,
          marketDate: trade.marketDate,
          symbol: trade.symbol,
          eventAtMs: Date.now()
        }, {
          paperTradeStatus: trade.status,
          paperTradePresent: true,
          entryPrice: trade.entryPrice,
          quantity: trade.quantity
        });
      }
    } catch (storageError) {
      setError('POC scan state could not be saved in this browser. Keep this page open while monitoring paper positions.');
      const unsavedTrades = getPocFnoUnpersistedPaperTrades(paperTrades, persistedPaperTradeIdsRef.current);
      const storageErrorName = getSafeStorageErrorName(storageError);
      if (unsavedTrades.length) {
        for (const trade of unsavedTrades) {
          const failureKey = `${trade.scanId}:${trade.symbol}`;
          if (persistenceFailureKeysRef.current.has(failureKey)) continue;
          persistenceFailureKeysRef.current.add(failureKey);
          logPocFnoPaperDiagnostic('POC_FNO_STATE_PERSIST_FAILED', {
            scanId: trade.scanId,
            marketDate: trade.marketDate,
            symbol: trade.symbol,
            eventAtMs: Date.now()
          }, {
            reasonCode: 'LOCAL_STORAGE_WRITE_FAILED',
            storageErrorName,
            paperTradeStatus: trade.status,
            paperTradePresent: true,
            entryPrice: trade.entryPrice,
            quantity: trade.quantity
          }, 'ERROR');
        }
      } else if (!persistenceFailureKeysRef.current.has('state')) {
        persistenceFailureKeysRef.current.add('state');
        logPocFnoPaperDiagnostic('POC_FNO_STATE_PERSIST_FAILED', {
          scanId: scan?.scanId,
          marketDate: scanDate,
          eventAtMs: Date.now()
        }, {
          reasonCode: 'LOCAL_STORAGE_WRITE_FAILED',
          storageErrorName
        }, 'ERROR');
      }
    }
  }, [mode, scanStartTime, scanEndTime, result, scan, scanDate, scanState, recoveryNotice, entriesStopped, paperTrades]);

  useEffect(() => {
    if (scanState !== 'ACTIVE' || !scanDate) return;
    const now = getPocFnoIstClock();
    if (now.date !== scanDate || now.time >= scanEndTime) {
      setEntriesStopped(true);
      setScanState('ENDED');
      setWatch(null);
    }
  }, []);

  const refreshLiveTrades = useCallback(async () => {
    if (!sessionToken) return;
    try {
      const data = await requestPocApi<{ ok: boolean; liveTradingEnabled: boolean; trades: PocLiveTrade[] }>(
        sessionToken,
        '/api/mstock/fno-poc/live-pe-trades',
        'POC F&O live trades'
      );
      setLiveTradingEnabled(Boolean(data.liveTradingEnabled));
      setLiveTrades(Array.isArray(data.trades) ? data.trades : []);
    } catch (requestError: any) {
      setWatchError(requestError?.message || 'POC F&O live-trade status could not be refreshed.');
    }
  }, [sessionToken]);

  useEffect(() => {
    void refreshLiveTrades();
  }, [refreshLiveTrades]);

  const setMode = useCallback((nextMode: POCFnoMode) => {
    if (!canChangeMode) return;
    setModeState(nextMode);
    setResult(null);
    setScan(null);
    setWatch(null);
    setScanDate(null);
    setScanState('IDLE');
    setRecoveryNotice(null);
    setEntriesStopped(false);
    setError(null);
    setWatchError(null);
  }, [canChangeMode]);

  const loadMovers = useCallback(async () => {
    if (!sessionToken || loading || !canChangeMode) return;
    setLoading(true);
    setError(null);
    try {
      const path = mode === 'MStock Provided'
        ? '/api/mstock/fno-poc/mstock-provided'
        : '/api/mstock/fno-poc/db-ltp';
      const data = await requestPocApi<POCFnoResponse>(sessionToken, path, `F&O POC ${mode}`);
      setResult(data);
    } catch (requestError: any) {
      setResult(null);
      setError(requestError?.message || 'F&O movers could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [sessionToken, loading, canChangeMode, mode]);

  const captureScan = useCallback(async (date: string) => {
    if (!sessionToken || captureInFlight.current) return;
    captureInFlight.current = true;
    setScanState('CAPTURING');
    setLoading(true);
    setError(null);
    try {
      const path = mode === 'MStock Provided'
        ? '/api/mstock/fno-poc/mstock-provided'
        : '/api/mstock/fno-poc/db-ltp';
      const query = new URLSearchParams({ scanStartTime, scanEndTime });
      const data = await requestPocApi<POCFnoResponse>(
        sessionToken,
        `${path}?${query.toString()}`,
        `POC F&O ${mode} scan snapshot`
      );
      setResult(data);
      if (!data.scan?.scanId || data.scan.topLosers.length === 0) {
        throw new Error('The selected source returned no eligible losing F&O stocks for the top-five snapshot.');
      }
      setScan(data.scan);
      setRecoveryNotice(null);
      const now = getPocFnoIstClock();
      const hasWindowEnded = now.date !== date || now.time >= scanEndTime;
      setScanState(hasWindowEnded ? 'ENDED' : 'ACTIVE');
      setEntriesStopped(hasWindowEnded);
      setWatchError(null);
    } catch (requestError: any) {
      setScanState('FAILED');
      setScan(null);
      setRecoveryNotice('The ranking snapshot could not be completed. This attempt will not be resumed after a reload; review the current error and schedule a new scan. Saved paper-trade history is retained.');
      setError(requestError?.message || 'The POC F&O scan snapshot could not be captured.');
    } finally {
      captureInFlight.current = false;
      setLoading(false);
    }
  }, [sessionToken, mode, scanStartTime, scanEndTime]);

  const startScan = useCallback(async () => {
    if (!sessionToken || !canChangeMode) return;
    setError(null);
    setWatchError(null);
    if (!isValidPocFnoScanWindow(scanStartTime, scanEndTime)) {
      setError('Choose a start from 09:15–15:29 IST and an end later than start, no later than 15:30 IST.');
      return;
    }
    const now = getPocFnoIstClock();
    if (now.time > scanStartTime || now.time >= scanEndTime) {
      setError(`The configured ${scanStartTime} IST start has passed; select a future start and schedule a new scan.`);
      return;
    }
    setScan(null);
    setWatch(null);
    setResult(null);
    setScanDate(now.date);
    setRecoveryNotice(null);
    setEntriesStopped(false);
    setScanState(now.time === scanStartTime ? 'CAPTURING' : 'SCHEDULED');
    if (now.time === scanStartTime) await captureScan(now.date);
  }, [sessionToken, canChangeMode, scanStartTime, scanEndTime, captureScan]);

  useEffect(() => {
    if (scanState !== 'SCHEDULED' || !scanDate || !sessionToken) return;
    const timer = window.setInterval(() => {
      const now = getPocFnoIstClock();
      if (now.date !== scanDate) {
        setScanState('FAILED');
        setRecoveryNotice('The scheduled scan date passed before its start time. Select a future window and schedule again.');
        setError('The scheduled scan date passed before its start time. Schedule a new scan.');
      } else if (now.time === scanStartTime) {
        void captureScan(scanDate);
      } else if (now.time > scanStartTime) {
        setScanState('FAILED');
        setRecoveryNotice(`The ${scanStartTime} IST start minute was missed. No later ranking was substituted; select a future start and schedule again.`);
        setError(`The ${scanStartTime} IST start minute was missed; the scan will not substitute a later ranking.`);
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [scanState, scanDate, sessionToken, scanStartTime, captureScan]);

  const requestWatch = useCallback(async (): Promise<POCFnoWatchResponse | null> => {
    if (!sessionToken || !scan?.scanId) return null;
    if (watchInFlight.current) {
      return new Promise(resolve => watchWaitersRef.current.push(resolve));
    }
    watchInFlight.current = true;
    watchResultRef.current = null;
    setWatchLoading(true);
    try {
      const optionTokens = Array.from(new Set([
        ...paperTrades.filter(trade => trade.status === 'OPEN').map(trade => trade.peToken),
        ...liveTrades.filter(trade => !['CLOSED', 'ENTRY_REJECTED', 'ENTRY_CANCELLED'].includes(trade.status)).map(trade => trade.peToken)
      ])).slice(0, POC_FNO_MAX_CANDIDATES * 2);
      const query = new URLSearchParams({ scanId: scan.scanId });
      if (optionTokens.length) query.set('optionTokens', optionTokens.join(','));
      const data = await requestPocApi<POCFnoWatchResponse>(
        sessionToken,
        `/api/mstock/fno-poc/watch?${query.toString()}`,
        'POC F&O live scan update'
      );
      watchResultRef.current = data;
      setWatch(data);
      setWatchError(null);
      const now = Date.now();
      const updatePaperTrade = (trade: POCFnoPaperTrade): POCFnoPaperTrade => {
        if (trade.status !== 'OPEN') return trade;
        const quote = data.optionPrices[trade.peToken];
        const quoteAt = data.optionPriceTimestamps[trade.peToken] ?? null;
        const freshQuote = typeof quote === 'number' && quote > 0 && quoteAt !== null &&
          quoteAt >= trade.entryAtMs && now - quoteAt >= 0 && now - quoteAt <= POC_FNO_MAX_QUOTE_AGE_MS &&
          data.marketDate === trade.marketDate;
        const currentPrice = freshQuote ? quote : trade.currentPrice;
        const exitReason = getPocFnoExitReason(
          trade.entryPrice,
          freshQuote ? quote : null,
          trade.quantity,
          trade.exitAtMs,
          now
        );
        if (exitReason) {
          const exitPrice = currentPrice;
          const pnl = exitPrice === null ? null : Number(((exitPrice - trade.entryPrice) * trade.quantity).toFixed(2));
          const exitReasonText = exitReason === 'STOP_LOSS'
            ? `PE position P&L reached -₹${POC_FNO_MAX_LOSS_RUPEES} stop-loss.`
            : exitReason === 'PROFIT_TARGET'
              ? `PE position P&L reached ₹${POC_FNO_PROFIT_TARGET_RUPEES} profit target.`
              : freshQuote
                ? `Selected scan end reached; closed at the latest valid MStock PE quote (${new Date(quoteAt!).toISOString()}).`
                : trade.lastPriceAtMs
                  ? `Selected scan end reached; closed at the last valid MStock PE quote (${new Date(trade.lastPriceAtMs).toISOString()}).`
                  : 'Selected scan end reached; no valid PE quote was available to price this paper exit.';
          return {
            ...trade,
            currentPrice,
            status: 'CLOSED',
            exitPrice,
            exitAtMsActual: now,
            exitReason: exitReasonText,
            pnl,
            lastPriceAtMs: freshQuote ? quoteAt : trade.lastPriceAtMs,
            lastPriceSource: freshQuote ? 'MStock LTP' : trade.lastPriceSource
          };
        }
        return freshQuote
          ? { ...trade, currentPrice: quote, lastPriceAtMs: quoteAt, lastPriceSource: 'MStock LTP' }
          : trade;
      };
      const projectedPaperTrades = paperTrades.map(updatePaperTrade);
      for (let index = 0; index < paperTrades.length; index += 1) {
        const previous = paperTrades[index];
        const updated = projectedPaperTrades[index];
        const exitKey = `${previous.scanId}:${previous.symbol}`;
        if (previous.status !== 'OPEN' || updated.status !== 'CLOSED' || loggedPaperExitKeysRef.current.has(exitKey)) continue;
        const reason = getPocFnoExitReason(
          previous.entryPrice,
          updated.currentPrice,
          previous.quantity,
          previous.exitAtMs,
          now
        );
        if (!reason) continue;
        loggedPaperExitKeysRef.current.add(exitKey);
        logPaperPositionExit(
          previous,
          reason,
          updated.exitPrice,
          updated.pnl,
          updated.lastPriceAtMs,
          now
        );
      }
      setPaperTrades(current => current.map(updatePaperTrade));
      const clock = getPocFnoIstClock();
      if (clock.date !== data.marketDate || clock.time >= data.scanEndTime) {
        setEntriesStopped(true);
        setScanState('ENDED');
      }
      return data;
    } catch (requestError: any) {
      watchResultRef.current = null;
      setWatch(null);
      setWatchError(requestError?.message || 'The POC F&O monitor update failed.');
      if (String(requestError?.message || '').includes('no longer has a current POC scan snapshot')) {
        setEntriesStopped(true);
        setScanState('FAILED');
        setRecoveryNotice('The saved browser snapshot is no longer available on the app server (for example, after a server restart or expiry). The saved scan and paper-trade history remain in this browser; schedule a new scan for a future window. Live entry confirmation is not resumed automatically.');
      }
      const now = Date.now();
      const closeAtSelectedEnd = (trade: POCFnoPaperTrade): POCFnoPaperTrade => {
        if (trade.status !== 'OPEN' || now < trade.exitAtMs) return trade;
        return {
          ...trade,
          status: 'CLOSED',
          exitPrice: trade.currentPrice,
          exitAtMsActual: now,
          exitReason: trade.lastPriceAtMs
            ? `Selected scan end reached; closed at the last valid MStock PE quote (${new Date(trade.lastPriceAtMs).toISOString()}).`
            : 'Selected scan end reached; no valid PE quote was available to price this paper exit.',
          pnl: trade.currentPrice === null
            ? null
            : Number(((trade.currentPrice - trade.entryPrice) * trade.quantity).toFixed(2))
        };
      };
      for (const trade of paperTrades) {
        if (trade.status !== 'OPEN' || now < trade.exitAtMs) continue;
        const exitKey = `${trade.scanId}:${trade.symbol}`;
        if (loggedPaperExitKeysRef.current.has(exitKey)) continue;
        loggedPaperExitKeysRef.current.add(exitKey);
        const pnl = trade.currentPrice === null
          ? null
          : Number(((trade.currentPrice - trade.entryPrice) * trade.quantity).toFixed(2));
        logPaperPositionExit(trade, 'TIME_LIMIT', trade.currentPrice, pnl, trade.lastPriceAtMs, now);
      }
      setPaperTrades(current => current.map(closeAtSelectedEnd));
      return null;
    } finally {
      watchInFlight.current = false;
      setWatchLoading(false);
      for (const resolve of watchWaitersRef.current.splice(0)) {
        resolve(watchResultRef.current);
      }
    }
  }, [sessionToken, scan, paperTrades, liveTrades]);

  const pollRef = useRef<() => Promise<void>>(async () => undefined);
  pollRef.current = async () => {
    if (!sessionToken || !scan?.scanId) return;
    await requestWatch();
    await refreshLiveTrades();
  };

  useEffect(() => {
    if (!sessionToken || !scan?.scanId || !(scanState === 'ACTIVE' || hasOpenPositions)) return;
    let active = true;
    const tick = () => {
      if (active && !watchInFlight.current) void pollRef.current();
    };
    tick();
    const timer = window.setInterval(tick, 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [sessionToken, scan?.scanId, scanState, hasOpenPositions]);

  const cancelScheduledScan = useCallback(() => {
    if (scanState !== 'SCHEDULED') return;
    setScanState('IDLE');
    setScanDate(null);
    setRecoveryNotice(null);
    setError(null);
  }, [scanState]);

  const stopNewEntries = useCallback(() => {
    if (scanState !== 'ACTIVE' || !scan?.scanId) return;
    setEntriesStopped(true);
    if (!sessionToken) {
      setWatchError('New entries are stopped in this browser, but the server could not be notified because MStock is disconnected.');
      return;
    }
    void requestPocApi<{ ok: boolean; entriesStopped: boolean }>(
      sessionToken,
      '/api/mstock/fno-poc/stop-entries',
      'Stop POC F&O entries',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scanId: scan.scanId })
      }
    ).then(() => setWatchError(null)).catch((requestError: any) => {
      setWatchError(`New entries are stopped in this browser, but server confirmation failed: ${requestError?.message || 'unknown error'}`);
    });
  }, [scanState, scan, sessionToken]);

  const getFreshCandidate = useCallback(async (symbol: string) => {
    const data = await requestWatch();
    if (!data) {
      throw new PocFnoEntryCheckError('WATCH_RESULT_UNAVAILABLE', 'The latest market-data check did not complete; wait for refresh and try again. No entry was created.');
    }
    if (data.scanId !== scan?.scanId) {
      throw new PocFnoEntryCheckError('SCAN_ID_MISMATCH', 'The latest market-data check belongs to a different scan. No entry was created.');
    }
    if (scanDate && data.marketDate !== scanDate) {
      throw new PocFnoEntryCheckError('MARKET_DATE_MISMATCH', 'The latest market-data check is not for this scan date. No entry was created.');
    }
    const candidate = data.candidates.find(item => item.symbol === symbol);
    if (!candidate) {
      throw new PocFnoEntryCheckError('CANDIDATE_NOT_RETURNED', `${symbol} was not included in the latest scanner update; no entry was created.`);
    }
    const now = Date.now();
    const quoteMarketDate = candidate.peLtpTimestamp
      ? getPocFnoIstClock(new Date(candidate.peLtpTimestamp)).date
      : '';
    const reasonCode = getPocFnoEntryBlockReason(candidate, quoteMarketDate, scanDate || data.marketDate, now);
    if (reasonCode) {
      const message = candidate.error || (reasonCode === 'PE_QUOTE_STALE'
        ? 'The ATM PE quote is older than 120 seconds; wait for the next current-session quote.'
        : reasonCode === 'PE_QUOTE_FUTURE'
          ? 'The ATM PE quote timestamp is ahead of the current time; wait for a valid quote.'
          : 'The signal or ATM PE quote is no longer eligible.');
      throw new PocFnoEntryCheckError(reasonCode, `${message} No entry was created.`);
    }
    return { data, candidate };
  }, [requestWatch, scan, scanDate]);

  const confirmPaperEntry = useCallback(async (symbol: string) => {
    if (!scan) return;
    const confirmationStartedAt = Date.now();
    const currentCandidate = watch?.candidates.find(item => item.symbol === symbol) || null;
    const diagnosticContext = {
      scanId: scan.scanId,
      marketDate: scanDate || result?.marketDate,
      symbol,
      eventAtMs: confirmationStartedAt
    };
    logPocFnoPaperDiagnostic('POC_FNO_PAPER_ENTRY_CONFIRMATION_STARTED', diagnosticContext, {
      mode: scan.mode,
      ...getEntryDiagnosticFacts(currentCandidate, confirmationStartedAt)
    });
    const paperModeBlockReason = getPocFnoPaperEntryModeBlockReason(paperTradingEnabledRef.current);
    if (paperModeBlockReason) {
      setError('Paper trading is disabled. Use the paper-mode button before confirming a paper entry.');
      logPocFnoPaperDiagnostic('POC_FNO_PAPER_ENTRY_BLOCKED', diagnosticContext, {
        reasonCode: paperModeBlockReason,
        ...getEntryDiagnosticFacts(currentCandidate, confirmationStartedAt)
      }, 'WARN');
      return;
    }
    if (!sessionToken || !result || actionSymbol) {
      logPocFnoPaperDiagnostic('POC_FNO_PAPER_ENTRY_BLOCKED', diagnosticContext, {
        reasonCode: 'CONFIRMATION_PRECONDITION_FAILED',
        ...getEntryDiagnosticFacts(currentCandidate, confirmationStartedAt)
      }, 'WARN');
      return;
    }
    if (entriesStopped || scanState !== 'ACTIVE') {
      setError('New entries are stopped or the selected scan window has ended.');
      logPocFnoPaperDiagnostic('POC_FNO_PAPER_ENTRY_BLOCKED', diagnosticContext, {
        reasonCode: 'SCAN_WINDOW_CLOSED',
        ...getEntryDiagnosticFacts(currentCandidate, confirmationStartedAt)
      }, 'WARN');
      return;
    }
    if (paperTrades.some(trade => trade.scanId === scan.scanId && trade.symbol === symbol)) {
      setError(`${symbol} already has a paper trade for this scan.`);
      logPocFnoPaperDiagnostic('POC_FNO_PAPER_ENTRY_BLOCKED', diagnosticContext, {
        reasonCode: 'DUPLICATE_PAPER_TRADE',
        paperTradePresent: true,
        ...getEntryDiagnosticFacts(currentCandidate, confirmationStartedAt)
      }, 'WARN');
      return;
    }
    setActionSymbol(symbol);
    setError(null);
    try {
      const { data, candidate } = await getFreshCandidate(symbol);
      const currentPaperModeBlockReason = getPocFnoPaperEntryModeBlockReason(paperTradingEnabledRef.current);
      if (currentPaperModeBlockReason) {
        throw new PocFnoEntryCheckError(currentPaperModeBlockReason, 'Paper trading was disabled during entry validation.');
      }
      const exitAtMs = getPocFnoWindowEndMs(scanDate || data.marketDate, scan.scanEndTime);
      if (exitAtMs === null) throw new Error('The selected POC end time is invalid.');
      const entryPrice = candidate.peLtp!;
      const quantity = candidate.peContract!.lotSize;
      const entryAtMs = Date.now();
      const trade: POCFnoPaperTrade = {
        id: `${scan.scanId}:${symbol}`,
        scanId: scan.scanId,
        marketDate: data.marketDate,
        symbol,
        rank: candidate.rank,
        changePct: candidate.changePct,
        peSymbol: candidate.peContract!.symbol,
        peToken: candidate.peContract!.token,
        lotSize: quantity,
        quantity,
        entryPrice,
        currentPrice: entryPrice,
        entryAtMs,
        exitAtMs,
        status: 'OPEN',
        exitPrice: null,
        exitAtMsActual: null,
        exitReason: null,
        pnl: 0,
        lastPriceAtMs: candidate.peLtpTimestamp,
        lastPriceSource: 'MStock LTP'
      };
      setPaperTrades(current => [...current.filter(item => item.id !== trade.id), trade]);
      logPocFnoPaperDiagnostic('POC_FNO_PAPER_ENTRY_CREATED', {
        scanId: trade.scanId,
        marketDate: trade.marketDate,
        symbol: trade.symbol,
        eventAtMs: entryAtMs
      }, {
        mode: scan.mode,
        paperTradeStatus: 'OPEN',
        paperTradePresent: true,
        entryPrice: trade.entryPrice,
        quantity: trade.quantity,
        ...getEntryDiagnosticFacts(candidate, entryAtMs)
      });
    } catch (requestError: any) {
      setError(requestError?.message || 'Paper entry could not be confirmed.');
      const reasonCode: PocFnoDiagnosticReasonCode = requestError instanceof PocFnoEntryCheckError
        ? requestError.reasonCode
        : 'ENTRY_CHECK_FAILED';
      const latestCandidate = watchResultRef.current?.candidates.find(item => item.symbol === symbol) || currentCandidate;
      logPocFnoPaperDiagnostic(
        requestError instanceof PocFnoEntryCheckError && reasonCode !== 'PAPER_MODE_DISABLED'
          ? 'POC_FNO_PAPER_ENTRY_FRESHNESS_REJECTED'
          : 'POC_FNO_PAPER_ENTRY_BLOCKED',
        { ...diagnosticContext, eventAtMs: Date.now() },
        { reasonCode, ...getEntryDiagnosticFacts(latestCandidate, Date.now()) },
        'WARN'
      );
    } finally {
      setActionSymbol(null);
    }
  }, [sessionToken, scan, result, actionSymbol, entriesStopped, scanState, paperTrades, scanDate, watch, getFreshCandidate]);

  const confirmLiveEntry = useCallback(async (symbol: string) => {
    if (!sessionToken || !scan || !result || actionSymbol) return;
    if (entriesStopped || scanState !== 'ACTIVE') {
      setError('New entries are stopped or the selected scan window has ended.');
      return;
    }
    setActionSymbol(symbol);
    setError(null);
    try {
      const { candidate } = await getFreshCandidate(symbol);
      const duration = getPocFnoScanWindowDurationMinutes(scan.scanStartTime, scan.scanEndTime);
      if (duration === null) throw new Error('The POC scan window is invalid.');
      const { response, data } = await apiJson<{ ok: boolean; error?: string; trade?: PocLiveTrade; warning?: string }>(
        '/api/mstock/fno-poc/live-pe-trades/entry',
        'POC F&O live PE entry',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            strategyType: 'POC_FNO_OPEN_BREAK',
            userConfirmed: true,
            pocScanId: scan.scanId,
            symbol,
            rank: candidate.rank,
            peToken: candidate.peContract!.token,
            peSymbol: candidate.peContract!.symbol,
            waitMinutes: duration,
            entryStartTime: scan.scanStartTime,
            entryEndTime: scan.scanEndTime,
            scanEndTime: scan.scanEndTime
          })
        }
      );
      if (!response.ok || !data?.ok) throw new Error(data?.error || `Live entry failed (HTTP ${response.status}).`);
      await refreshLiveTrades();
      if (data.warning) setWatchError(data.warning);
    } catch (requestError: any) {
      setError(requestError?.message || 'Live entry could not be confirmed.');
    } finally {
      setActionSymbol(null);
    }
  }, [sessionToken, scan, result, actionSymbol, entriesStopped, scanState, getFreshCandidate, refreshLiveTrades]);

  return {
    mode,
    setMode,
    scanStartTime,
    setScanStartTime,
    scanEndTime,
    setScanEndTime,
    result,
    scan,
    scanDate,
    scanState,
    recoveryNotice,
    entriesStopped,
    stopNewEntries,
    cancelScheduledScan,
    paperTrades,
    paperTradingEnabled,
    enablePaperTrading,
    disablePaperTrading,
    liveTrades,
    liveTradingEnabled,
    watch,
    loading,
    watchLoading,
    actionSymbol,
    error,
    watchError,
    canChangeMode,
    hasOpenPositions,
    loadMovers,
    startScan,
    confirmPaperEntry,
    confirmLiveEntry
  };
}