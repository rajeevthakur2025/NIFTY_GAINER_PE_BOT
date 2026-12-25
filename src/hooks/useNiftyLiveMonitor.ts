import { useEffect, useRef, useState } from 'react';
import { apiFetch as fetch } from '../utils/apiClient';
import { getIstDateString, isFreshMStockCandle, isFreshMStockCandleSeries } from '../breakout/liveQuote';
import { logAppAction } from '../utils/appLogger';
import type { LiveTradeScanDiagnostic } from '../utils/liveTradeExplainer';
import type { Nifty50HistoryAuditRow } from '../utils/nifty50HistoryAudit';
import type { NiftyLiveScanSnapshot, NiftyLiveScanSummary } from '../utils/niftyLiveScanArchive';
import { getOpeningDropPct, isQualifyingOpeningDrop, isValidOpeningDropThresholdPct } from '../utils/livePaperEntry';
import { LIVE_PE_PROFIT_TARGET_PCT } from '../utils/livePeExit';
import {
  NIFTY_ENTRY_END_STORAGE_KEY,
  NIFTY_ENTRY_START_STORAGE_KEY,
  readNiftyEntryEnd,
  readNiftyEntryStart,
  readNiftyPaperTrades,
  writeNiftyPaperTrades
} from '../utils/niftyLiveMonitorPersistence';
import {
  DEFAULT_ENTRY_END,
  DEFAULT_ENTRY_START,
  getIstWindowEndMs,
  isValidEntryTimeWindow,
  isWithinEntryTimeWindow
} from '../utils/entryTimeWindow';

export interface LiveRankedStock {
  rank: number;
  symbol: string;
  instrumentToken: string;
  marketDate: string;
  lastCandleTime: string;
  lastCandleTimestamp: number;
  prevCloseDate: string;
  dataSource: 'MSTOCK_INTRADAY';
  open: number;
  high: number;
  low: number;
  prevClose: number;
  ltp: number;
  gapPct: number;
  intradayChangePct: number;
}

export interface NiftyHistoryAuditRecord extends Nifty50HistoryAuditRow {
  rankAtOpen: number | null;
  rankByDay: number | null;
}

export interface NiftyHistoryAuditResponse {
  marketDate: string;
  dataSource: 'MSTOCK_TYPEB_HISTORICAL';
  requestedAt: string;
  totalSymbols: number;
  verifiedCount: number;
  partialCount: number;
  unavailableCount: number;
  dataNotice: string;
  rows: NiftyHistoryAuditRecord[];
}

export interface LiveCandleBar {
  time: string;
  timestamp?: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface LivePeContract {
  symbol: string;
  token: string;
  strike: number;
  expiry: string;
  lotSize: number;
  ltp: number | null;
  marketDate: string;
  lastCandleTime: string | null;
}

export interface LivePeTrade {
  id: string;
  tradeDate: string;
  underlyingSymbol: string;
  strategyType?: 'NIFTY_OPENING_DROP' | 'FNO_OPENING_BREAK' | 'POC_FNO_OPEN_BREAK';
  rank: number;
  peSymbol: string;
  lotSize: number;
  quantity: number;
  openingDropPct: number;
  waitMinutes: number;
  targetProfitPct: number;
  entryStartTime?: string;
  entryEndTime?: string;
  entryAtMs: number;
  entryFilledAtMs?: number | null;
  exitAtMs: number;
  hardExitAtMs?: number;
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
  status: string;
  exitReason: string | null;
  error: string | null;
}

export interface PaperTradeRecord {
  id: string;
  date: string;
  rank: number;
  underlyingSymbol: string;
  peSymbol: string;
  lotSize: number;
  entryTime: string;
  entryPrice: number;
  currentPrice: number;
  priceAsOfMs?: number;
  exitTime: string | null;
  exitPrice: number | null;
  waitMinutes: number;
  entryAtMs?: number;
  hardExitAtMs?: number;
  targetProfitPct?: number;
  status: 'OPEN_PAPER' | 'CLOSED_PAPER';
  reason: string;
  pnl: number;
}

export interface NiftyLiveMonitorOptions {
  sessionToken: string | null;
  onSessionTokenChange: (token: string | null, maskedClient?: string) => void;
  waitMinutes: number;
  openingDropThresholdPct: number;
  selectedRanks: number[];
  stockLotSizes: Record<string, number>;
}

export function useNiftyLiveMonitor({
  sessionToken,
  onSessionTokenChange,
  waitMinutes,
  openingDropThresholdPct,
  selectedRanks,
  stockLotSizes
}: NiftyLiveMonitorOptions) {
  const [envStatus, setEnvStatus] = useState<{
    liveTradingEnabled: boolean;
    liveOrderSupported: boolean;
  } | null>(null);
  const [maskedClient, setMaskedClient] = useState('');
  const [isPolling, setIsPolling] = useState(false);
  const [pollLoading, setPollLoading] = useState(false);
  const [autoPaperTrade, setAutoPaperTrade] = useState(true);
  const [autoLiveTrade, setAutoLiveTrade] = useState(false);
  const [liveEntryStartTime, setLiveEntryStartTime] = useState(() => readNiftyEntryStart(localStorage, DEFAULT_ENTRY_START));
  const [liveEntryEndTime, setLiveEntryEndTime] = useState(() => readNiftyEntryEnd(localStorage, DEFAULT_ENTRY_END));
  const [livePeTrades, setLivePeTrades] = useState<LivePeTrade[]>([]);
  const [livePeTradesLoaded, setLivePeTradesLoaded] = useState(false);
  const [liveTradeError, setLiveTradeError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [scanMarketDate, setScanMarketDate] = useState<string | null>(null);
  const [scanDataNotice, setScanDataNotice] = useState<string | null>(null);
  const [freshnessNow, setFreshnessNow] = useState(Date.now());
  const [rankedStocks, setRankedStocks] = useState<LiveRankedStock[]>([]);
  const [scanDiagnostics, setScanDiagnostics] = useState<LiveTradeScanDiagnostic[]>([]);
  const [savedNiftyScans, setSavedNiftyScans] = useState<NiftyLiveScanSummary[]>([]);
  const [selectedSavedNiftyScanId, setSelectedSavedNiftyScanId] = useState('');
  const [savedNiftySnapshot, setSavedNiftySnapshot] = useState<NiftyLiveScanSnapshot | null>(null);
  const [savedNiftyLoading, setSavedNiftyLoading] = useState(false);
  const [savedNiftyError, setSavedNiftyError] = useState<string | null>(null);
  const [historyAuditDate, setHistoryAuditDate] = useState(() => getIstDateString());
  const [historyAuditLoading, setHistoryAuditLoading] = useState(false);
  const [historyAuditError, setHistoryAuditError] = useState<string | null>(null);
  const [historyAudit, setHistoryAudit] = useState<NiftyHistoryAuditResponse | null>(null);
  const [inspectedSymbol, setInspectedSymbol] = useState('');
  const [spotCandles, setSpotCandles] = useState<LiveCandleBar[]>([]);
  const [selectedOpeningCandle, setSelectedOpeningCandle] = useState<LiveCandleBar | null>(null);
  const [selectedOpeningCandleSource, setSelectedOpeningCandleSource] = useState<LiveTradeScanDiagnostic['openingCandleSource']>(null);
  const [peContract, setPeContract] = useState<LivePeContract | null>(null);
  const [peCandles, setPeCandles] = useState<LiveCandleBar[]>([]);
  const [breakdownStatus, setBreakdownStatus] = useState('Waiting for live 09:15–09:16 candle check');
  const [paperTrades, setPaperTrades] = useState<PaperTradeRecord[]>(() => readNiftyPaperTrades<PaperTradeRecord>());

  const niftyLivePeTrades = livePeTrades.filter(trade => !trade.strategyType || trade.strategyType === 'NIFTY_OPENING_DROP');
  const hasUnresolvedLiveTrades = niftyLivePeTrades.some(trade => !['CLOSED', 'ENTRY_REJECTED', 'ENTRY_CANCELLED'].includes(trade.status));
  const hasPersistedUnresolvedPosition = localStorage.getItem('mstock_unresolved_positions') === 'true';
  const unresolvedLivePositionFallback = !livePeTradesLoaded && hasPersistedUnresolvedPosition;
  const hasOpenPaperTrades = paperTrades.some(trade => trade.status === 'OPEN_PAPER');
  const hasNiftyUnresolvedPositions = hasUnresolvedLiveTrades || unresolvedLivePositionFallback || hasOpenPaperTrades;
  const isLiveEntryWindowValid = isValidEntryTimeWindow(liveEntryStartTime, liveEntryEndTime);
  const isOpeningDropThresholdValid = isValidOpeningDropThresholdPct(openingDropThresholdPct);
  const isFreshPaperPrice = (trade: PaperTradeRecord) => isFreshMStockCandle(trade.date, trade.priceAsOfMs, freshnessNow);
  const isFreshLiveTradePrice = (trade: LivePeTrade) => isFreshMStockCandle(trade.tradeDate, trade.currentPriceAsOfMs, freshnessNow);
  const latestSelectedPeCandle = peCandles[peCandles.length - 1];
  const isFreshSelectedPeCandle = Boolean(
    latestSelectedPeCandle &&
    isFreshMStockCandle(latestSelectedPeCandle.time.slice(0, 10), latestSelectedPeCandle.timestamp, freshnessNow)
  );

  useEffect(() => {
    writeNiftyPaperTrades(paperTrades);
  }, [paperTrades]);

  useEffect(() => {
    localStorage.setItem(NIFTY_ENTRY_START_STORAGE_KEY, liveEntryStartTime);
  }, [liveEntryStartTime]);

  useEffect(() => {
    localStorage.setItem(NIFTY_ENTRY_END_STORAGE_KEY, liveEntryEndTime);
  }, [liveEntryEndTime]);

  useEffect(() => {
    const timer = window.setInterval(() => setFreshnessNow(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!rankedStocks.length) return;
    const latestSpot = spotCandles[spotCandles.length - 1];
    const latestPe = peCandles[peCandles.length - 1];
    const rankDataStale = rankedStocks.some(stock => !isFreshMStockCandle(stock.marketDate, stock.lastCandleTimestamp, freshnessNow));
    const selectedDataStale = Boolean(
      (latestSpot && !isFreshMStockCandleSeries(spotCandles, freshnessNow)) ||
      (latestPe && !isFreshMStockCandleSeries(peCandles, freshnessNow))
    );
    if (rankDataStale || selectedDataStale) {
      setRankedStocks([]);
      setSpotCandles([]);
      setSelectedOpeningCandle(null);
      setSelectedOpeningCandleSource(null);
      setPeCandles([]);
      setPeContract(null);
      setScanMarketDate(null);
      setScanDataNotice('Displayed MStock candles have expired or are no longer from today; market values were cleared. Refresh to load verified current-session data.');
      setFeedError('Market data exceeded the 120-second freshness limit.');
    }
  }, [freshnessNow, rankedStocks, spotCandles, peCandles]);

  const pollTimerRef = useRef<number | null>(null);
  const pollInFlightRef = useRef(false);
  const inspectedSymbolRef = useRef('');
  inspectedSymbolRef.current = inspectedSymbol;
  const liveEntryAttemptsRef = useRef<Set<string>>(new Set());

  const checkServerStatus = async () => {
    try {
      const headers: Record<string, string> = {};
      if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
      const response = await fetch('/api/mstock/status', { headers });
      const data = await response.json();
      if (data?.ok) {
        setEnvStatus({
          liveTradingEnabled: Boolean(data.liveTradingEnabled),
          liveOrderSupported: Boolean(data.liveOrderSupported)
        });
        if (data.sessionClientCodeMasked) setMaskedClient(data.sessionClientCodeMasked);
      }
    } catch {
      // Server status check failed silently.
    }
  };

  const fetchLivePeTrades = async () => {
    if (!sessionToken) return;
    try {
      const response = await fetch('/api/mstock/live-pe-trades', {
        headers: { Authorization: `Bearer ${sessionToken}` }
      });
      const data = await response.json();
      if (response.ok && data?.ok) {
        setLivePeTrades(Array.isArray(data.trades) ? data.trades : []);
        setLivePeTradesLoaded(true);
      }
    } catch (error: any) {
      setLiveTradeError(error?.message || 'Could not refresh live broker trade status.');
    }
  };

  const loadSavedNiftySnapshot = async (id: string) => {
    if (!id) return;
    setSavedNiftyLoading(true);
    setSavedNiftyError(null);
    try {
      const response = await fetch(`/api/mstock/nifty50-scan/history/${encodeURIComponent(id)}`);
      const data = await response.json();
      if (!response.ok || !data?.ok || !data.snapshot) {
        throw new Error(data?.error || `Saved scan request failed (HTTP ${response.status}).`);
      }
      setSavedNiftySnapshot(data.snapshot);
      setSelectedSavedNiftyScanId(id);
    } catch (error) {
      setSavedNiftyError(error instanceof Error ? error.message : 'Saved NIFTY scan could not be loaded.');
    } finally {
      setSavedNiftyLoading(false);
    }
  };

  const refreshSavedNiftyScans = async () => {
    try {
      const response = await fetch('/api/mstock/nifty50-scan/history');
      const data = await response.json();
      if (!response.ok || !data?.ok || !Array.isArray(data.snapshots)) {
        throw new Error(data?.error || `Saved scan history request failed (HTTP ${response.status}).`);
      }
      const snapshots = data.snapshots as NiftyLiveScanSummary[];
      setSavedNiftyScans(snapshots);
      if (snapshots[0]) {
        setSelectedSavedNiftyScanId(snapshots[0].id);
        await loadSavedNiftySnapshot(snapshots[0].id);
      }
    } catch (error) {
      setSavedNiftyError(error instanceof Error ? error.message : 'Saved NIFTY scan history is unavailable.');
    }
  };

  const downloadSavedNiftySnapshot = () => {
    if (!savedNiftySnapshot) return;
    const blob = new Blob([JSON.stringify(savedNiftySnapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `nifty50_live_scan_${savedNiftySnapshot.marketDate}_${savedNiftySnapshot.dataReceivedAt.replace(/[:.]/g, '-')}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    void checkServerStatus();
  }, [sessionToken]);

  useEffect(() => {
    void refreshSavedNiftyScans();
  }, []);

  useEffect(() => {
    if (sessionToken) void fetchLivePeTrades();
    else {
      setLivePeTrades([]);
      setLivePeTradesLoaded(false);
    }
  }, [sessionToken]);

  const fetchLiveMarketSnapshot = async (overrideSymbol?: string) => {
    if (!sessionToken || (pollInFlightRef.current && !overrideSymbol)) return;
    pollInFlightRef.current = true;
    setPollLoading(true);
    setFeedError(null);
    setSelectedOpeningCandle(null);
    setSelectedOpeningCandleSource(null);
    try {
      const scanResponse = await fetch('/api/mstock/nifty50-scan', {
        headers: { Authorization: `Bearer ${sessionToken}` }
      });
      const scanJson = await scanResponse.json();
      if (!scanResponse.ok || !scanJson.ok) {
        const message = scanJson.error || `MStock scan returned HTTP ${scanResponse.status}.`;
        setRankedStocks([]);
        setScanDiagnostics([]);
        setSpotCandles([]);
        setSelectedOpeningCandle(null);
        setSelectedOpeningCandleSource(null);
        setPeCandles([]);
        setPeContract(null);
        setScanMarketDate(null);
        setLastUpdated(null);
        if (scanResponse.status === 401) {
          setIsPolling(false);
          onSessionTokenChange(null);
        } else {
          setFeedError(message);
          setScanDataNotice(message);
        }
        return;
      }

      if (scanJson.scanSnapshot) {
        setSavedNiftyScans(current => [
          scanJson.scanSnapshot,
          ...current.filter(snapshot => snapshot.id !== scanJson.scanSnapshot.id)
        ]);
      }
      if (scanJson.scanArchiveError) setSavedNiftyError(scanJson.scanArchiveError);

      const expectedMarketDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
      const ranked: LiveRankedStock[] = Array.isArray(scanJson.ranked) ? scanJson.ranked : [];
      const diagnostics: LiveTradeScanDiagnostic[] = Array.isArray(scanJson.diagnostics) ? scanJson.diagnostics : [];
      const scanServerMs = Date.parse(String(scanJson.dataReceivedAt || ''));
      const scanNowMs = Number.isFinite(scanServerMs) ? Math.max(Date.now(), scanServerMs) : Date.now();
      const freshRanked = ranked.filter(stock =>
        stock.marketDate === expectedMarketDate &&
        stock.dataSource === 'MSTOCK_INTRADAY' &&
        Boolean(stock.lastCandleTimestamp) &&
        scanNowMs - stock.lastCandleTimestamp <= 120_000 &&
        stock.lastCandleTimestamp <= scanNowMs
      );
      if (scanJson.marketDate !== expectedMarketDate) {
        setRankedStocks([]);
        setScanDiagnostics([]);
        setSpotCandles([]);
        setSelectedOpeningCandle(null);
        setSelectedOpeningCandleSource(null);
        setPeCandles([]);
        setPeContract(null);
        setScanMarketDate(null);
        setScanDataNotice(null);
        setLastUpdated(null);
        setFeedError('Live ranking data failed the current IST date/freshness check; old values were cleared.');
        return;
      }

      setRankedStocks(freshRanked);
      setScanDiagnostics(diagnostics);
      setScanMarketDate(scanJson.marketDate);
      const filteredNotice = freshRanked.length < ranked.length
        ? ` (${ranked.length - freshRanked.length} stale symbol(s) hidden on client.)`
        : '';
      const diagnosticsNotice = diagnostics.length !== 50
        ? ' The live scan response did not contain the expected 50 per-symbol diagnostic records; restart the current server to display complete trade reasoning.'
        : '';
      setScanDataNotice(scanJson.dataNotice ? `${scanJson.dataNotice}${filteredNotice}${diagnosticsNotice}` : diagnosticsNotice || null);
      setLastUpdated(new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }));

      if (freshRanked.length === 0) {
        setSpotCandles([]);
        setSelectedOpeningCandle(null);
        setSelectedOpeningCandleSource(null);
        setPeCandles([]);
        setPeContract(null);
        setFeedError('No symbols passed the current-date candle freshness check. Review the per-symbol reasons below.');
        return;
      }

      const targetRank = selectedRanks[0] || 1;
      const defaultPick = freshRanked.find(stock => stock.rank === targetRank) || freshRanked[0];
      const currentInspected = inspectedSymbolRef.current;
      const activeSymbol = overrideSymbol || (freshRanked.some(stock => stock.symbol === currentInspected) ? currentInspected : '') || defaultPick?.symbol || '';

      if (activeSymbol) {
        if (inspectedSymbolRef.current !== activeSymbol) {
          inspectedSymbolRef.current = activeSymbol;
          setInspectedSymbol(activeSymbol);
        }
        const stock = freshRanked.find(item => item.symbol === activeSymbol);
        const candleParams = new URLSearchParams({ symbol: activeSymbol, spotToken: stock?.instrumentToken || '' });
        const candleResponse = await fetch(`/api/mstock/live-candles?${candleParams.toString()}`, {
          headers: { Authorization: `Bearer ${sessionToken}` }
        });
        const candleJson = await candleResponse.json();
        if (!candleResponse.ok || !candleJson.ok) {
          const message = candleJson.error || 'Could not fetch 1-minute candles for selected symbol.';
          setSpotCandles([]);
          setPeCandles([]);
          setPeContract(null);
          if (candleResponse.status === 401) {
            setIsPolling(false);
            setFeedError(message);
            onSessionTokenChange(null);
          } else {
            setFeedError(message);
          }
          return;
        }

        const fetchedSpotCandles: LiveCandleBar[] = candleJson.spotCandles || [];
        const rawPeCandles: LiveCandleBar[] = candleJson.peCandles || [];
        const rawPeContract: LivePeContract | null = candleJson.peContract || null;
        const candleServerMs = Date.parse(String(candleJson.dataReceivedAt || ''));
        const candleNowMs = Number.isFinite(candleServerMs) ? Math.max(Date.now(), candleServerMs) : Date.now();
        const latestSpotCandle = fetchedSpotCandles[fetchedSpotCandles.length - 1];
        const firstReturnedCandle = fetchedSpotCandles[0];
        const candleDate = (time: string) => String(time).slice(0, 10);
        if (
          candleJson.marketDate !== expectedMarketDate ||
          !firstReturnedCandle ||
          candleDate(firstReturnedCandle.time) !== expectedMarketDate ||
          !latestSpotCandle?.timestamp ||
          candleNowMs - latestSpotCandle.timestamp > 120_000 ||
          latestSpotCandle.timestamp > candleNowMs ||
          !isFreshMStockCandleSeries(fetchedSpotCandles, candleNowMs)
        ) {
          setSpotCandles([]);
          setPeCandles([]);
          setPeContract(null);
          setFeedError(`Selected-symbol (${activeSymbol}) candles failed the current date or freshness check; candle panel was cleared.`);
          return;
        }

        const peSeriesFresh = rawPeCandles.length > 0 &&
          rawPeCandles.every(candle => candleDate(candle.time) === expectedMarketDate) &&
          isFreshMStockCandleSeries(rawPeCandles, candleNowMs);
        const fetchedPeCandles = peSeriesFresh ? rawPeCandles : [];
        const fetchedPe = peSeriesFresh ? rawPeContract : (rawPeContract ? { ...rawPeContract, ltp: null } : null);
        setSpotCandles(fetchedSpotCandles);
        setPeCandles(fetchedPeCandles);
        setPeContract(fetchedPe);

        const openingCandle: LiveCandleBar | null =
          candleJson.openingCandle && String(candleJson.openingCandle.time || '').slice(11, 16) === '09:15'
            ? candleJson.openingCandle
            : firstReturnedCandle.time.slice(11, 16) === '09:15'
              ? firstReturnedCandle
              : null;
        setSelectedOpeningCandle(openingCandle);
        setSelectedOpeningCandleSource(openingCandle
          ? candleJson.openingCandleSource === 'CACHED_09:15_CANDLE'
            ? 'CACHED_09:15_CANDLE'
            : 'INTRADAY_09:15_CANDLE'
          : null);
        const firstCandle = openingCandle || firstReturnedCandle;
        const livePePrice = fetchedPeCandles.length > 0 ? fetchedPeCandles[fetchedPeCandles.length - 1].close : null;
        const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
        const istTime = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false
        }).format(new Date());
        const isEntryWindowOpen = isLiveEntryWindowValid && isWithinEntryTimeWindow(istTime, liveEntryStartTime, liveEntryEndTime);
        const hardExitAtMs = getIstWindowEndMs(todayStr, liveEntryEndTime);
        const entryWindowStatus = !isLiveEntryWindowValid
          ? 'entry window invalid; entries are blocked'
          : isEntryWindowOpen
            ? 'entry window is open'
            : istTime < liveEntryStartTime
              ? `entry window opens at ${liveEntryStartTime} IST`
              : `entry window ended at ${liveEntryEndTime} IST`;

        if (!firstCandle) {
          setBreakdownStatus('No 1-minute candles returned yet for today (market may be pre-open or closed).');
        } else {
          const openingDropPct = openingCandle ? getOpeningDropPct(openingCandle.open, openingCandle.low) : 0;
          const isBreakdown = openingCandle
            ? isQualifyingOpeningDrop(openingCandle.open, openingCandle.low, openingDropThresholdPct)
            : false;
          setBreakdownStatus(
            !openingCandle
              ? `Live feed active on ${activeSymbol} (${firstReturnedCandle.time.slice(11, 16)}–${latestSpotCandle.time.slice(11, 16)} IST, Session Open ₹${(stock?.open ?? firstReturnedCandle.open).toFixed(2)}); MStock's rolling ~22-bar /intraday window no longer contains the 09:15 bar, so new opening-drop entries are paused (${entryWindowStatus}).`
              : isBreakdown
                ? `PE signal on ${activeSymbol}: first-candle drop ${openingDropPct.toFixed(2)}% meets the ${openingDropThresholdPct.toFixed(2)}% rule; ${entryWindowStatus}.`
                : `No PE Entry on ${activeSymbol}: 1st candle drop is ${openingDropPct.toFixed(2)}% (minimum ${openingDropThresholdPct.toFixed(2)}%; Low ₹${openingCandle.low.toFixed(2)}, Open ₹${openingCandle.open.toFixed(2)})`
          );
          logAppAction('LIVE_MONITOR', 'SNAPSHOT_EVALUATED', {
            symbol: activeSymbol,
            rank: stock?.rank,
            spotOpen: (openingCandle || firstCandle).open,
            spotLow: (openingCandle || firstCandle).low,
            has0915Candle: Boolean(openingCandle),
            openingDropPct,
            minOpeningDropPct: openingDropThresholdPct,
            isBreakdown,
            isEntryWindowOpen,
            entryStartTime: liveEntryStartTime,
            entryEndTime: liveEntryEndTime,
            spotCandlesCount: fetchedSpotCandles.length,
            peSymbol: fetchedPe?.symbol || null,
            peLtp: livePePrice
          });

          setPaperTrades(previous => {
            let updated = previous.map(trade => {
              if (trade.status !== 'OPEN_PAPER') return trade;
              const isCurrentSymbol = trade.underlyingSymbol === activeSymbol && trade.peSymbol === fetchedPe?.symbol && livePePrice !== null;
              const currentPrice = isCurrentSymbol ? livePePrice! : trade.currentPrice;
              const priceAsOfMs = isCurrentSymbol ? fetchedPeCandles[fetchedPeCandles.length - 1]?.timestamp : trade.priceAsOfMs;
              const newPnl = Math.round(((currentPrice - trade.entryPrice) * trade.lotSize - 40) * 100) / 100;
              const legacyManualEntryAt = trade.id.startsWith('PAPER_MAN_') ? Number(trade.id.replace('PAPER_MAN_', '')) : 0;
              const entryAtMs = trade.entryAtMs || legacyManualEntryAt || getIstWindowEndMs(trade.date, DEFAULT_ENTRY_START);
              const positionHardExitAtMs = Number.isFinite(trade.hardExitAtMs)
                ? trade.hardExitAtMs!
                : getIstWindowEndMs(trade.date, isLiveEntryWindowValid ? liveEntryEndTime : DEFAULT_ENTRY_END);
              const exitDeadlineMs = Math.min(entryAtMs + trade.waitMinutes * 60 * 1000, positionHardExitAtMs);
              const targetProfitPct = trade.targetProfitPct ?? LIVE_PE_PROFIT_TARGET_PCT;
              const targetReached = isCurrentSymbol && currentPrice >= trade.entryPrice * (1 + targetProfitPct / 100);
              const hardExitReached = Date.now() >= positionHardExitAtMs;
              const waitLimitReached = Date.now() >= exitDeadlineMs;
              if ((hardExitReached || waitLimitReached || targetReached) && isCurrentSymbol) {
                const exitReason = hardExitReached
                  ? `Entry window hard exit reached (${liveEntryEndTime} IST)`
                  : waitLimitReached
                    ? `Maximum ${trade.waitMinutes}-minute hold after entry reached`
                    : `PE premium reached +${targetProfitPct}% profit target`;
                logAppAction('PAPER_TRADE', 'AUTO_PAPER_EXIT', {
                  tradeId: trade.id,
                  symbol: trade.underlyingSymbol,
                  peSymbol: trade.peSymbol,
                  entryPrice: trade.entryPrice,
                  exitPrice: currentPrice,
                  waitMinutes: trade.waitMinutes,
                  hardExitAtMs: positionHardExitAtMs,
                  exitReason,
                  netPnl: newPnl
                });
                return {
                  ...trade,
                  currentPrice,
                  priceAsOfMs,
                  exitPrice: currentPrice,
                  exitTime: new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }),
                  status: 'CLOSED_PAPER' as const,
                  pnl: newPnl,
                  reason: `${exitReason}. Paper exit @ ₹${currentPrice.toFixed(2)}.`
                };
              }
              return isCurrentSymbol ? { ...trade, currentPrice, priceAsOfMs, pnl: newPnl } : trade;
            });

            if (
              autoPaperTrade && isBreakdown && isEntryWindowOpen && fetchedPe &&
              Number.isInteger(fetchedPe.lotSize) && fetchedPe.lotSize > 0 && livePePrice !== null &&
              stock && selectedRanks.includes(stock.rank)
            ) {
              const alreadyExists = updated.some(trade => trade.date === todayStr && trade.underlyingSymbol === activeSymbol);
              if (!alreadyExists) {
                const lotSize = fetchedPe.lotSize;
                logAppAction('PAPER_TRADE', 'AUTO_PAPER_ENTRY', {
                  symbol: activeSymbol,
                  rank: stock.rank,
                  peSymbol: fetchedPe.symbol,
                  lotSize,
                  entryPrice: livePePrice,
                  waitMinutes,
                  entryStartTime: liveEntryStartTime,
                  entryEndTime: liveEntryEndTime
                });
                updated = [{
                  id: `PAPER_${todayStr}_${activeSymbol}`,
                  date: todayStr,
                  rank: stock.rank,
                  underlyingSymbol: activeSymbol,
                  peSymbol: fetchedPe.symbol,
                  lotSize,
                  entryTime: new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }),
                  entryPrice: livePePrice,
                  currentPrice: livePePrice,
                  priceAsOfMs: fetchedPeCandles[fetchedPeCandles.length - 1]?.timestamp,
                  exitTime: null,
                  exitPrice: null,
                  waitMinutes,
                  entryAtMs: Date.now(),
                  hardExitAtMs,
                  targetProfitPct: LIVE_PE_PROFIT_TARGET_PCT,
                  status: 'OPEN_PAPER',
                  reason: `Auto Paper Entry: ${activeSymbol} (Rank #${stock.rank}, +${stock.gapPct}% gap) dropped ${openingDropPct.toFixed(2)}% from Open ₹${firstCandle.open.toFixed(2)} (minimum ${openingDropThresholdPct.toFixed(2)}%).`,
                  pnl: -40
                }, ...updated];
              }
            }
            return updated;
          });

          if (
            isPolling && autoLiveTrade && isLiveEntryWindowValid && isEntryWindowOpen && isBreakdown && fetchedPe &&
            livePePrice !== null && stock && selectedRanks.includes(stock.rank) &&
            envStatus?.liveTradingEnabled && envStatus.liveOrderSupported
          ) {
            const entryAttemptKey = `${todayStr}:${activeSymbol}`;
            if (!liveEntryAttemptsRef.current.has(entryAttemptKey)) {
              liveEntryAttemptsRef.current.add(entryAttemptKey);
              try {
                const entryResponse = await fetch('/api/mstock/live-pe-trades/entry', {
                  method: 'POST',
                  headers: {
                    Authorization: `Bearer ${sessionToken}`,
                    'Content-Type': 'application/json'
                  },
                  body: JSON.stringify({
                    symbol: activeSymbol,
                    rank: stock.rank,
                    selectedRanks,
                    peToken: fetchedPe.token,
                    peSymbol: fetchedPe.symbol,
                    waitMinutes,
                    openingDropThresholdPct,
                    entryStartTime: liveEntryStartTime,
                    entryEndTime: liveEntryEndTime
                  })
                });
                const entryJson = await entryResponse.json();
                if (!entryResponse.ok || !entryJson?.ok) {
                  setLiveTradeError(entryJson?.error || 'Live PE order submission was rejected.');
                } else {
                  if (entryJson.retryable) liveEntryAttemptsRef.current.delete(entryAttemptKey);
                  setLiveTradeError(entryJson.warning || null);
                  if (entryJson.trade) {
                    setLivePeTrades(previous => [entryJson.trade, ...previous.filter(trade => trade.id !== entryJson.trade.id)]);
                  }
                  logAppAction('LIVE_MONITOR', 'PE_ENTRY_REQUESTED', {
                    symbol: activeSymbol,
                    rank: stock.rank,
                    peSymbol: fetchedPe.symbol,
                    openingDropPct,
                    waitMinutes,
                    entryStartTime: liveEntryStartTime,
                    entryEndTime: liveEntryEndTime,
                    brokerStatus: entryJson.trade?.status,
                    skipped: entryJson.skipped,
                    spreadPct: entryJson.spreadPct
                  });
                }
              } catch (error: any) {
                setLiveTradeError(error?.message || 'Live PE order request failed. Check the broker order book before retrying.');
              }
            }
          }
          await fetchLivePeTrades();
        }
      }
    } catch (error: any) {
      setFeedError(error?.message || 'Live feed request failed.');
      setRankedStocks([]);
      setScanDiagnostics([]);
      setSpotCandles([]);
      setSelectedOpeningCandle(null);
      setSelectedOpeningCandleSource(null);
      setPeCandles([]);
      setPeContract(null);
      setLastUpdated(null);
      setScanMarketDate(null);
    } finally {
      pollInFlightRef.current = false;
      setPollLoading(false);
    }
  };

  const latestFetchRef = useRef(fetchLiveMarketSnapshot);
  latestFetchRef.current = fetchLiveMarketSnapshot;

  useEffect(() => {
    if (isPolling && sessionToken) {
      latestFetchRef.current();
      pollTimerRef.current = window.setInterval(() => latestFetchRef.current(), 30_000);
    } else if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    return () => {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [isPolling, sessionToken]);

  const fetchNiftyHistoryAudit = async () => {
    if (!sessionToken || !historyAuditDate) return;
    setHistoryAuditLoading(true);
    setHistoryAuditError(null);
    setHistoryAudit(null);
    try {
      const params = new URLSearchParams({ date: historyAuditDate });
      const response = await fetch(`/api/mstock/nifty50-history-audit?${params.toString()}`, {
        headers: { Authorization: `Bearer ${sessionToken}` }
      });
      const data = await response.json();
      if (!response.ok || !data?.ok) throw new Error(data?.error || `Historical audit failed (HTTP ${response.status}).`);
      const rows = Array.isArray(data.rows) ? data.rows : [];
      const symbols = new Set(rows.map((row: NiftyHistoryAuditRecord) => row.symbol));
      if (
        data.marketDate !== historyAuditDate ||
        data.dataSource !== 'MSTOCK_TYPEB_HISTORICAL' ||
        data.totalSymbols !== 50 ||
        rows.length !== 50 ||
        symbols.size !== 50
      ) {
        throw new Error('The server response did not contain exactly 50 unique, date-matched MStock rows; no results were displayed.');
      }
      setHistoryAudit(data as NiftyHistoryAuditResponse);
    } catch (error: any) {
      setHistoryAuditError(error?.message || 'Could not load historical Nifty 50 data.');
    } finally {
      setHistoryAuditLoading(false);
    }
  };

  const exportNiftyHistoryAuditCsv = () => {
    if (!historyAudit) return;
    const csvCell = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const headers = [
      'Market_Date', 'Opening_Rank', 'Full_Day_Rank', 'Symbol', 'Previous_Close_Date', 'Previous_Close',
      '09:15_Candle_Time_IST', '09:15_Open', 'Opening_Gap_Pct', 'Session_Close_Date', 'Session_Close',
      'Full_Day_Change_Pct', 'Verification_Status', 'Opening_Data_Status', 'Full_Day_Data_Status'
    ];
    const rows = historyAudit.rows.map(row => [
      historyAudit.marketDate, row.rankAtOpen, row.rankByDay, row.symbol, row.previousCloseDate, row.previousClose,
      row.openingTime, row.openingPrice, row.openingGapPct, row.sessionCloseDate, row.sessionClose,
      row.dailyChangePct, row.status, row.openingError, row.fullDayError
    ]);
    const csv = [headers, ...rows].map(row => row.map(csvCell).join(',')).join('\n');
    const link = document.createElement('a');
    link.href = `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`;
    link.download = `nifty50_opening_gain_audit_${historyAudit.marketDate}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleManualPaperEnter = () => {
    const now = new Date();
    const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now);
    const nowIst = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false
    }).format(now);
    if (!isLiveEntryWindowValid || !isWithinEntryTimeWindow(nowIst, liveEntryStartTime, liveEntryEndTime)) {
      setFeedError(`Manual paper entries are only allowed during ${liveEntryStartTime}–${liveEntryEndTime} IST.`);
      return;
    }
    if (!inspectedSymbol || !peContract) return;
    const currentPeCandle = peCandles[peCandles.length - 1];
    const livePrice = currentPeCandle?.close;
    if (
      !currentPeCandle?.timestamp ||
      String(currentPeCandle.time).slice(0, 10) !== todayStr ||
      !livePrice ||
      livePrice <= 0 ||
      currentPeCandle.timestamp > Date.now() ||
      Date.now() - currentPeCandle.timestamp > 120_000
    ) {
      setFeedError('Cannot enter manual paper trade: no fresh, date-verified PE candle is available.');
      return;
    }
    const stock = rankedStocks.find(item => item.symbol === inspectedSymbol);
    if (!stock) {
      setFeedError('Cannot enter manual paper trade: the selected stock is not in the verified current-session rank list.');
      return;
    }
    if (!Number.isInteger(peContract.lotSize) || peContract.lotSize <= 0) {
      setFeedError('Cannot enter manual paper trade: the selected PE contract has no verified lot size.');
      return;
    }
    const lotSize = peContract.lotSize;
    logAppAction('PAPER_TRADE', 'MANUAL_PAPER_ENTRY', {
      symbol: inspectedSymbol,
      rank: stock.rank,
      peSymbol: peContract.symbol,
      lotSize,
      entryPrice: livePrice,
      waitMinutes
    });
    setPaperTrades(previous => [{
      id: `PAPER_MAN_${Date.now()}`,
      date: todayStr,
      rank: stock.rank,
      underlyingSymbol: inspectedSymbol,
      peSymbol: peContract.symbol,
      lotSize,
      entryTime: now.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }),
      entryPrice: livePrice,
      currentPrice: livePrice,
      priceAsOfMs: currentPeCandle.timestamp,
      exitTime: null,
      exitPrice: null,
      waitMinutes,
      entryAtMs: now.getTime(),
      hardExitAtMs: getIstWindowEndMs(todayStr, liveEntryEndTime),
      targetProfitPct: LIVE_PE_PROFIT_TARGET_PCT,
      status: 'OPEN_PAPER',
      reason: `Manual paper entry at verified MStock PE candle ₹${livePrice.toFixed(2)} (No real broker order).`,
      pnl: -40
    }, ...previous]);
  };

  const handleClosePaperTrade = (id: string) => {
    const target = paperTrades.find(trade => trade.id === id && trade.status === 'OPEN_PAPER');
    if (target && (!isFreshPaperPrice(target) || (target.priceAsOfMs || 0) > Date.now())) {
      setFeedError('Cannot mark this paper trade closed: its PE price is not fresh and date-verified. Refresh MStock data first.');
      return;
    }
    if (target) {
      logAppAction('PAPER_TRADE', 'MANUAL_PAPER_EXIT', {
        tradeId: target.id,
        symbol: target.underlyingSymbol,
        peSymbol: target.peSymbol,
        entryPrice: target.entryPrice,
        exitPrice: target.currentPrice,
        netPnl: target.pnl
      });
    }
    setPaperTrades(previous => previous.map(trade =>
      trade.id === id && trade.status === 'OPEN_PAPER'
        ? {
            ...trade,
            status: 'CLOSED_PAPER',
            exitTime: new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }),
            exitPrice: trade.currentPrice,
            reason: `Manual Paper Exit @ verified PE candle ₹${trade.currentPrice.toFixed(2)}`
          }
        : trade
    ));
  };

  const exportPaperTradesCsv = () => {
    const headers = [
      'Paper_Trade_ID', 'Date', 'Gainer_Rank', 'Underlying_Stock', 'Traded_PE_Contract', 'Lot_Size',
      'Entry_Time', 'PE_Entry_Price', 'Current_Or_Exit_Price', 'Price_Source', 'Price_As_Of_IST',
      'Current_Mark_Is_Fresh', 'Wait_Minutes', 'Status', 'Paper_Net_PnL', 'Notes'
    ].join(',');
    const rows = paperTrades.map(trade => {
      const hasRecordedExit = trade.status === 'CLOSED_PAPER' && Number.isFinite(trade.exitPrice) && Number(trade.exitPrice) > 0;
      const hasFreshOpenMark = trade.status === 'OPEN_PAPER' && isFreshPaperPrice(trade);
      return [
        trade.id,
        trade.date,
        `#${trade.rank}`,
        trade.underlyingSymbol,
        trade.peSymbol,
        trade.lotSize,
        trade.entryTime,
        trade.entryPrice.toFixed(2),
        hasRecordedExit ? Number(trade.exitPrice).toFixed(2) : hasFreshOpenMark ? trade.currentPrice.toFixed(2) : '',
        hasRecordedExit ? 'PAPER_SIMULATED_EXIT' : hasFreshOpenMark ? 'MStock_Type_B_intraday_candle' : 'Unavailable',
        trade.priceAsOfMs ? new Date(trade.priceAsOfMs).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }) : '',
        trade.status === 'CLOSED_PAPER' ? 'NOT_APPLICABLE_CLOSED' : hasFreshOpenMark ? 'YES' : 'NO',
        trade.waitMinutes,
        trade.status,
        hasRecordedExit || hasFreshOpenMark ? trade.pnl.toFixed(2) : '',
        `"${trade.reason.replace(/"/g, '""')}"`
      ].join(',');
    });
    const csvContent = 'data:text/csv;charset=utf-8,' + encodeURIComponent(headers + '\n' + rows.join('\n'));
    const link = document.createElement('a');
    link.setAttribute('href', csvContent);
    link.setAttribute('download', 'mstock_live_paper_trades.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    logAppAction('EXPORT', 'PAPER_TRADES_CSV_DOWNLOADED', { rowCount: paperTrades.length });
  };

  return {
    envStatus,
    setEnvStatus,
    maskedClient,
    setMaskedClient,
    isPolling,
    setIsPolling,
    pollLoading,
    setPollLoading,
    autoPaperTrade,
    setAutoPaperTrade,
    autoLiveTrade,
    setAutoLiveTrade,
    liveEntryStartTime,
    setLiveEntryStartTime,
    liveEntryEndTime,
    setLiveEntryEndTime,
    livePeTrades,
    setLivePeTrades,
    livePeTradesLoaded,
    setLivePeTradesLoaded,
    liveTradeError,
    setLiveTradeError,
    lastUpdated,
    setLastUpdated,
    feedError,
    setFeedError,
    scanMarketDate,
    setScanMarketDate,
    scanDataNotice,
    setScanDataNotice,
    freshnessNow,
    setFreshnessNow,
    rankedStocks,
    setRankedStocks,
    scanDiagnostics,
    setScanDiagnostics,
    savedNiftyScans,
    setSavedNiftyScans,
    selectedSavedNiftyScanId,
    setSelectedSavedNiftyScanId,
    savedNiftySnapshot,
    setSavedNiftySnapshot,
    savedNiftyLoading,
    setSavedNiftyLoading,
    savedNiftyError,
    setSavedNiftyError,
    historyAuditDate,
    setHistoryAuditDate,
    historyAuditLoading,
    setHistoryAuditLoading,
    historyAuditError,
    setHistoryAuditError,
    historyAudit,
    setHistoryAudit,
    inspectedSymbol,
    setInspectedSymbol,
    spotCandles,
    setSpotCandles,
    selectedOpeningCandle,
    setSelectedOpeningCandle,
    selectedOpeningCandleSource,
    setSelectedOpeningCandleSource,
    peContract,
    setPeContract,
    peCandles,
    setPeCandles,
    breakdownStatus,
    setBreakdownStatus,
    paperTrades,
    setPaperTrades,
    hasUnresolvedLiveTrades,
    niftyLivePeTrades,
    unresolvedLivePositionFallback,
    hasNiftyUnresolvedPositions,
    hasOpenPaperTrades,
    isLiveEntryWindowValid,
    isOpeningDropThresholdValid,
    isFreshPaperPrice,
    isFreshLiveTradePrice,
    isFreshSelectedPeCandle,
    checkServerStatus,
    fetchLivePeTrades,
    loadSavedNiftySnapshot,
    refreshSavedNiftyScans,
    downloadSavedNiftySnapshot,
    fetchLiveMarketSnapshot,
    fetchNiftyHistoryAudit,
    exportNiftyHistoryAuditCsv,
    handleManualPaperEnter,
    handleClosePaperTrade,
    exportPaperTradesCsv,
    sessionToken,
    onSessionTokenChange,
    waitMinutes,
    openingDropThresholdPct,
    selectedRanks,
    stockLotSizes
  };
}

export type NiftyLiveMonitorController = ReturnType<typeof useNiftyLiveMonitor>;