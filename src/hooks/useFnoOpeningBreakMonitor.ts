import { useEffect, useRef, useState } from 'react';
import { apiFetch as fetch } from '../utils/apiClient';
import { getIstDateString, isFreshMStockCandle, isFreshMStockCandleSeries } from '../breakout/liveQuote';
import { getEntryExitDeadlineMs, getIstWindowEndMs, isWithinEntryTimeWindow } from '../utils/entryTimeWindow';
import {
  DEFAULT_FNO_SCAN_START_TIME,
  FNO_MARKET_CLOSE_TIME,
  FNO_SCAN_WINDOW_PRESETS,
  getFnoAfterClosePaperExit,
  getFnoLiveEntryEndTime,
  getLastFnoRegularSessionPeCandle,
  getFnoScanWindowDurationMinutes,
  hasFnoOpeningBreak,
  isValidFnoScanWindow,
  isValidFnoScanWindowMode,
  type FnoScanWindowMode
} from '../utils/fnoOpeningBreakStrategy';
import {
  canStartFnoMonitoring,
  getFnoEntryExecutionModes,
  hasFnoUnresolvedPositions
} from '../utils/fnoLiveMonitorState';
import {
  FNO_PE_PROFIT_TARGET_PCT,
  LIVE_PE_PROFIT_TARGET_PCT,
  getLivePeExitReason,
  isValidFnoStopLossPct
} from '../utils/livePeExit';
import type { FnoScanProgress } from '../utils/fnoScanProgress';
import type { FnoStockDirectionResult } from '../utils/fnoStockDirectionBacktest';
import { logAppAction } from '../utils/appLogger';
import {
  FNO_AUTO_PAPER_STORAGE_KEY,
  FNO_MONITORING_DATE_STORAGE_KEY,
  FNO_MONITORING_STORAGE_KEY,
  FNO_PAPER_TRADES_STORAGE_KEY,
  FNO_SCAN_END_TIME_STORAGE_KEY,
  FNO_SCAN_WINDOW_MODE_STORAGE_KEY,
  FNO_SCAN_START_TIME_STORAGE_KEY,
  FNO_STOP_LOSS_PCT_STORAGE_KEY,
  FNO_SCAN_STORAGE_KEY,
  readFnoAutoPaper,
  readFnoMonitoring,
  readFnoPaperTrades,
  readFnoScan,
  readFnoScanEndTime,
  readFnoScanStartTime,
  readFnoScanWindowMode,
  readFnoStopLossPct
} from '../utils/fnoLiveMonitorPersistence';

export interface FnoRankedStock {
  rank: number;
  symbol: string;
  instrumentToken: string;
  marketDate: string;
  open: number | null;
  scanPrice: number | null;
  changePct: number;
}

export interface FnoComparedStock {
  symbol: string;
  open: number | null;
  scanPrice: number | null;
  changePct: number;
  loserRank: number | null;
}

export interface FnoScanResponse {
  ok: boolean;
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
  ranked: FnoRankedStock[];
  compared?: FnoComparedStock[];
  dataNotice: string;
}

export interface FnoCandle {
  time: string;
  timestamp?: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface FnoPeContract {
  symbol: string;
  token: string;
  strike: number;
  expiry: string;
  lotSize: number;
  marketDate: string;
  ltp: number | null;
}

export interface FnoPaperTrade {
  id: string;
  date: string;
  symbol: string;
  peSymbol: string;
  lotSize: number;
  entryAtMs: number;
  entryPrice: number;
  targetProfitPct?: number;
  stopLossPct?: number;
  currentPrice: number;
  priceAsOfMs?: number;
  exitAtMs: number;
  exitPrice: number | null;
  exitAt: string | null;
  exitReason: string | null;
  waitMinutes: number;
  pnl: number;
  status: 'OPEN_PAPER' | 'CLOSED_PAPER';
  windowMode?: FnoScanWindowMode;
  lastMarketPrice?: number;
  lastMarketPriceAsOfMs?: number;
  exitPriceAsOfMs?: number;
}

export interface FnoPendingEntry {
  id: string;
  marketDate: string;
  symbol: string;
  peSymbol: string;
  peToken: string;
  lotSize: number;
  entryPrice: number;
  priceAsOfMs: number;
  paperConfirmed: boolean;
  liveConfirmed: boolean;
}

export interface FnoLiveTrade {
  id: string;
  tradeDate: string;
  underlyingSymbol: string;
  strategyType?: string;
  peSymbol: string;
  status: string;
  entryAveragePrice: number | null;
  currentPrice: number | null;
  exitReason: string | null;
  error: string | null;
}

export interface FnoBacktestDay {
  date: string;
  status: 'FOLLOW_THROUGH' | 'NO_FOLLOW_THROUGH' | 'NO_CANDIDATE' | 'NO_SIGNAL' | 'UNTESTABLE';
  reason: string;
  omittedSymbols?: string[];
  symbol?: string;
  result?: FnoStockDirectionResult;
}

export interface FnoBacktestResponse {
  ok: boolean;
  startDate: string;
  endDate: string;
  settings: { scanStartTime: string; scanEndTime: string };
  summary: {
    sessionsRequested: number;
    testedSessions: number;
    untestableSessions: number;
    signals: number;
    followedThrough: number;
    didNotFollowThrough: number;
    followThroughRatePct: number;
  };
  results: FnoStockDirectionResult[];
  days: FnoBacktestDay[];
  dataNotice: string;
}

export interface FnoOpeningBreakMonitorOptions {
  sessionToken: string | null;
  liveTradingEnabled: boolean;
  liveOrderSupported: boolean;
  onUnresolvedPositionsChange: (hasUnresolvedPositions: boolean) => void;
  onLiveTradesRefresh: () => Promise<void>;
}

function getIstTime(): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false
  }).format(new Date());
}

function addIsoDateDays(date: string, days: number): string {
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(timestamp) ? new Date(timestamp + days * 86_400_000).toISOString().slice(0, 10) : date;
}

function formatIstTimeAt(timestamp: number): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false
  }).format(new Date(timestamp));
}

export function useFnoOpeningBreakMonitor({
  sessionToken,
  liveTradingEnabled,
  liveOrderSupported,
  onUnresolvedPositionsChange,
  onLiveTradesRefresh
}: FnoOpeningBreakMonitorOptions) {
  const [scanStartTime, setScanStartTime] = useState(() => readFnoScanStartTime());
  const [scanEndTime, setScanEndTime] = useState(() => readFnoScanEndTime());
  const [windowMode, setWindowMode] = useState<FnoScanWindowMode>(() => readFnoScanWindowMode());
  const [stopLossPct, setStopLossPct] = useState(() => readFnoStopLossPct());
  const [pendingEntry, setPendingEntry] = useState<FnoPendingEntry | null>(null);
  const [scan, setScan] = useState<FnoScanResponse | null>(() => {
    const savedStartTime = readFnoScanStartTime();
    const savedEndTime = readFnoScanEndTime();
    const savedScan = readFnoScan<FnoScanResponse>(getIstDateString(), localStorage, savedStartTime, savedEndTime);
    return savedScan?.rankingSource === 'MSTOCK_NSE_ALL_LOSERS' ? savedScan : null;
  });
  const [scanLoading, setScanLoading] = useState(false);
  const [scanProgress, setScanProgress] = useState<FnoScanProgress | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [backtestEndDate, setBacktestEndDate] = useState(() => addIsoDateDays(getIstDateString(), -1));
  const [backtestStartDate, setBacktestStartDate] = useState(() => addIsoDateDays(getIstDateString(), -7));
  const [backtestLoading, setBacktestLoading] = useState(false);
  const [backtestError, setBacktestError] = useState<string | null>(null);
  const [backtestResult, setBacktestResult] = useState<FnoBacktestResponse | null>(null);
  const [monitoring, setMonitoring] = useState(() => readFnoMonitoring(localStorage, getIstDateString()));
  const [autoPaperTrade, setAutoPaperTrade] = useState(() => readFnoAutoPaper());
  const [autoLiveTrade, setAutoLiveTrade] = useState(false);
  const [paperTrades, setPaperTrades] = useState<FnoPaperTrade[]>(() => readFnoPaperTrades<FnoPaperTrade>());
  const [liveTrades, setLiveTrades] = useState<FnoLiveTrade[]>([]);
  const [currentSpot, setCurrentSpot] = useState<number | null>(null);
  const [openingPrice, setOpeningPrice] = useState<number | null>(null);
  const [breakConfirmed, setBreakConfirmed] = useState(false);
  const [peContract, setPeContract] = useState<FnoPeContract | null>(null);
  const [pePrice, setPePrice] = useState<number | null>(null);
  const [candlesLoading, setCandlesLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const pollInFlightRef = useRef(false);
  const scanProgressPollInFlightRef = useRef(false);
  const liveEntryAttemptsRef = useRef(new Set<string>());
  const paperEntryAttemptsRef = useRef(new Set<string>());
  const scanRequestedRef = useRef(false);
  const topLoser = scan?.ranked?.[0] || null;
  const isLiveEnabled = liveTradingEnabled && liveOrderSupported;
  const hardExitAtMs = getIstWindowEndMs(scan?.marketDate || getIstDateString(), scanEndTime);
  const liveEntryEndTime = getFnoLiveEntryEndTime(scanStartTime, scanEndTime) || FNO_MARKET_CLOSE_TIME;
  const liveWindowDurationMinutes = getFnoScanWindowDurationMinutes(scanStartTime, liveEntryEndTime) || 0;
  const scanMatchesWindow = Boolean(scan && scan.marketDate === getIstDateString() &&
    scan.scanStartTime === scanStartTime && scan.scanEndTime === scanEndTime && scan.windowMode === windowMode);
  const scanWindowDurationMinutes = getFnoScanWindowDurationMinutes(scanStartTime, scanEndTime) || 0;
  const unresolvedPaper = paperTrades.some(trade => trade.status === 'OPEN_PAPER');
  const unresolvedLive = liveTrades.some(trade => !['CLOSED', 'ENTRY_REJECTED', 'ENTRY_CANCELLED'].includes(trade.status));
  const unresolvedPositions = hasFnoUnresolvedPositions(paperTrades, liveTrades);

  useEffect(() => {
    localStorage.setItem(FNO_PAPER_TRADES_STORAGE_KEY, JSON.stringify(paperTrades));
  }, [paperTrades]);

  useEffect(() => {
    if (scan) localStorage.setItem(FNO_SCAN_STORAGE_KEY, JSON.stringify(scan));
    else localStorage.removeItem(FNO_SCAN_STORAGE_KEY);
  }, [scan]);

  useEffect(() => {
    localStorage.setItem(FNO_MONITORING_STORAGE_KEY, String(monitoring));
    if (monitoring) localStorage.setItem(FNO_MONITORING_DATE_STORAGE_KEY, getIstDateString());
  }, [monitoring]);

  useEffect(() => {
    localStorage.setItem(FNO_AUTO_PAPER_STORAGE_KEY, String(autoPaperTrade));
  }, [autoPaperTrade]);

  useEffect(() => {
    localStorage.setItem(FNO_SCAN_START_TIME_STORAGE_KEY, scanStartTime);
  }, [scanStartTime]);

  useEffect(() => {
    localStorage.setItem(FNO_SCAN_END_TIME_STORAGE_KEY, scanEndTime);
  }, [scanEndTime]);

  useEffect(() => {
    localStorage.setItem(FNO_SCAN_WINDOW_MODE_STORAGE_KEY, windowMode);
  }, [windowMode]);

  useEffect(() => {
    localStorage.setItem(FNO_STOP_LOSS_PCT_STORAGE_KEY, String(stopLossPct));
  }, [stopLossPct]);

  useEffect(() => {
    onUnresolvedPositionsChange(unresolvedPositions);
  }, [onUnresolvedPositionsChange, unresolvedPositions]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setPaperTrades(previous => {
      let changed = false;
      const next = previous.map(trade => {
        const marketCloseAtMs = getIstWindowEndMs(trade.date, FNO_MARKET_CLOSE_TIME);
        const lastMarketPrice = trade.lastMarketPrice ?? trade.currentPrice;
        const lastMarketPriceAsOfMs = trade.lastMarketPriceAsOfMs ?? trade.priceAsOfMs;
        const afterCloseExit = getFnoAfterClosePaperExit({
          paperEndAtMs: trade.exitAtMs,
          now,
          marketCloseAtMs,
          lastMarketPrice: Number(lastMarketPrice),
          lastMarketPriceAsOfMs: Number(lastMarketPriceAsOfMs)
        });
        if (trade.status !== 'OPEN_PAPER' || !afterCloseExit) return trade;
        changed = true;
        return {
          ...trade,
          exitPrice: afterCloseExit.exitPrice,
          exitAt: formatIstTimeAt(afterCloseExit.exitAtMs),
          exitPriceAsOfMs: afterCloseExit.exitPriceAsOfMs,
          exitReason: 'TIME_LIMIT_LAST_MARKET_CANDLE',
          pnl: (afterCloseExit.exitPrice - trade.entryPrice) * trade.lotSize,
          status: 'CLOSED_PAPER' as const
        };
      });
      return changed ? next : previous;
    });
  }, [now]);

  useEffect(() => {
    if (!scanLoading || !sessionToken) return;
    let active = true;
    const pollProgress = async () => {
      if (!active || scanProgressPollInFlightRef.current) return;
      scanProgressPollInFlightRef.current = true;
      try {
        const params = new URLSearchParams({ scanStartTime, scanEndTime, windowMode });
        const response = await fetch(`/api/mstock/fno-opening-gap-scan/progress?${params.toString()}`, {
          headers: { Authorization: `Bearer ${sessionToken}` }
        });
        const data = await response.json();
        if (active && response.ok && data?.ok && data.progress) {
          setScanProgress(data.progress as FnoScanProgress);
        }
      } catch {
        // The scan request remains authoritative; the next progress poll can recover.
      } finally {
        scanProgressPollInFlightRef.current = false;
      }
    };
    void pollProgress();
    const timer = window.setInterval(() => void pollProgress(), 1_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [scanEndTime, scanLoading, scanStartTime, sessionToken, windowMode]);

  const loadRanking = async (
    requestedStartTime = scanStartTime,
    requestedEndTime = scanEndTime,
    requestedWindowMode = windowMode
  ): Promise<FnoScanResponse | null> => {
    if (!sessionToken) {
      setScanError('Connect an authenticated MStock Type B session before scanning F&O stocks.');
      return null;
    }
    if (!isValidFnoScanWindowMode(requestedWindowMode, requestedStartTime, requestedEndTime)) {
      setScanError('Choose a preset or a valid custom start and paper end time. The scan start must be during market hours.');
      return null;
    }
    const currentTime = getIstTime();
    if (currentTime !== requestedStartTime) {
      setScanError(currentTime < requestedStartTime
        ? `The F&O ranking can only be captured at ${requestedStartTime} IST.`
        : `The ${requestedStartTime} snapshot minute was missed; no later ranking will be substituted.`);
      return null;
    }
    setScanLoading(true);
    const progressStartedAt = Date.now();
    setScanProgress({
      phase: 'CONNECTING',
      completed: 0,
      total: 0,
      currentSymbols: [],
      startedAt: progressStartedAt,
      updatedAt: progressStartedAt
    });
    setScanError(null);
    setFeedError(null);
    try {
      const params = new URLSearchParams({
        scanStartTime: requestedStartTime,
        scanEndTime: requestedEndTime,
        windowMode: requestedWindowMode
      });
      const response = await fetch(`/api/mstock/fno-opening-gap-scan?${params.toString()}`, {
        headers: { Authorization: `Bearer ${sessionToken}` }
      });
      const data = await response.json();
      if (!response.ok || !data?.ok) throw new Error(data?.error || `F&O scan-start ranking failed (HTTP ${response.status}).`);
      if (data.marketDate !== getIstDateString() || data.scanStartTime !== requestedStartTime ||
          data.scanEndTime !== requestedEndTime || data.windowMode !== requestedWindowMode ||
          data.rankingSource !== 'MSTOCK_NSE_ALL_LOSERS' || typeof data.rankingReady !== 'boolean' || !Array.isArray(data.ranked)) {
        throw new Error('The F&O ranking is not for today’s IST session; no entries are allowed.');
      }
      const freshScan = data as FnoScanResponse;
      setScan(freshScan);
      if (!freshScan.rankingReady) {
        setScanError('The ranking has missing active-F&O instrument mappings or invalid provider data. Automatic paper and live entries are blocked.');
      } else if (freshScan.ranked.length === 0) {
        setFeedError(`No active F&O stock matched a negative mover in MStock’s returned NSE losers list at ${scanStartTime} IST.`);
      }
      return freshScan;
    } catch (error: any) {
      const message = error?.message || 'Could not capture the F&O scan-start ranking.';
      setScanProgress(previous => previous ? { ...previous, phase: 'FAILED', error: message, updatedAt: Date.now() } : previous);
      setScanError(message);
      return null;
    } finally {
      setScanLoading(false);
    }
  };

  const refreshLiveTrades = async () => {
    if (!sessionToken) return;
    try {
      const response = await fetch('/api/mstock/live-pe-trades', {
        headers: { Authorization: `Bearer ${sessionToken}` }
      });
      const data = await response.json();
      if (response.ok && data?.ok) {
        const strategyTrades = (Array.isArray(data.trades) ? data.trades : [])
          .filter((trade: FnoLiveTrade) => trade.strategyType === 'FNO_OPENING_BREAK');
        setLiveTrades(strategyTrades);
      }
    } catch {
      // The next monitor poll retries the broker trade-status request.
    }
  };

  const pollTopLoser = async () => {
    if (!sessionToken || !scan || !scanMatchesWindow || !topLoser || !scan.rankingReady || scan.marketDate !== getIstDateString() || pollInFlightRef.current) return;
    pollInFlightRef.current = true;
    setCandlesLoading(true);
    try {
      const params = new URLSearchParams({ symbol: topLoser.symbol, spotToken: topLoser.instrumentToken });
      const response = await fetch(`/api/mstock/live-candles?${params.toString()}`, {
        headers: { Authorization: `Bearer ${sessionToken}` }
      });
      const data = await response.json();
      if (!response.ok || !data?.ok) throw new Error(data?.error || `Could not load ${topLoser.symbol} candles.`);

      const expectedDate = getIstDateString();
      const spotCandles = (Array.isArray(data.spotCandles) ? data.spotCandles : []) as FnoCandle[];
      const rawPeCandles = (Array.isArray(data.peCandles) ? data.peCandles : []) as FnoCandle[];
      const contract = data.peContract as FnoPeContract | null;
      const lastRegularPeCandle = getLastFnoRegularSessionPeCandle(rawPeCandles, expectedDate);
      if (lastRegularPeCandle) {
        setPaperTrades(previous => previous.map(trade =>
          trade.status === 'OPEN_PAPER' && trade.date === expectedDate && trade.symbol === topLoser.symbol
            ? {
                ...trade,
                lastMarketPrice: Number(lastRegularPeCandle.close),
                lastMarketPriceAsOfMs: Number(lastRegularPeCandle.timestamp)
              }
            : trade
        ));
      }
      const latestSpot = spotCandles[spotCandles.length - 1];
      const latestPe = rawPeCandles[rawPeCandles.length - 1];
      const serverNow = Date.parse(String(data.dataReceivedAt || ''));
      const freshnessNow = Number.isFinite(serverNow) ? Math.max(Date.now(), serverNow) : Date.now();
      if (
        data.marketDate !== expectedDate ||
        !latestSpot ||
        !isFreshMStockCandleSeries(spotCandles, freshnessNow) ||
        !contract ||
        contract.marketDate !== expectedDate ||
        !latestPe ||
        rawPeCandles.some(candle => String(candle.time).slice(0, 10) !== expectedDate) ||
        !isFreshMStockCandleSeries(rawPeCandles, freshnessNow)
      ) {
        throw new Error('The selected stock or ATM PE candles are missing, stale, or not from today; no automatic entry is allowed.');
      }

      const openingCandle = spotCandles.find(candle => String(candle.time).slice(11, 16) === '09:15') ||
        (data.openingCandle && String(data.openingCandle.time || '').slice(11, 16) === '09:15' ? data.openingCandle : null);
      if (!openingCandle || !Number.isFinite(Number(openingCandle.open)) || Number(openingCandle.open) <= 0) {
        throw new Error('The exact 09:15 candle is missing or invalid. Entry is blocked.');
      }

      const passed = hasFnoOpeningBreak(Number(openingCandle.open), spotCandles, expectedDate, freshnessNow, scanStartTime);
      const latestPePrice = Number(latestPe.close);
      const peTimestamp = Number(latestPe.timestamp);
      const currentTime = getIstTime();
      const insideWindow = isWithinEntryTimeWindow(currentTime, scanStartTime, liveEntryEndTime);
      const canEnter = passed && insideWindow && Number.isFinite(latestPePrice) && latestPePrice > 0 &&
        Number.isFinite(peTimestamp) && isFreshMStockCandle(expectedDate, peTimestamp, freshnessNow) &&
        Number.isInteger(contract.lotSize) && contract.lotSize > 0;
      const entryModes = getFnoEntryExecutionModes({
        windowMode,
        signalValid: canEnter,
        autoPaperTrade,
        autoLiveTrade,
        liveGateEnabled: isLiveEnabled
      });

      setCurrentSpot(Number(latestSpot.close));
      setOpeningPrice(Number(openingCandle.open));
      setBreakConfirmed(passed);
      setPeContract(contract);
      setPePrice(latestPePrice);
      setUpdatedAt(getIstTime());
      setFeedError(null);

      if (entryModes.confirmationRequired && monitoring && scanMatchesWindow) {
        const pendingId = `${expectedDate}:${topLoser.symbol}`;
        const hasPaperEntry = paperEntryAttemptsRef.current.has(`FNO_PAPER_${expectedDate}_${topLoser.symbol}`) ||
          paperTrades.some(trade => trade.date === expectedDate && trade.symbol === topLoser.symbol);
        const hasLiveEntry = liveEntryAttemptsRef.current.has(pendingId) ||
          liveTrades.some(trade => trade.tradeDate === expectedDate && trade.underlyingSymbol === topLoser.symbol);
        if (!hasPaperEntry || !hasLiveEntry) {
          setPendingEntry(previous => ({
            id: pendingId,
            marketDate: expectedDate,
            symbol: topLoser.symbol,
            peSymbol: contract.symbol,
            peToken: contract.token,
            lotSize: contract.lotSize,
            entryPrice: latestPePrice,
            priceAsOfMs: peTimestamp,
            paperConfirmed: previous?.id === pendingId ? previous.paperConfirmed : hasPaperEntry,
            liveConfirmed: previous?.id === pendingId ? previous.liveConfirmed : hasLiveEntry
          }));
        } else {
          setPendingEntry(null);
        }
      } else {
        setPendingEntry(null);
      }

      if (Number.isFinite(latestPePrice) && latestPePrice > 0 && Number.isFinite(peTimestamp)) {
        setPaperTrades(previous => previous.map(trade => {
          if (trade.status !== 'OPEN_PAPER' || trade.date !== expectedDate || trade.symbol !== topLoser.symbol) return trade;
          const exitAtMs = Number.isFinite(trade.exitAtMs)
            ? trade.exitAtMs
            : getEntryExitDeadlineMs(trade.entryAtMs, scanWindowDurationMinutes, hardExitAtMs);
          const exitReason = getLivePeExitReason(
            trade.entryPrice,
            latestPePrice,
            exitAtMs,
            freshnessNow,
            trade.targetProfitPct ?? LIVE_PE_PROFIT_TARGET_PCT,
            trade.stopLossPct
          );
          const pnl = (latestPePrice - trade.entryPrice) * trade.lotSize;
          if (exitReason) {
            return {
              ...trade,
              currentPrice: latestPePrice,
              priceAsOfMs: peTimestamp,
              exitPrice: latestPePrice,
              exitAt: getIstTime(),
              exitPriceAsOfMs: peTimestamp,
              exitReason,
              pnl,
              status: 'CLOSED_PAPER'
            };
          }
          return {
            ...trade,
            currentPrice: latestPePrice,
            priceAsOfMs: peTimestamp,
            lastMarketPrice: latestPePrice,
            lastMarketPriceAsOfMs: peTimestamp,
            pnl
          };
        }));
      }

      const paperId = `FNO_PAPER_${expectedDate}_${topLoser.symbol}`;
      if (
        monitoring && entryModes.paper &&
        scanMatchesWindow &&
        !paperEntryAttemptsRef.current.has(paperId) &&
        !paperTrades.some(trade => trade.id === paperId)
      ) {
        paperEntryAttemptsRef.current.add(paperId);
        const exitAtMs = getEntryExitDeadlineMs(freshnessNow, scanWindowDurationMinutes, hardExitAtMs);
        const newTrade: FnoPaperTrade = {
          id: paperId,
          date: expectedDate,
          symbol: topLoser.symbol,
          peSymbol: contract.symbol,
          lotSize: contract.lotSize,
          entryAtMs: freshnessNow,
          entryPrice: latestPePrice,
          targetProfitPct: FNO_PE_PROFIT_TARGET_PCT,
          stopLossPct,
          currentPrice: latestPePrice,
          priceAsOfMs: peTimestamp,
          lastMarketPrice: latestPePrice,
          lastMarketPriceAsOfMs: peTimestamp,
          exitAtMs,
          exitPrice: null,
          exitAt: null,
          exitReason: null,
          waitMinutes: scanWindowDurationMinutes,
          pnl: 0,
          status: 'OPEN_PAPER',
          windowMode
        };
        setPaperTrades(previous => previous.some(trade => trade.id === paperId) ? previous : [newTrade, ...previous]);
        logAppAction('PAPER_TRADE', 'FNO_OPEN_BREAK_PAPER_ENTRY', {
          symbol: topLoser.symbol,
          scanChangePct: topLoser.changePct,
          openingPrice: Number(openingCandle.open),
          latestCompletedClose: Number(spotCandles[spotCandles.length - 1]?.close),
          peSymbol: contract.symbol,
          entryPrice: latestPePrice,
          lotSize: contract.lotSize,
          targetProfitPct: FNO_PE_PROFIT_TARGET_PCT,
          stopLossPct,
          scanStartTime,
          scanEndTime
        });
      }

      const liveEntryKey = `${expectedDate}:${topLoser.symbol}`;
      if (
        monitoring && entryModes.live &&
        scanMatchesWindow &&
        !liveEntryAttemptsRef.current.has(liveEntryKey) &&
        !liveTrades.some(trade => trade.tradeDate === expectedDate && trade.underlyingSymbol === topLoser.symbol)
      ) {
        liveEntryAttemptsRef.current.add(liveEntryKey);
        const entryResponse = await fetch('/api/mstock/live-pe-trades/entry', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${sessionToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            strategyType: 'FNO_OPENING_BREAK',
            symbol: topLoser.symbol,
            rank: 1,
            peToken: contract.token,
            peSymbol: contract.symbol,
            waitMinutes: liveWindowDurationMinutes,
            entryStartTime: scanStartTime,
            entryEndTime: liveEntryEndTime,
            scanEndTime,
            windowMode,
            stopLossPct
          })
        });
        const entryData = await entryResponse.json();
        if (!entryResponse.ok || !entryData?.ok) {
          setFeedError(entryData?.error || 'Guarded F&O live PE entry was rejected.');
          if (entryData?.retryable) liveEntryAttemptsRef.current.delete(liveEntryKey);
        } else {
          if (entryData.retryable) liveEntryAttemptsRef.current.delete(liveEntryKey);
          setFeedError(entryData.warning || null);
          logAppAction('LIVE_MONITOR', 'FNO_OPEN_BREAK_LIVE_ENTRY', {
            symbol: topLoser.symbol,
            scanChangePct: topLoser.changePct,
            peSymbol: contract.symbol,
            scanStartTime,
            scanEndTime,
            liveEntryEndTime,
            brokerStatus: entryData.trade?.status,
            spreadPct: entryData.spreadPct
          });
          await refreshLiveTrades();
          await onLiveTradesRefresh();
        }
      }
      await refreshLiveTrades();
    } catch (error: any) {
      setFeedError(error?.message || 'The F&O live monitor could not refresh its verified market data.');
      setCurrentSpot(null);
      setOpeningPrice(null);
      setPePrice(null);
      setPeContract(null);
      setBreakConfirmed(false);
      setUpdatedAt(null);
    } finally {
      pollInFlightRef.current = false;
      setCandlesLoading(false);
    }
  };

  const pendingEntryIsFresh = (entry: FnoPendingEntry | null): entry is FnoPendingEntry => {
    return Boolean(
      entry &&
      windowMode === 'CUSTOM' &&
      monitoring &&
      scanMatchesWindow &&
      scan?.rankingReady &&
      scan.marketDate === entry.marketDate &&
      topLoser?.symbol === entry.symbol &&
      isFreshMStockCandle(entry.marketDate, entry.priceAsOfMs, Date.now()) &&
      isWithinEntryTimeWindow(getIstTime(), scanStartTime, liveEntryEndTime)
    );
  };

  const confirmPaperEntry = () => {
    if (!pendingEntryIsFresh(pendingEntry) || !autoPaperTrade || pendingEntry.paperConfirmed) {
      setFeedError('The paper-entry confirmation is unavailable or stale. Wait for a fresh signal update.');
      return;
    }
    const paperId = `FNO_PAPER_${pendingEntry.marketDate}_${pendingEntry.symbol}`;
    if (paperTrades.some(trade => trade.id === paperId)) return;
    paperEntryAttemptsRef.current.add(paperId);
    const entryAtMs = Date.now();
    const exitAtMs = getEntryExitDeadlineMs(entryAtMs, scanWindowDurationMinutes, hardExitAtMs);
    const newTrade: FnoPaperTrade = {
      id: paperId,
      date: pendingEntry.marketDate,
      symbol: pendingEntry.symbol,
      peSymbol: pendingEntry.peSymbol,
      lotSize: pendingEntry.lotSize,
      entryAtMs,
      entryPrice: pendingEntry.entryPrice,
      targetProfitPct: FNO_PE_PROFIT_TARGET_PCT,
      stopLossPct,
      currentPrice: pendingEntry.entryPrice,
      priceAsOfMs: pendingEntry.priceAsOfMs,
      lastMarketPrice: pendingEntry.entryPrice,
      lastMarketPriceAsOfMs: pendingEntry.priceAsOfMs,
      exitAtMs,
      exitPrice: null,
      exitAt: null,
      exitReason: null,
      waitMinutes: scanWindowDurationMinutes,
      pnl: 0,
      status: 'OPEN_PAPER',
      windowMode: 'CUSTOM'
    };
    setPaperTrades(previous => previous.some(trade => trade.id === paperId) ? previous : [newTrade, ...previous]);
    setPendingEntry({ ...pendingEntry, paperConfirmed: true });
    logAppAction('PAPER_TRADE', 'FNO_OPEN_BREAK_PAPER_ENTRY_CONFIRMED', {
      symbol: pendingEntry.symbol,
      peSymbol: pendingEntry.peSymbol,
      entryPrice: pendingEntry.entryPrice,
      targetProfitPct: FNO_PE_PROFIT_TARGET_PCT,
      stopLossPct,
      scanStartTime,
      scanEndTime
    });
  };

  const confirmLiveEntry = async () => {
    if (!pendingEntryIsFresh(pendingEntry) || !autoLiveTrade || !isLiveEnabled || pendingEntry.liveConfirmed) {
      setFeedError('The live-order confirmation is unavailable, disabled, or stale. Recheck the live-order gates and signal.');
      return;
    }
    const liveEntryKey = `${pendingEntry.marketDate}:${pendingEntry.symbol}`;
    if (liveEntryAttemptsRef.current.has(liveEntryKey) ||
        liveTrades.some(trade => trade.tradeDate === pendingEntry.marketDate && trade.underlyingSymbol === pendingEntry.symbol)) return;
    liveEntryAttemptsRef.current.add(liveEntryKey);
    setPendingEntry({ ...pendingEntry, liveConfirmed: true });
    try {
      const entryResponse = await fetch('/api/mstock/live-pe-trades/entry', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          strategyType: 'FNO_OPENING_BREAK',
          symbol: pendingEntry.symbol,
          rank: 1,
          peToken: pendingEntry.peToken,
          peSymbol: pendingEntry.peSymbol,
          waitMinutes: liveWindowDurationMinutes,
          entryStartTime: scanStartTime,
          entryEndTime: liveEntryEndTime,
          scanEndTime,
          windowMode: 'CUSTOM',
          stopLossPct,
          userConfirmed: true
        })
      });
      const entryData = await entryResponse.json();
      if (!entryResponse.ok || !entryData?.ok) {
        setFeedError(entryData?.error || 'Guarded F&O live PE entry was rejected.');
        if (entryData?.retryable) {
          liveEntryAttemptsRef.current.delete(liveEntryKey);
          setPendingEntry(previous => previous?.id === pendingEntry.id ? { ...previous, liveConfirmed: false } : previous);
        }
        return;
      }
      setFeedError(entryData.warning || null);
      logAppAction('LIVE_MONITOR', 'FNO_OPEN_BREAK_LIVE_ENTRY_CONFIRMED', {
        symbol: pendingEntry.symbol,
        peSymbol: pendingEntry.peSymbol,
        scanStartTime,
        scanEndTime,
        liveEntryEndTime,
        brokerStatus: entryData.trade?.status,
        spreadPct: entryData.spreadPct
      });
      await refreshLiveTrades();
      await onLiveTradesRefresh();
    } catch (error: any) {
      setFeedError(error?.message || 'The confirmed F&O live entry could not be completed. Check trade status before retrying.');
    }
  };

  const latestPollRef = useRef(pollTopLoser);
  latestPollRef.current = pollTopLoser;

  useEffect(() => {
    if ((!monitoring && !unresolvedPositions) || !sessionToken || !topLoser || !scan?.rankingReady || !scanMatchesWindow) return;
    latestPollRef.current();
    const timer = window.setInterval(() => latestPollRef.current(), 15_000);
    return () => window.clearInterval(timer);
  }, [monitoring, unresolvedPositions, sessionToken, topLoser?.symbol, scan?.rankingReady, scanMatchesWindow]);

  useEffect(() => {
    if (!sessionToken) {
      setLiveTrades([]);
      return;
    }
    void refreshLiveTrades();
  }, [sessionToken]);

  useEffect(() => {
    if (!monitoring) return;
    const currentTime = getIstTime();
    if (currentTime >= FNO_MARKET_CLOSE_TIME) {
      setAutoLiveTrade(false);
      setPendingEntry(null);
    }
    if (currentTime >= scanEndTime) {
      setMonitoring(false);
      setAutoLiveTrade(false);
      setPendingEntry(null);
      return;
    }
    if (currentTime < scanStartTime || scanMatchesWindow || scanRequestedRef.current) return;
    if (currentTime !== scanStartTime) {
      setScanError(`The ${scanStartTime} scan start was missed. No later snapshot will be substituted; configure a future session window.`);
      setMonitoring(false);
      return;
    }
    scanRequestedRef.current = true;
    loadRanking().then(result => {
      if (!result?.rankingReady || !result.ranked.length) setMonitoring(false);
    });
  }, [monitoring, scan, sessionToken, scanStartTime, scanEndTime, scanMatchesWindow, now]);

  const handleStart = async () => {
    const currentTime = getIstTime();
    if (!sessionToken) {
      setScanError('Connect an authenticated MStock Type B session before starting the F&O scan.');
      return;
    }
    if (windowMode === 'CUSTOM') {
      if (!isValidFnoScanWindow(scanStartTime, scanEndTime) || currentTime >= scanEndTime) {
        setScanError('Choose a valid custom start and paper end time; the start must be in market hours and the end must be later.');
        return;
      }
      if (scanMatchesWindow) {
        if (!scan?.rankingReady) {
          setScanError('This custom provider snapshot is not usable. Entries remain blocked for this session; do not recapture or re-rank today.');
          return;
        }
        setScanError(null);
        setMonitoring(true);
        return;
      }
      if (currentTime > scanStartTime) {
        setScanError(`The ${scanStartTime} custom scan start was missed. Choose a future start; no later ranking will be substituted.`);
        return;
      }
      setScan(null);
      setPendingEntry(null);
      setScanProgress(null);
      setScanError(null);
      scanRequestedRef.current = false;
      setMonitoring(true);
      return;
    }
    if (!canStartFnoMonitoring({ sessionConnected: true, scanStartTime, scanEndTime, currentTime })) {
      setScanError(!sessionToken
        ? 'Connect an authenticated MStock Type B session before starting the F&O monitor.'
        : 'Choose a valid preset window and start monitoring before its end time.');
      return;
    }
    if (!scanMatchesWindow && currentTime > scanStartTime) {
      setScanError(`The ${scanStartTime} scan start was missed. No later snapshot will be substituted; configure a future session window.`);
      return;
    }
    setScanError(null);
    setMonitoring(true);
  };

  const updateScanStartTime = (value: string) => {
    if (!isValidFnoScanWindow(value, scanEndTime) || monitoring || scanLoading || backtestLoading || unresolvedPositions) return;
    setWindowMode('CUSTOM');
    setScanStartTime(value);
    setScan(null);
    setPendingEntry(null);
    setScanProgress(null);
    scanRequestedRef.current = false;
    setScanError(null);
  };

  const updateScanEndTime = (value: string) => {
    if (!isValidFnoScanWindow(scanStartTime, value) || monitoring || scanLoading || backtestLoading || unresolvedPositions) return;
    setWindowMode('CUSTOM');
    setScanEndTime(value);
    setScan(null);
    setPendingEntry(null);
    setScanProgress(null);
    scanRequestedRef.current = false;
    setScanError(null);
  };

  const selectWindowMode = (mode: FnoScanWindowMode) => {
    if (monitoring || scanLoading || backtestLoading || unresolvedPositions) return;
    setWindowMode(mode);
    setPendingEntry(null);
    setScan(null);
    setScanProgress(null);
    scanRequestedRef.current = false;
    setScanError(null);
    if (mode === 'CUSTOM') {
      setScanStartTime(DEFAULT_FNO_SCAN_START_TIME);
      setScanEndTime('15:30');
      return;
    }
    const preset = FNO_SCAN_WINDOW_PRESETS.find(item => item.mode === mode);
    if (!preset) return;
    setScanStartTime(preset.start);
    setScanEndTime(preset.end);
  };

  const updateStopLossPct = (value: number) => {
    if (!isValidFnoStopLossPct(value) || monitoring || scanLoading || backtestLoading || unresolvedPositions) return;
    setStopLossPct(value);
  };

  const runHistoricalBacktest = async () => {
    if (!sessionToken) {
      setBacktestError('Connect an authenticated MStock Type B session to run the historical backtest.');
      return;
    }
    setBacktestLoading(true);
    setBacktestError(null);
    setBacktestResult(null);
    try {
      const response = await fetch('/api/mstock/fno-opening-break-backtest', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          startDate: backtestStartDate,
          endDate: backtestEndDate,
          scanStartTime,
          scanEndTime: getFnoLiveEntryEndTime(scanStartTime, scanEndTime) || scanEndTime
        })
      });
      const data = await response.json();
      if (!response.ok || !data?.ok) throw new Error(data?.error || `Historical backtest failed (HTTP ${response.status}).`);
      setBacktestResult(data as FnoBacktestResponse);
    } catch (error: any) {
      setBacktestError(error?.message || 'Could not run the F&O historical backtest.');
    } finally {
      setBacktestLoading(false);
    }
  };

  const downloadBacktestCsv = () => {
    if (!backtestResult?.results.length) return;
    const columns = ['Date', 'Stock', 'Rank', 'Change at scan %', 'Previous close date', 'Previous close', '09:15 open', 'Scan price', 'Signal time', 'Signal close', 'Outcome time (+15m)', 'Outcome close', 'Stock move %', 'Result'];
    const rows = backtestResult.results.map(result => [
      result.date, result.symbol, result.rank, result.changePct, result.previousCloseDate, result.previousClose,
      result.openingPrice, result.scanPrice, result.signalTime, result.signalClose, result.outcomeTime,
      result.outcomeClose, result.followThroughPct, result.followThroughPct < 0 ? 'FOLLOW_THROUGH' : 'NO_FOLLOW_THROUGH'
    ]);
    const csv = [columns, ...rows]
      .map(row => row.map(value => `"${String(value ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\r\n');
    const url = window.URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `fno-opening-break-backtest-${backtestResult.startDate}-${backtestResult.endDate}.csv`;
    link.click();
    window.URL.revokeObjectURL(url);
  };

  const closePaperTrade = (trade: FnoPaperTrade) => {
    if (!isFreshMStockCandle(trade.date, trade.priceAsOfMs, now) || !Number.isFinite(trade.currentPrice) || trade.currentPrice <= 0) return;
    setPaperTrades(previous => previous.map(item => item.id === trade.id && item.status === 'OPEN_PAPER'
      ? {
          ...item,
          exitPrice: item.currentPrice,
          exitAt: getIstTime(),
          exitPriceAsOfMs: item.priceAsOfMs,
          exitReason: 'MANUAL_PAPER_EXIT',
          pnl: (item.currentPrice - item.entryPrice) * item.lotSize,
          status: 'CLOSED_PAPER'
        }
      : item));
  };

  const clearPaperTrades = () => {
    if (paperTrades.some(trade => trade.status === 'OPEN_PAPER')) {
      setScanError('Close open F&O paper positions before clearing the paper log.');
      return;
    }
    setPaperTrades([]);
  };

  return {
    scan, setScan,
    scanLoading, setScanLoading, scanProgress, setScanProgress, scanError, setScanError,
    backtestEndDate, setBacktestEndDate,
    backtestStartDate, setBacktestStartDate,
    backtestLoading, setBacktestLoading, backtestError, setBacktestError, backtestResult, setBacktestResult,
    monitoring, setMonitoring,
    autoPaperTrade, setAutoPaperTrade,
    autoLiveTrade, setAutoLiveTrade,
    scanStartTime, scanEndTime, liveEntryEndTime, windowMode, stopLossPct, pendingEntry,
    updateScanStartTime, updateScanEndTime, updateStopLossPct, selectWindowMode,
    paperTrades, setPaperTrades,
    liveTrades, setLiveTrades,
    currentSpot, setCurrentSpot, openingPrice, setOpeningPrice,
    breakConfirmed, setBreakConfirmed, peContract, setPeContract, pePrice, setPePrice,
    candlesLoading, setCandlesLoading, updatedAt, setUpdatedAt, feedError, setFeedError, now,
    topLoser, isLiveEnabled, hardExitAtMs, unresolvedPaper, unresolvedLive, unresolvedPositions,
    scanMatchesWindow, loadRanking, refreshLiveTrades, pollTopLoser, handleStart, confirmPaperEntry, confirmLiveEntry,
    runHistoricalBacktest, downloadBacktestCsv, closePaperTrade, clearPaperTrades
  };
}

export type FnoOpeningBreakMonitorState = ReturnType<typeof useFnoOpeningBreakMonitor>;