import { useState, useEffect, useRef } from 'react';
import { apiFetch as fetch } from '../utils/apiClient';
import {
  Activity,
  Shield,
  Play,
  Pause,
  RefreshCw,
  Download,
  AlertCircle,
  Key,
  Clock,
  TrendingDown,
  Lock
} from 'lucide-react';
import EntryTimeWindowFields from './EntryTimeWindowFields';
import FnoOpeningBreakStrategy from './FnoOpeningBreakStrategy';
import FnoScannerTab from './FnoScannerTab';
import { getIstDateString, isFreshMStockCandle, isFreshMStockCandleSeries } from '../breakout/liveQuote';
import {
  useNiftyLiveMonitor,
  type LiveCandleBar,
  type LivePeContract,
  type LivePeTrade,
  type LiveRankedStock,
  type NiftyHistoryAuditRecord,
  type NiftyHistoryAuditResponse,
  type PaperTradeRecord
} from '../hooks/useNiftyLiveMonitor';
import { useFnoOpeningBreakMonitor } from '../hooks/useFnoOpeningBreakMonitor';
import { logAppAction } from '../utils/appLogger';
import { getOpeningDropPct, isQualifyingOpeningDrop, isValidOpeningDropThresholdPct } from '../utils/livePaperEntry';
import { getNiftyScanProgressStatus } from '../utils/niftyLiveMonitorState';
import { LIVE_PE_PROFIT_TARGET_PCT } from '../utils/livePeExit';
import { evaluateLiveTradeDiagnostic, type LiveTradeScanDiagnostic } from '../utils/liveTradeExplainer';
import type { Nifty50HistoryAuditRow } from '../utils/nifty50HistoryAudit';
import type { NiftyLiveScanSnapshot, NiftyLiveScanSummary } from '../utils/niftyLiveScanArchive';
import {
  DEFAULT_ENTRY_END,
  DEFAULT_ENTRY_START,
  getIstWindowEndMs,
  isValidEntryTimeWindow,
  isWithinEntryTimeWindow
} from '../utils/entryTimeWindow';

interface LivePaperMonitorTabProps {
  sessionToken: string | null;
  onSessionTokenChange: (token: string | null, maskedClient?: string) => void;
  onUnresolvedPositionsChange: (hasUnresolvedPositions: boolean) => void;
  waitMinutes: number;
  openingDropThresholdPct: number;
  selectedRanks: number[];
  stockLotSizes: Record<string, number>;
  presentation?: 'legacy' | 'fno-scanner';
}

export default function LivePaperMonitorTab({
  sessionToken,
  onSessionTokenChange,
  onUnresolvedPositionsChange,
  waitMinutes,
  openingDropThresholdPct,
  selectedRanks,
  stockLotSizes,
  presentation = 'legacy'
}: LivePaperMonitorTabProps) {
  const nifty = useNiftyLiveMonitor({
    sessionToken,
    onSessionTokenChange,
    waitMinutes,
    openingDropThresholdPct,
    selectedRanks,
    stockLotSizes
  });
  const {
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
    fetchLiveMarketSnapshot: runNiftySnapshot,
    fetchNiftyHistoryAudit: runNiftyHistoryAudit,
    exportNiftyHistoryAuditCsv: downloadNiftyAuditCsv,
    handleManualPaperEnter: enterNiftyPaperTrade,
    handleClosePaperTrade: closeNiftyPaperTrade,
    exportPaperTradesCsv: downloadNiftyPaperTradesCsv
  } = nifty;
  const [hasFnoUnresolvedPositions, setHasFnoUnresolvedPositions] = useState(() =>
    localStorage.getItem('mstock_fno_unresolved_positions') === 'true'
  );
  const fnoMonitor = useFnoOpeningBreakMonitor({
    sessionToken,
    liveTradingEnabled: Boolean(envStatus?.liveTradingEnabled),
    liveOrderSupported: Boolean(envStatus?.liveOrderSupported),
    onUnresolvedPositionsChange: value => {
      localStorage.setItem('mstock_fno_unresolved_positions', String(value));
      setHasFnoUnresolvedPositions(value);
    },
    onLiveTradesRefresh: fetchLivePeTrades
  });
  const hasUnresolvedPositions = hasNiftyUnresolvedPositions || hasFnoUnresolvedPositions;
  const hasUnresolvedNiftyLiveTrades = niftyLivePeTrades.some(trade => !['CLOSED', 'ENTRY_REJECTED', 'ENTRY_CANCELLED'].includes(trade.status));

  useEffect(() => {
    onUnresolvedPositionsChange(hasUnresolvedPositions);
  }, [hasUnresolvedPositions, onUnresolvedPositionsChange]);

  const pollInFlightRef = useRef(false);
  const inspectedSymbolRef = useRef('');
  const liveEntryAttemptsRef = useRef<Set<string>>(new Set());
  inspectedSymbolRef.current = inspectedSymbol;

  const handleDisconnect = async () => {
    let confirmedHandoff = false;
    if (hasUnresolvedPositions) {
      if (!window.confirm('There is an open paper/live position or unresolved broker order. Disconnecting stops Live Monitor polling and removes the server MStock session, so automatic exits may no longer be managed. Confirm the position is closed or that you are taking over monitoring in MStock. Disconnect anyway?')) return;
      confirmedHandoff = true;
    }
    if (sessionToken) {
      let response = await fetch('/api/mstock/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmPositionHandoff: confirmedHandoff })
      });
      if (response.status === 409) {
        const warning = await response.json();
        if (!window.confirm(warning.error || 'An unresolved live position exists. Confirm you have taken over monitoring before disconnecting.')) return;
        response = await fetch('/api/mstock/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirmPositionHandoff: true })
        });
      }
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        setLiveTradeError(result.error || 'Could not disconnect the MStock session.');
        return;
      }
    }
    setIsPolling(false);
    onSessionTokenChange(null);
    setRankedStocks([]);
    setScanDiagnostics([]);
    setSpotCandles([]);
    setPeCandles([]);
    setPeContract(null);
    setScanMarketDate(null);
    setScanDataNotice(null);
    setLastUpdated(null);
  };

  const fetchLiveMarketSnapshot = async (overrideSymbol?: string) => {
    if (!sessionToken) return;
    if (pollInFlightRef.current && !overrideSymbol) return;
    pollInFlightRef.current = true;
    setPollLoading(true);
    setFeedError(null);
    setSelectedOpeningCandle(null);
    setSelectedOpeningCandleSource(null);
    try {
      const scanResp = await fetch('/api/mstock/nifty50-scan', {
        headers: { Authorization: `Bearer ${sessionToken}` }
      });
      const scanJson = await scanResp.json();
      if (!scanResp.ok || !scanJson.ok) {
        const msg = scanJson.error || `MStock scan returned HTTP ${scanResp.status}.`;
        setRankedStocks([]);
        setScanDiagnostics([]);
        setSpotCandles([]);
        setSelectedOpeningCandle(null);
        setSelectedOpeningCandleSource(null);
        setPeCandles([]);
        setPeContract(null);
        setScanMarketDate(null);
        setLastUpdated(null);
        if (scanResp.status === 401) {
          setIsPolling(false);
          onSessionTokenChange(null);
        } else {
          setFeedError(msg);
          setScanDataNotice(msg);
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
      const defaultPick = freshRanked.find(s => s.rank === targetRank) || freshRanked[0];
      const currentInspected = inspectedSymbolRef.current;
      const activeSym = overrideSymbol || (freshRanked.some(s => s.symbol === currentInspected) ? currentInspected : '') || defaultPick?.symbol || '';

      if (activeSym) {
        if (inspectedSymbolRef.current !== activeSym) {
          inspectedSymbolRef.current = activeSym;
          setInspectedSymbol(activeSym);
        }
        const stockObj = freshRanked.find(s => s.symbol === activeSym);
        const candleParams = new URLSearchParams({
          symbol: activeSym,
          spotToken: stockObj?.instrumentToken || ''
        });
        const cResp = await fetch(`/api/mstock/live-candles?${candleParams.toString()}`, {
          headers: { Authorization: `Bearer ${sessionToken}` }
        });
        const cJson = await cResp.json();
        if (!cResp.ok || !cJson.ok) {
          const msg = cJson.error || 'Could not fetch 1-minute candles for selected symbol.';
          setSpotCandles([]);
          setPeCandles([]);
          setPeContract(null);
          if (cResp.status === 401) {
            setIsPolling(false);
            setFeedError(msg);
            onSessionTokenChange(null);
          } else {
            setFeedError(msg);
          }
          return;
        }

        const fetchedSpotCandles: LiveCandleBar[] = cJson.spotCandles || [];
        const rawPeCandles: LiveCandleBar[] = cJson.peCandles || [];
        const rawPeContract: LivePeContract | null = cJson.peContract || null;
        const candleServerMs = Date.parse(String(cJson.dataReceivedAt || ''));
        const candleNowMs = Number.isFinite(candleServerMs) ? Math.max(Date.now(), candleServerMs) : Date.now();
        const latestSpotCandle = fetchedSpotCandles[fetchedSpotCandles.length - 1];
        const firstReturnedCandle = fetchedSpotCandles[0];
        const candleDate = (time: string) => String(time).slice(0, 10);
        if (
          cJson.marketDate !== expectedMarketDate ||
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
          setFeedError(`Selected-symbol (${activeSym}) candles failed the current date or freshness check; candle panel was cleared.`);
          return;
        }

        const peSeriesFresh =
          rawPeCandles.length > 0 &&
          rawPeCandles.every(candle => candleDate(candle.time) === expectedMarketDate) &&
          isFreshMStockCandleSeries(rawPeCandles, candleNowMs);
        const fetchedPeCandles = peSeriesFresh ? rawPeCandles : [];
        const fetchedPe = peSeriesFresh ? rawPeContract : (rawPeContract ? { ...rawPeContract, ltp: null } : null);

        setSpotCandles(fetchedSpotCandles);
        setPeCandles(fetchedPeCandles);
        setPeContract(fetchedPe);

        // Evaluate the minimum opening-price drop using verified 09:15 spot candle (or cached 09:15 bar).
        const openingCandle: LiveCandleBar | null =
          cJson.openingCandle && String(cJson.openingCandle.time || '').slice(11, 16) === '09:15'
            ? cJson.openingCandle
            : firstReturnedCandle.time.slice(11, 16) === '09:15'
            ? firstReturnedCandle
            : null;
        setSelectedOpeningCandle(openingCandle);
        setSelectedOpeningCandleSource(openingCandle
          ? cJson.openingCandleSource === 'CACHED_09:15_CANDLE'
            ? 'CACHED_09:15_CANDLE'
            : 'INTRADAY_09:15_CANDLE'
          : null);
        const firstCandle = openingCandle || firstReturnedCandle;
        const livePePrice = fetchedPeCandles.length > 0
          ? fetchedPeCandles[fetchedPeCandles.length - 1].close
          : null;
        const istDateStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
        const istHHMM = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false
        }).format(new Date());
        const todayStr = istDateStr;
        const isEntryWindowOpen = isLiveEntryWindowValid && isWithinEntryTimeWindow(istHHMM, liveEntryStartTime, liveEntryEndTime);
        const hardExitAtMs = getIstWindowEndMs(todayStr, liveEntryEndTime);
        const entryWindowStatus = !isLiveEntryWindowValid
          ? 'entry window invalid; entries are blocked'
          : isEntryWindowOpen
          ? 'entry window is open'
          : istHHMM < liveEntryStartTime
          ? `entry window opens at ${liveEntryStartTime} IST`
          : `entry window ended at ${liveEntryEndTime} IST`;

        if (!firstCandle) {
          setBreakdownStatus('No 1-minute candles returned yet for today (market may be pre-open or closed).');
        } else {
          const openingDropPct = openingCandle
            ? getOpeningDropPct(openingCandle.open, openingCandle.low)
            : 0;
          const isBreakdown = openingCandle
            ? isQualifyingOpeningDrop(openingCandle.open, openingCandle.low, openingDropThresholdPct)
            : false;
          setBreakdownStatus(
            !openingCandle
              ? `Live feed active on ${activeSym} (${firstReturnedCandle.time.slice(11, 16)}–${latestSpotCandle.time.slice(11, 16)} IST, Session Open ₹${(stockObj?.open ?? firstReturnedCandle.open).toFixed(2)}); MStock's rolling ~22-bar /intraday window no longer contains the 09:15 bar, so new opening-drop entries are paused (${entryWindowStatus}).`
              : isBreakdown
              ? `PE signal on ${activeSym}: first-candle drop ${openingDropPct.toFixed(2)}% meets the ${openingDropThresholdPct.toFixed(2)}% rule; ${entryWindowStatus}.`
              : `No PE Entry on ${activeSym}: 1st candle drop is ${openingDropPct.toFixed(2)}% (minimum ${openingDropThresholdPct.toFixed(2)}%; Low ₹${openingCandle.low.toFixed(2)}, Open ₹${openingCandle.open.toFixed(2)})`
          );
          logAppAction('LIVE_MONITOR', 'SNAPSHOT_EVALUATED', {
            symbol: activeSym,
            rank: stockObj?.rank,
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

          // Update paper marks and enforce the entry-relative hold plus the session hard exit.
          setPaperTrades(prev => {
            let updated = prev.map(pt => {
              if (pt.status !== 'OPEN_PAPER') return pt;
              const isCurrentSymbol = pt.underlyingSymbol === activeSym && pt.peSymbol === fetchedPe?.symbol && livePePrice !== null;
              const currentPrice = isCurrentSymbol ? livePePrice! : pt.currentPrice;
              const priceAsOfMs = isCurrentSymbol ? fetchedPeCandles[fetchedPeCandles.length - 1]?.timestamp : pt.priceAsOfMs;
              const newPnl = Math.round(((currentPrice - pt.entryPrice) * pt.lotSize - 40) * 100) / 100;
              const legacyManualEntryAt = pt.id.startsWith('PAPER_MAN_') ? Number(pt.id.replace('PAPER_MAN_', '')) : 0;
              const entryAtMs = pt.entryAtMs || legacyManualEntryAt || getIstWindowEndMs(pt.date, DEFAULT_ENTRY_START);
              const positionHardExitAtMs = Number.isFinite(pt.hardExitAtMs)
                ? pt.hardExitAtMs!
                : getIstWindowEndMs(pt.date, isLiveEntryWindowValid ? liveEntryEndTime : DEFAULT_ENTRY_END);
              const exitDeadlineMs = Math.min(entryAtMs + pt.waitMinutes * 60 * 1000, positionHardExitAtMs);
              const targetProfitPct = pt.targetProfitPct ?? LIVE_PE_PROFIT_TARGET_PCT;
              const targetReached = isCurrentSymbol && currentPrice >= pt.entryPrice * (1 + targetProfitPct / 100);
              const hardExitReached = Date.now() >= positionHardExitAtMs;
              const waitLimitReached = Date.now() >= exitDeadlineMs;
              if ((hardExitReached || waitLimitReached || targetReached) && isCurrentSymbol) {
                const exitReason = hardExitReached
                  ? `Entry window hard exit reached (${liveEntryEndTime} IST)`
                  : waitLimitReached
                  ? `Maximum ${pt.waitMinutes}-minute hold after entry reached`
                  : `PE premium reached +${targetProfitPct}% profit target`;
                logAppAction('PAPER_TRADE', 'AUTO_PAPER_EXIT', {
                  tradeId: pt.id,
                  symbol: pt.underlyingSymbol,
                  peSymbol: pt.peSymbol,
                  entryPrice: pt.entryPrice,
                  exitPrice: currentPrice,
                  waitMinutes: pt.waitMinutes,
                  hardExitAtMs: positionHardExitAtMs,
                  exitReason,
                  netPnl: newPnl
                });
                return {
                  ...pt,
                  currentPrice,
                  priceAsOfMs,
                  exitPrice: currentPrice,
                  exitTime: new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }),
                  status: 'CLOSED_PAPER' as const,
                  pnl: newPnl,
                  reason: `${exitReason}. Paper exit @ ₹${currentPrice.toFixed(2)}.`
                };
              }
              return isCurrentSymbol ? { ...pt, currentPrice, priceAsOfMs, pnl: newPnl } : pt;
            });

            // Auto-open paper trade on live breakdown if enabled and not already taken today for this symbol
            if (
              autoPaperTrade &&
              isBreakdown &&
              isEntryWindowOpen &&
              fetchedPe &&
              Number.isInteger(fetchedPe.lotSize) &&
              fetchedPe.lotSize > 0 &&
              livePePrice !== null &&
              stockObj &&
              selectedRanks.includes(stockObj.rank)
            ) {
              const alreadyExists = updated.some(
                pt => pt.date === todayStr && pt.underlyingSymbol === activeSym
              );
              if (!alreadyExists) {
                const lotSize = fetchedPe.lotSize;
                logAppAction('PAPER_TRADE', 'AUTO_PAPER_ENTRY', {
                  symbol: activeSym,
                  rank: stockObj.rank,
                  peSymbol: fetchedPe.symbol,
                  lotSize,
                  entryPrice: livePePrice,
                  waitMinutes,
                  entryStartTime: liveEntryStartTime,
                  entryEndTime: liveEntryEndTime
                });
                updated = [
                  {
                    id: `PAPER_${todayStr}_${activeSym}`,
                    date: todayStr,
                    rank: stockObj.rank,
                    underlyingSymbol: activeSym,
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
                    reason: `Auto Paper Entry: ${activeSym} (Rank #${stockObj.rank}, +${stockObj.gapPct}% gap) dropped ${openingDropPct.toFixed(2)}% from Open ₹${firstCandle.open.toFixed(2)} (minimum ${openingDropThresholdPct.toFixed(2)}%).`,
                    pnl: -40
                  },
                  ...updated
                ];
              }
            }
            return updated;
          });

          if (
            isPolling &&
            autoLiveTrade &&
            isLiveEntryWindowValid &&
            isEntryWindowOpen &&
            isBreakdown &&
            fetchedPe &&
            livePePrice !== null &&
            stockObj &&
            selectedRanks.includes(stockObj.rank) &&
            envStatus?.liveTradingEnabled &&
            envStatus.liveOrderSupported
          ) {
            const entryAttemptKey = `${todayStr}:${activeSym}`;
            if (!liveEntryAttemptsRef.current.has(entryAttemptKey)) {
              liveEntryAttemptsRef.current.add(entryAttemptKey);
              try {
                const entryResp = await fetch('/api/mstock/live-pe-trades/entry', {
                  method: 'POST',
                  headers: {
                    Authorization: `Bearer ${sessionToken}`,
                    'Content-Type': 'application/json'
                  },
                  body: JSON.stringify({
                    symbol: activeSym,
                    rank: stockObj.rank,
                    selectedRanks,
                    peToken: fetchedPe.token,
                    peSymbol: fetchedPe.symbol,
                    waitMinutes,
                    openingDropThresholdPct,
                    entryStartTime: liveEntryStartTime,
                    entryEndTime: liveEntryEndTime
                  })
                });
                const entryJson = await entryResp.json();
                if (!entryResp.ok || !entryJson?.ok) {
                  setLiveTradeError(entryJson?.error || 'Live PE order submission was rejected.');
                } else {
                  if (entryJson.retryable) liveEntryAttemptsRef.current.delete(entryAttemptKey);
                  setLiveTradeError(entryJson.warning || null);
                  if (entryJson.trade) {
                    setLivePeTrades(prev => [
                      entryJson.trade,
                      ...prev.filter(trade => trade.id !== entryJson.trade.id)
                    ]);
                  }
                  logAppAction('LIVE_MONITOR', 'PE_ENTRY_REQUESTED', {
                    symbol: activeSym,
                    rank: stockObj.rank,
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
              } catch (err: any) {
                setLiveTradeError(err?.message || 'Live PE order request failed. Check the broker order book before retrying.');
              }
            }
          }
          await fetchLivePeTrades();
        }
      }
    } catch (err: any) {
      setFeedError(err?.message || 'Live feed request failed.');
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
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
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
    const stockObj = rankedStocks.find(s => s.symbol === inspectedSymbol);
    if (!stockObj) {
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
      rank: stockObj.rank,
      peSymbol: peContract.symbol,
      lotSize,
      entryPrice: livePrice,
      waitMinutes
    });
    setPaperTrades(prev => [
      {
        id: `PAPER_MAN_${Date.now()}`,
        date: todayStr,
        rank: stockObj.rank,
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
      },
      ...prev
    ]);
  };

  const handleClosePaperTrade = (id: string) => {
    const target = paperTrades.find(pt => pt.id === id && pt.status === 'OPEN_PAPER');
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
    setPaperTrades(prev =>
      prev.map(pt =>
        pt.id === id && pt.status === 'OPEN_PAPER'
          ? {
              ...pt,
              status: 'CLOSED_PAPER',
              exitTime: new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }),
              exitPrice: pt.currentPrice,
              reason: `Manual Paper Exit @ verified PE candle ₹${pt.currentPrice.toFixed(2)}`
            }
          : pt
      )
    );
  };

  const exportPaperTradesCsv = () => {
    const headers = [
      'Paper_Trade_ID',
      'Date',
      'Gainer_Rank',
      'Underlying_Stock',
      'Traded_PE_Contract',
      'Lot_Size',
      'Entry_Time',
      'PE_Entry_Price',
      'Current_Or_Exit_Price',
      'Price_Source',
      'Price_As_Of_IST',
      'Current_Mark_Is_Fresh',
      'Wait_Minutes',
      'Status',
      'Paper_Net_PnL',
      'Notes'
    ].join(',');
    const rows = paperTrades.map(pt => {
      const hasRecordedExit = pt.status === 'CLOSED_PAPER' && Number.isFinite(pt.exitPrice) && Number(pt.exitPrice) > 0;
      const hasFreshOpenMark = pt.status === 'OPEN_PAPER' && isFreshPaperPrice(pt);
      return [
        pt.id,
        pt.date,
        `#${pt.rank}`,
        pt.underlyingSymbol,
        pt.peSymbol,
        pt.lotSize,
        pt.entryTime,
        pt.entryPrice.toFixed(2),
        hasRecordedExit
          ? Number(pt.exitPrice).toFixed(2)
          : hasFreshOpenMark
            ? pt.currentPrice.toFixed(2)
            : '',
        hasRecordedExit ? 'PAPER_SIMULATED_EXIT' : hasFreshOpenMark ? 'MStock_Type_B_intraday_candle' : 'Unavailable',
        pt.priceAsOfMs ? new Date(pt.priceAsOfMs).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }) : '',
        pt.status === 'CLOSED_PAPER' ? 'NOT_APPLICABLE_CLOSED' : hasFreshOpenMark ? 'YES' : 'NO',
        pt.waitMinutes,
        pt.status,
        hasRecordedExit || hasFreshOpenMark ? pt.pnl.toFixed(2) : '',
        `"${pt.reason.replace(/"/g, '""')}"`
      ].join(',');
    });
    const csvContent = 'data:text/csv;charset=utf-8,' + encodeURIComponent(headers + '\n' + rows.join('\n'));
    const link = document.createElement('a');
    link.setAttribute('href', csvContent);
    link.setAttribute('download', `mstock_live_paper_trades.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    logAppAction('EXPORT', 'PAPER_TRADES_CSV_DOWNLOADED', { rowCount: paperTrades.length });
  };

  const explainerMarketDate = scanMarketDate || getIstDateString();
  const explainerRows = scanDiagnostics.map(scanDiagnostic => {
    const diagnostic = scanDiagnostic.symbol === inspectedSymbol && selectedOpeningCandle
      ? {
          ...scanDiagnostic,
          openingCandleSource: selectedOpeningCandleSource,
          openingCandle: {
            time: selectedOpeningCandle.time,
            timestamp: selectedOpeningCandle.timestamp ?? null,
            open: selectedOpeningCandle.open,
            high: selectedOpeningCandle.high,
            low: selectedOpeningCandle.low,
            close: selectedOpeningCandle.close,
            volume: selectedOpeningCandle.volume
          },
          candles: spotCandles.length > 0
            ? spotCandles.map(candle => ({
                time: candle.time,
                timestamp: candle.timestamp ?? null,
                open: candle.open,
                high: candle.high,
                low: candle.low,
                close: candle.close,
                volume: candle.volume
              }))
            : scanDiagnostic.candles
        }
      : scanDiagnostic;
    return {
      diagnostic,
      evaluation: evaluateLiveTradeDiagnostic(
        diagnostic,
        selectedRanks,
        openingDropThresholdPct,
        explainerMarketDate,
        freshnessNow
      )
    };
  }).sort((a, b) => (a.diagnostic.rank ?? Number.MAX_SAFE_INTEGER) - (b.diagnostic.rank ?? Number.MAX_SAFE_INTEGER)
    || a.diagnostic.symbol.localeCompare(b.diagnostic.symbol));
  const fallbackExplainerSelection = rankedStocks.find(stock => selectedRanks.includes(stock.rank)) || rankedStocks[0];
  const explainerSelectedSymbol = inspectedSymbol || fallbackExplainerSelection?.symbol || '';
  const selectedExplainerRow = explainerRows.find(row => row.diagnostic.symbol === explainerSelectedSymbol);
  const selectedExplainerEvaluation = selectedExplainerRow?.evaluation;
  const explainerIstTime = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).format(new Date(freshnessNow));
  const explainerEntryWindowOpen = isLiveEntryWindowValid && isWithinEntryTimeWindow(
    explainerIstTime,
    liveEntryStartTime,
    liveEntryEndTime
  );
  const alreadyPaperEnteredToday = paperTrades.some(trade =>
    trade.date === explainerMarketDate && trade.underlyingSymbol === explainerSelectedSymbol
  );
  const livePaperGateChecks = selectedExplainerEvaluation ? [
    { label: 'Fresh current-session MStock candle', passed: selectedExplainerEvaluation.isFresh },
    { label: `Configured target rank (${selectedRanks.map(rank => `#${rank}`).join(', ') || 'none'})`, passed: selectedExplainerEvaluation.rankSelected },
    { label: `09:15 open-to-low drop ≥ ${openingDropThresholdPct.toFixed(2)}%`, passed: selectedExplainerEvaluation.openingDropPassed },
    { label: 'Entry window is open', passed: explainerEntryWindowOpen },
    { label: 'Live polling is active', passed: isPolling },
    { label: 'Auto Paper Trade is enabled', passed: autoPaperTrade },
    { label: 'A paper entry has not already been recorded today', passed: !alreadyPaperEnteredToday },
    { label: 'Selected PE contract has a verified lot size', passed: Boolean(peContract && Number.isInteger(peContract.lotSize) && peContract.lotSize > 0) },
    { label: 'Selected PE candle is fresh for today', passed: isFreshSelectedPeCandle }
  ] : [];
  const liveOrderGateChecks = selectedExplainerEvaluation ? [
    { label: 'Live polling is active', passed: isPolling },
    { label: 'Auto LIVE MStock Orders is enabled', passed: autoLiveTrade },
    { label: 'Server live-trading environment gate is enabled', passed: Boolean(envStatus?.liveTradingEnabled) },
    { label: 'Authenticated Type B order support is available', passed: Boolean(envStatus?.liveOrderSupported) },
    { label: 'Equity rank and opening-drop gates pass', passed: selectedExplainerEvaluation.equitySignalPassed },
    { label: 'Entry window is open', passed: explainerEntryWindowOpen },
    { label: 'Selected PE contract has a verified lot size', passed: Boolean(peContract && Number.isInteger(peContract.lotSize) && peContract.lotSize > 0) },
    { label: 'Selected PE candle is fresh for today', passed: isFreshSelectedPeCandle }
  ] : [];
  const unavailableNiftyCount = scanDiagnostics.filter(item => item.status === 'unavailable').length;
  const scanHasNiftyResults = Boolean(scanMarketDate && scanDiagnostics.length > 0);
  const niftyScanStatus = getNiftyScanProgressStatus({
    connected: Boolean(sessionToken),
    loading: pollLoading,
    polling: isPolling,
    hasResults: scanHasNiftyResults,
    comparedCount: scanDiagnostics.length,
    expectedCount: 50,
    unavailableCount: unavailableNiftyCount
  });
  const niftyScanProgress = niftyScanStatus === 'DISCONNECTED'
    ? 'Connect MStock to compare the 50 NIFTY stocks against their previous closes.'
    : niftyScanStatus === 'LOADING'
    ? `MStock scan request is running. It returns the comparison together when complete; per-stock outcomes will appear below (${scanDiagnostics.length || 0}/50 results currently available).`
    : niftyScanStatus === 'COMPLETE' || niftyScanStatus === 'INCOMPLETE'
    ? `Compared ${scanDiagnostics.length} of 50 NIFTY symbols: ${rankedStocks.length} have fresh rankable data and ${unavailableNiftyCount} are unavailable. Last response ${lastUpdated || 'time unavailable'} IST.`
    : niftyScanStatus === 'MONITORING'
    ? 'Live polling is on; waiting for the first complete MStock scan response.'
    : 'No current-session comparison is loaded. Start live polling or fetch a snapshot to compare the 50 stocks.';
  const niftySelectionProgress = selectedExplainerRow
    ? `Currently inspecting ${selectedExplainerRow.diagnostic.symbol}${selectedExplainerRow.diagnostic.rank ? ` · rank #${selectedExplainerRow.diagnostic.rank}` : ''}; ${selectedExplainerEvaluation?.rankSelected ? 'this matches a configured target rank' : `configured target ranks are ${selectedRanks.map(rank => `#${rank}`).join(', ') || 'none'}`}. Opening gap ${selectedExplainerRow.diagnostic.gapPct === null ? 'unavailable' : `${selectedExplainerRow.diagnostic.gapPct >= 0 ? '+' : ''}${selectedExplainerRow.diagnostic.gapPct.toFixed(2)}%`}.`
    : `No inspected stock is available for target ranks ${selectedRanks.map(rank => `#${rank}`).join(', ') || 'none'} yet.`;
  const niftyTriggerProgress = !selectedExplainerEvaluation
    ? 'Waiting for a fresh ranked stock and its date-matched 09:15 candle.'
    : selectedExplainerEvaluation.openingDropPct === null
    ? 'The 09:15 opening-drop rule cannot be verified yet; the exact date-matched candle is missing or stale.'
    : selectedExplainerEvaluation.openingDropPassed
    ? `09:15 open-to-low drop passed: ${selectedExplainerEvaluation.openingDropPct.toFixed(2)}% (minimum ${openingDropThresholdPct.toFixed(2)}%).`
    : `09:15 candle checked: drop ${selectedExplainerEvaluation.openingDropPct.toFixed(2)}% is below the ${openingDropThresholdPct.toFixed(2)}% threshold; this stock has no opening-drop signal.`;
  const passedPaperGateCount = livePaperGateChecks.filter(check => check.passed).length;
  const firstBlockedPaperGate = livePaperGateChecks.find(check => !check.passed);
  const niftyPeProgress = !peContract
    ? 'ATM PE contract not yet verified for the currently inspected stock.'
    : `${peContract.symbol} selected${isFreshSelectedPeCandle ? ' with a fresh current-session candle' : ', but its current-session candle is missing or stale'}${peContract.ltp !== null ? ` · latest premium ₹${peContract.ltp.toFixed(2)}` : ''}.`;
  const niftyEntryProgress = livePaperGateChecks.length === 0
    ? 'Entry gates are waiting for a verifiable selected-stock result.'
    : `${passedPaperGateCount}/${livePaperGateChecks.length} paper-entry gates pass${firstBlockedPaperGate ? `; waiting/blocked: ${firstBlockedPaperGate.label}` : '; all displayed paper gates pass'}.`;
  const niftyWorkflowSteps = [
    { title: '1 · Compare NIFTY 50', detail: niftyScanProgress, state: scanHasNiftyResults ? (unavailableNiftyCount ? 'BLOCKED' : 'DONE') : pollLoading ? 'ACTIVE' : 'WAITING' },
    { title: '2 · Select configured rank', detail: niftySelectionProgress, state: selectedExplainerEvaluation?.rankSelected ? 'DONE' : selectedExplainerRow ? 'BLOCKED' : 'WAITING' },
    { title: '3 · Check 09:15 drop', detail: niftyTriggerProgress, state: selectedExplainerEvaluation?.openingDropPassed ? 'DONE' : selectedExplainerEvaluation?.openingDropPct !== null && selectedExplainerEvaluation?.openingDropPct !== undefined ? 'BLOCKED' : 'WAITING' },
    { title: '4 · Verify PE and entry gates', detail: `${niftyPeProgress} ${niftyEntryProgress}`, state: isFreshSelectedPeCandle && passedPaperGateCount === livePaperGateChecks.length && livePaperGateChecks.length > 0 ? 'DONE' : peContract || livePaperGateChecks.length > 0 ? 'ACTIVE' : 'WAITING' }
  ];

  if (presentation === 'fno-scanner') {
    return (
      <FnoScannerTab
        sessionToken={sessionToken}
        hasUnresolvedPositions={hasUnresolvedPositions}
        monitor={fnoMonitor}
      />
    );
  }

  return (
    <div className="space-y-3">
      {/* Header & Live Trading Status Banner */}
      <div className="bg-slate-900/80 p-3 rounded-2xl border border-slate-800 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Activity className="w-5 h-5 text-emerald-400" />
            Live Monitor
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Two independent PE strategies with separate rankings, triggers, monitoring controls, and trade logs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className={`font-mono flex items-center gap-1.5 ${envStatus?.liveTradingEnabled && envStatus.liveOrderSupported ? 'text-amber-300' : 'text-emerald-300'}`}>
            <Lock className="w-3.5 h-3.5" />
            {envStatus?.liveTradingEnabled && envStatus.liveOrderSupported
              ? 'Strategy Orders Enabled on Server · Auto Toggle Required'
              : 'Live Strategy Orders Disabled · Paper Mode'}
          </span>
          {sessionToken && (
            <button
              onClick={handleDisconnect}
              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-rose-500/20 hover:text-rose-300 text-slate-300 font-medium transition"
            >
              Disconnect ({maskedClient || 'Active'})
            </button>
          )}
        </div>
      </div>

      <div role="note" className="rounded-xl border border-slate-700 bg-slate-900/60 px-3 py-2 text-[11px] text-slate-300">
        <strong className="text-cyan-300">Data:</strong> MStock Type B current-session 1-minute candles; previous close from dated daily history. Require today’s IST candle ≤120 seconds old. Provider timestamps are not exchange-certified; expired values are cleared.
      </div>

      <section aria-label="Shared Live Monitor status" className="grid gap-1 rounded-xl border border-slate-700 bg-slate-900/70 p-2 text-[11px] sm:grid-cols-3">
        <div><span className="text-slate-500">MStock session</span><strong className={`ml-2 ${sessionToken ? 'text-emerald-300' : 'text-amber-300'}`}>{sessionToken ? `Connected${maskedClient ? ` · ${maskedClient}` : ''}` : 'Not connected'}</strong></div>
        <div><span className="text-slate-500">NIFTY data</span><strong className={`ml-2 ${scanMarketDate === getIstDateString() && rankedStocks.length ? 'text-emerald-300' : pollLoading ? 'text-amber-300' : 'text-slate-300'}`}>{pollLoading ? 'Refreshing' : scanMarketDate === getIstDateString() && rankedStocks.length ? `Current · ${lastUpdated || 'verified'}` : 'No fresh scan loaded'}</strong></div>
        <div role={hasUnresolvedPositions ? 'alert' : undefined}><span className="text-slate-500">Position coordination</span><strong className={`ml-2 ${hasUnresolvedPositions ? 'text-amber-200' : 'text-slate-300'}`}>{hasUnresolvedPositions ? 'Unresolved position — monitor / handoff required' : 'No unresolved positions'}</strong></div>
      </section>

      {sessionToken && (
        <FnoOpeningBreakStrategy
          sessionToken={sessionToken}
          liveTradingEnabled={Boolean(envStatus?.liveTradingEnabled)}
          liveOrderSupported={Boolean(envStatus?.liveOrderSupported)}
          monitor={fnoMonitor}
        />
      )}

      <section aria-labelledby="nifty50-live-strategy-title" className="space-y-3 rounded-2xl border border-emerald-500/25 bg-emerald-950/10 p-3">
        <header className="flex flex-col gap-2 border-b border-emerald-500/15 pb-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-emerald-300">Strategy 1 · NIFTY universe</p>
            <h3 id="nifty50-live-strategy-title" className="mt-1 text-base font-bold text-white">NIFTY 50 Opening-Gap Gainer → PE</h3>
            <p className="mt-1 max-w-3xl text-[11px] leading-snug text-slate-400">
              Separate from F&amp;O: rank NIFTY by opening gap, check the selected rank’s 09:15 drop, then verify its ATM PE and entry gates.
            </p>
          </div>
          <span className="w-fit rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[10px] font-semibold text-emerald-200">NIFTY 50 · own monitor and trade log</span>
        </header>

      {/* Single-Place Auth Redirect Banner (when not yet authenticated) */}
      {!sessionToken && (
        <div className="bg-slate-900/80 p-3 rounded-2xl border border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Key className="w-4 h-4 text-cyan-400" />
              MStock Session Required
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              Use the MStock button in the header to sign in with server <code className="text-cyan-300">.env</code> values. Automatic Type B login requires <code className="text-cyan-300">MSTOCK_TOTP_SECRET</code>.
            </p>
          </div>
        </div>
      )}

      <EntryTimeWindowFields
        idPrefix="live-monitor-window"
        startTime={liveEntryStartTime}
        endTime={liveEntryEndTime}
        disabled={isPolling || hasUnresolvedPositions}
        onStartTimeChange={value => {
          setAutoLiveTrade(false);
          setLiveEntryStartTime(value);
          localStorage.setItem('mstock_live_entry_start', value);
        }}
        onEndTimeChange={value => {
          setAutoLiveTrade(false);
          setLiveEntryEndTime(value);
          localStorage.setItem('mstock_live_entry_end', value);
        }}
      />
      {!isOpeningDropThresholdValid && (
        <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          The PE opening-drop threshold is invalid. Automatic paper and live entries are blocked; correct it in Configuration.
        </div>
      )}

      {hasUnresolvedPositions && (
        <div role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
          An open paper/live position or unresolved broker order exists. Closing the browser pauses paper monitoring; live exits continue only while the server stays running and the MStock session remains authenticated. Disconnecting may interrupt automatic exits. A browser-close warning is enabled.
        </div>
      )}

      {/* Active Live Session Dashboard */}
      {sessionToken && (
        <div className="space-y-3">
          {/* Live Control Bar */}
          <div className="bg-slate-900/80 p-3 rounded-2xl border border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={() => setIsPolling(!isPolling)}
                aria-pressed={isPolling}
                className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition ${
                  isPolling
                    ? 'bg-rose-500 hover:bg-rose-400 text-white'
                    : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                }`}
              >
                {pollLoading ? <RefreshCw className="w-4 h-4 animate-spin" /> : isPolling ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
                {isPolling ? (pollLoading ? 'Scanning Nifty 50… (Pause)' : 'Pause polling') : 'Start live polling (30s)'}
              </button>

              <button
                onClick={() => runNiftySnapshot(inspectedSymbol || undefined)}
                disabled={pollLoading}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${pollLoading ? 'animate-spin' : ''}`} />
                {pollLoading ? 'Fetching…' : 'Fetch snapshot now'}
              </button>

              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer ml-1">
                <input
                  type="checkbox"
                  checked={autoPaperTrade}
                  onChange={e => setAutoPaperTrade(e.target.checked)}
                  disabled={!isLiveEntryWindowValid || !isOpeningDropThresholdValid}
                  className="accent-emerald-500 rounded"
                />
                Auto paper entries (≥{openingDropThresholdPct.toFixed(2)}% opening drop)
              </label>

            </div>

            <div className="text-xs font-mono text-slate-400 flex flex-wrap items-center gap-3">
              {pollLoading ? (
                <span className="text-cyan-300 font-semibold">Scanning 50 stocks &amp; candles…</span>
              ) : isPolling ? (
                <span className="text-emerald-300 font-semibold">Polling every 30s</span>
              ) : null}
              <span>
                API: <strong className="text-cyan-300">Type B</strong>
              </span>
              <span>·</span>
              <span>
                Target Ranks: <strong className="text-cyan-300">{selectedRanks.map(r => `#${r}`).join(', ')}</strong>
              </span>
              <span>·</span>
              <span>
                Hold: <strong className="text-emerald-400">{waitMinutes}m from entry · hard exit {liveEntryEndTime}</strong>
              </span>
              {lastUpdated && (
                <>
                  <span>·</span>
                  <span>Response received: <strong className="text-white">{lastUpdated}</strong></span>
                </>
              )}
              {scanMarketDate && (
                <span>· Candle date: <strong className="text-white">{scanMarketDate}</strong> · latest: <strong className="text-white">{rankedStocks.find(stock => stock.symbol === inspectedSymbol)?.lastCandleTime || '—'} IST</strong></span>
              )}
            </div>
          </div>

          <section aria-label="NIFTY 50 strategy progress" className="rounded-2xl border border-emerald-500/25 bg-emerald-950/10 p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-white">NIFTY 50 strategy progress</h4>
                <p className="mt-1 text-[10px] text-slate-400">PE checks apply to the currently inspected stock only.</p>
              </div>
              <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${isPolling ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-800 text-slate-300'}`}>
                {isPolling ? 'POLLING ACTIVE' : 'POLLING PAUSED'}
              </span>
            </div>
            <ol className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
              {niftyWorkflowSteps.map(step => (
                <li key={step.title} className={`rounded-lg border p-2 ${step.state === 'BLOCKED' ? 'border-rose-500/30 bg-rose-500/5' : step.state === 'DONE' ? 'border-emerald-500/30 bg-emerald-500/5' : step.state === 'ACTIVE' ? 'border-amber-500/30 bg-amber-500/5' : 'border-slate-800 bg-slate-950/70'}`}>
                  <strong className={`block text-[11px] ${step.state === 'BLOCKED' ? 'text-rose-200' : step.state === 'DONE' ? 'text-emerald-200' : step.state === 'ACTIVE' ? 'text-amber-200' : 'text-slate-300'}`}>
                    {step.state} · {step.title}
                  </strong>
                  <p className="mt-1 text-[10px] leading-snug text-slate-300">{step.detail}</p>
                </li>
              ))}
            </ol>
            <p className="mt-2 rounded-lg border border-slate-800 bg-slate-950/60 p-2 text-[10px] leading-snug text-slate-300">
              <strong className="text-emerald-200">Current signal check:</strong> {breakdownStatus}
            </p>
          </section>

          {feedError && (
            <div role="alert" className="bg-amber-500/10 border border-amber-500/30 p-4 rounded-xl text-xs text-amber-200 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-400 mt-0.5 flex-shrink-0" />
              <div>
                <strong>MStock Live Feed Status:</strong> {feedError}
              </div>
            </div>
          )}

          {scanDataNotice && (
            <div role="status" className="rounded-xl border border-slate-700 bg-slate-900/80 px-4 py-3 text-xs text-slate-300">
              <strong>Market-data provenance:</strong> {scanDataNotice}
            </div>
          )}

          <div className="bg-amber-500/10 border border-amber-500/30 p-3 rounded-xl text-[11px] text-amber-100">
            <strong>Live-order status:</strong> Live entries use MStock Type B WebSocket Snap Quote depth for the selected PE contract. The matching NFO quote must have a current-IST-date exchange timestamp no more than 5 seconds old, valid two-sided depth, and a midpoint spread ≤0.50%. MStock supplies the timestamp; the app cannot independently certify it against the exchange, and a market order may still slip after the snapshot. Existing positions continue to be reconciled; target exits use fresh current-date PE candles and time/window exits remain active. There is no stop-loss; keep the server running and verify fills and positions in MStock.
            {envStatus?.liveTradingEnabled === false && <span className="block mt-1">The server environment gate is off (the default), so no new real entries can be submitted. Enabling it does not bypass the Type B session, explicit Live Monitor opt-in, signal, depth, or spread checks.</span>}
            {envStatus?.liveTradingEnabled && !envStatus.liveOrderSupported && <span className="block mt-1">The environment gate is on, but a currently authenticated Type B session and server WebSocket support are required before the live-order control can be armed.</span>}
            <div className="mt-3 border-t border-amber-500/20 pt-3">
              <label className={`flex items-center gap-2 text-xs font-semibold cursor-pointer ${envStatus?.liveTradingEnabled && envStatus.liveOrderSupported ? 'text-amber-100' : 'text-slate-400'}`}>
                <input
                  type="checkbox"
                  checked={autoLiveTrade}
                  onChange={e => setAutoLiveTrade(e.target.checked)}
                  disabled={!envStatus?.liveTradingEnabled || !envStatus.liveOrderSupported || !isLiveEntryWindowValid || !isOpeningDropThresholdValid}
                  className="accent-amber-500 rounded"
                />
                {!envStatus ? 'Checking LIVE order support…' : !envStatus.liveTradingEnabled ? 'Auto LIVE MStock Orders (one lot) — server gate off' : !envStatus.liveOrderSupported ? 'Auto LIVE MStock Orders unavailable (Type B session required)' : 'Auto LIVE MStock Orders (one lot)'}
              </label>
              <p className="ml-6 mt-1 text-[11px] text-amber-200/80">Paper monitoring remains available. If live orders are deliberately enabled, each buy still requires the live signal and a fresh matching option quote; the spread check cannot guarantee the eventual market fill price.</p>
            </div>
          </div>

          {liveTradeError && (
            <div className="bg-rose-500/10 border border-rose-500/30 p-4 rounded-xl text-xs text-rose-200 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-rose-400 mt-0.5 flex-shrink-0" />
              <div><strong>Live broker order status:</strong> {liveTradeError}</div>
            </div>
          )}

          {/* Real Broker Order Blotter */}
          <details open={hasUnresolvedNiftyLiveTrades} className="rounded-2xl border border-amber-500/20 bg-slate-900/80">
            <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-amber-100">
              <Shield className="mr-1.5 inline h-3.5 w-3.5 text-amber-400" />NIFTY live PE orders · {niftyLivePeTrades.length} total · {hasUnresolvedNiftyLiveTrades ? 'active' : 'no active orders'}
            </summary>
            <div className="overflow-hidden border-t border-slate-800">
            <div className="p-3 border-b border-slate-800">
              <p className="text-[11px] text-slate-400">Broker-reported status and fills. Check MStock’s order book and positions for rejected or uncertain exits.</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-950/70 text-slate-400 border-b border-slate-800">
                    <th className="p-3">Date / Underlying</th>
                    <th className="p-3">PE Contract</th>
                    <th className="p-3 text-right">Qty / Fill</th>
                    <th className="p-3 text-right">Entry Avg ₹</th>
                    <th className="p-3 text-right">Verified Mark / Exit Avg ₹</th>
                    <th className="p-3">Status / Exit Rule</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                  {niftyLivePeTrades.length === 0 ? (
                    <tr><td colSpan={6} className="p-6 text-center font-sans text-slate-500">No live broker orders for this session.</td></tr>
                  ) : niftyLivePeTrades.map(trade => {
                    const freshMark = isFreshLiveTradePrice(trade);
                    return (
                    <tr key={trade.id} className="hover:bg-slate-800/40">
                      <td className="p-3 text-slate-300">{trade.tradeDate}<div className="text-[11px] text-slate-500">#{trade.rank} {trade.underlyingSymbol}</div></td>
                      <td className="p-3 text-white">
                        {trade.peSymbol}
                        <div className="text-[10px] text-slate-500">Entry: {trade.entryOrderId || trade.entryOrderTag}</div>
                        {trade.exitOrderTag && <div className="text-[10px] text-slate-500">Exit: {trade.exitOrderId || trade.exitOrderTag}</div>}
                      </td>
                      <td className="p-3 text-right text-slate-200">{trade.quantity} / {trade.entryFilledQty}</td>
                      <td className="p-3 text-right text-slate-200">{trade.entryAveragePrice !== null ? `₹${trade.entryAveragePrice.toFixed(2)}` : '—'}</td>
                      <td className="p-3 text-right text-slate-200">
                        {trade.exitAveragePrice !== null ? `₹${trade.exitAveragePrice.toFixed(2)}` : freshMark && trade.currentPrice !== null ? `₹${trade.currentPrice.toFixed(2)}` : trade.currentPrice !== null ? 'Unavailable (stale)' : '—'}
                        {trade.currentPriceAsOfMs && <span className="block text-[9px] text-slate-500">As of {new Date(trade.currentPriceAsOfMs).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })} IST</span>}
                      </td>
                      <td className="p-3">
                        <div className={trade.status === 'CLOSED' ? 'text-emerald-300' : trade.status.includes('REJECTED') || trade.status.includes('UNCONFIRMED') ? 'text-rose-300' : 'text-amber-300'}>{trade.status}</div>
                        <div className="text-[10px] text-slate-500">{trade.exitReason || `Target +${trade.targetProfitPct}% · ${trade.waitMinutes}m from fill · hard exit ${trade.entryEndTime || liveEntryEndTime}`}</div>
                        {trade.error && <div className="max-w-xs whitespace-normal text-[10px] text-rose-300">{trade.error}</div>}
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </div>
          </details>

          {/* Real Broker Order Blotter ends */}

          <details className="rounded-2xl border border-slate-800 bg-slate-900/50 p-3">
            <summary className="cursor-pointer text-sm font-semibold text-slate-200">Historical NIFTY 50 verification · date-matched opening and full-day comparison</summary>
            <section aria-labelledby="nifty50-history-audit-title" className="mt-3 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/80">
            <div className="p-4 border-b border-slate-800 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div>
                <h3 id="nifty50-history-audit-title" className="text-sm font-bold text-white">Historical Nifty 50 Opening-Gain Verification</h3>
                <p className="text-xs text-slate-400 mt-1">
                  Compare each stock’s 09:15 opening gap with its full-day change, both measured from the previous trading close.
                </p>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <label htmlFor="nifty50-history-audit-date" className="grid gap-1 text-[11px] text-slate-400">
                  Market date
                  <input
                    id="nifty50-history-audit-date"
                    type="date"
                    value={historyAuditDate}
                    max={getIstDateString()}
                    disabled={historyAuditLoading}
                    onChange={event => {
                      setHistoryAuditDate(event.target.value);
                      setHistoryAudit(null);
                      setHistoryAuditError(null);
                    }}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  />
                </label>
                <button
                  type="button"
                  onClick={runNiftyHistoryAudit}
                  disabled={!sessionToken || !historyAuditDate || historyAuditLoading}
                  className="px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {historyAuditLoading ? 'Checking 50 stocks…' : 'Load date verification'}
                </button>
                {historyAudit && (
                  <button
                    type="button"
                    onClick={downloadNiftyAuditCsv}
                    className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" /> Download CSV
                  </button>
                )}
              </div>
            </div>

            <div role="note" className="px-4 py-3 border-b border-slate-800 text-[11px] text-slate-400">
              Uses MStock Type B historical candles. Opening gap = ((09:15 open − previous close) / previous close) × 100; full-day change = ((session close − previous close) / previous close) × 100. Provider timestamps are not independently exchange-certified, and the app’s configured Nifty 50 list is used rather than reconstructing historical index membership.
            </div>

            {historyAuditError && (
              <div role="alert" className="m-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {historyAuditError}
              </div>
            )}
            {historyAuditLoading && (
              <div role="status" className="m-4 rounded-lg border border-cyan-500/20 bg-cyan-500/5 px-3 py-2 text-xs text-cyan-200">
                Fetching date-matched daily and 09:15 candles from MStock in small batches. Missing symbols will be marked, not estimated.
              </div>
            )}

            {historyAudit && (
              <>
                <div role="status" className="px-4 py-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-300">
                  <span><strong className="text-white">{historyAudit.marketDate}</strong> · {historyAudit.dataSource.replaceAll('_', ' ')}</span>
                  <span><strong className="text-emerald-300">{historyAudit.verifiedCount}</strong> complete</span>
                  <span><strong className="text-amber-300">{historyAudit.partialCount}</strong> partial</span>
                  <span><strong className="text-rose-300">{historyAudit.unavailableCount}</strong> unavailable</span>
                  <span>Top 09:15 gap: <strong className="text-white">{historyAudit.rows.find(row => row.rankAtOpen === 1)?.symbol || 'not verified'}</strong></span>
                </div>
                <p className="px-4 pb-3 text-[11px] text-slate-500">{historyAudit.dataNotice}</p>
                <div className="overflow-x-auto max-h-[34rem]">
                  <table className="w-full text-left border-collapse text-xs min-w-[980px]">
                    <thead>
                      <tr className="bg-slate-950/70 text-slate-400 border-y border-slate-800 sticky top-0">
                        <th className="p-2.5">09:15 Rank</th>
                        <th className="p-2.5">Day Rank</th>
                        <th className="p-2.5">Symbol</th>
                        <th className="p-2.5 text-right">Prev Close</th>
                        <th className="p-2.5 text-right">09:15 Open</th>
                        <th className="p-2.5 text-right">Opening Gap %</th>
                        <th className="p-2.5 text-right">Session Close</th>
                        <th className="p-2.5 text-right">Full-Day %</th>
                        <th className="p-2.5">Data Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                      {historyAudit.rows.map(row => {
                        const rowError = [row.openingError, row.fullDayError].filter(Boolean).join(' | ');
                        const statusClass = row.status === 'VERIFIED'
                          ? 'text-emerald-300'
                          : row.status === 'PARTIAL' ? 'text-amber-300' : 'text-rose-300';
                        return (
                          <tr key={row.symbol} className="hover:bg-slate-800/40" title={rowError || 'Both calculations use date-matched MStock candles.'}>
                            <td className="p-2.5 text-cyan-300">{row.rankAtOpen ? `#${row.rankAtOpen}` : '—'}</td>
                            <td className="p-2.5 text-cyan-300">{row.rankByDay ? `#${row.rankByDay}` : '—'}</td>
                            <td className="p-2.5 font-sans font-semibold text-white">{row.symbol}</td>
                            <td className="p-2.5 text-right text-slate-300">
                              {row.previousClose !== null ? `₹${row.previousClose.toFixed(2)}` : '—'}
                              <span className="block text-[9px] text-slate-500">{row.previousCloseDate || 'no prior close'}</span>
                            </td>
                            <td className="p-2.5 text-right text-slate-200">
                              {row.openingPrice !== null ? `₹${row.openingPrice.toFixed(2)}` : '—'}
                              {row.openingTime && <span className="block text-[9px] text-slate-500">{row.openingTime} IST</span>}
                            </td>
                            <td className={`p-2.5 text-right font-bold ${row.openingGapPct === null ? 'text-slate-500' : row.openingGapPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {row.openingGapPct === null ? 'Not verified' : `${row.openingGapPct > 0 ? '+' : ''}${row.openingGapPct.toFixed(2)}%`}
                            </td>
                            <td className="p-2.5 text-right text-slate-200">
                              {row.sessionClose !== null ? `₹${row.sessionClose.toFixed(2)}` : '—'}
                              <span className="block text-[9px] text-slate-500">{row.sessionCloseDate || 'no daily close'}</span>
                            </td>
                            <td className={`p-2.5 text-right font-bold ${row.dailyChangePct === null ? 'text-slate-500' : row.dailyChangePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {row.dailyChangePct === null ? 'Not verified' : `${row.dailyChangePct > 0 ? '+' : ''}${row.dailyChangePct.toFixed(2)}%`}
                            </td>
                            <td className={`p-2.5 font-sans font-semibold ${statusClass}`}>{row.status}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            {!historyAudit && !historyAuditLoading && !historyAuditError && (
              <p className="p-5 text-center text-xs text-slate-500">Choose a market date and load the MStock candles to compare all 50 symbols. No historical values are shown until a fresh request completes.</p>
            )}
            </section>
          </details>

          {/* Breakdown Engine Signal Status */}
          <div className="bg-slate-900/80 p-4 rounded-xl border border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-slate-200">
              <TrendingDown className="w-4 h-4 text-cyan-400" />
              <span>{breakdownStatus}</span>
            </div>
            {peContract && (
              <div className="flex items-center gap-3 font-mono">
                <span className="text-cyan-300 font-bold">
                  ATM PE: {peContract.symbol} (last 1-min close: {isFreshSelectedPeCandle && peContract.ltp !== null ? `₹${peContract.ltp.toFixed(2)}` : 'Unavailable'}) · {peContract.marketDate} {peContract.lastCandleTime || 'no PE candle'} IST
                </span>
                <button
                  onClick={enterNiftyPaperTrade}
                  disabled={!isLiveEntryWindowValid || !isFreshSelectedPeCandle}
                  title={`Requires a fresh current-date PE candle and the ${liveEntryStartTime}–${liveEntryEndTime} IST window.`}
                  className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-sans font-semibold transition disabled:opacity-50"
                >
                  Create manual paper entry
                </button>
              </div>
            )}
          </div>

          {/* Grid: Nifty 50 Opening Gap Ranker + Live 1-Min Candle Tables */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Live Nifty 50 Top Gainers */}
            <div className="bg-slate-900/80 rounded-2xl border border-slate-800 overflow-hidden">
              <div className="p-4 border-b border-slate-800 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-white">NIFTY 50 ranked stock comparison</h3>
                  <p className="text-xs text-slate-400">All fresh, rankable symbols · ((Open − PrevClose) / PrevClose) × 100</p>
                </div>
                <span className="text-xs font-mono text-slate-400">{rankedStocks.length} ranked</span>
              </div>
              <div className="overflow-x-auto max-h-64">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-950/70 text-slate-400 border-b border-slate-800 sticky top-0">
                      <th className="p-2.5">Rank</th>
                      <th className="p-2.5">Symbol</th>
                      <th className="p-2.5 text-right">PrevClose</th>
                      <th className="p-2.5 text-right">Open</th>
                      <th className="p-2.5 text-right">LTP</th>
                      <th className="p-2.5 text-right">Gap %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                    {rankedStocks.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-6 text-center font-sans text-slate-400">
                          {pollLoading
                            ? 'Scanning Nifty 50 1-minute & daily candles from MStock…'
                            : feedError
                            ? feedError
                            : <>Click <strong>Start live polling (30s)</strong> or <strong>Fetch snapshot now</strong> to query MStock Nifty 50 quotes.</>}
                        </td>
                      </tr>
                    ) : (
                      rankedStocks.map(s => {
                        const isTargetRank = selectedRanks.includes(s.rank);
                        const isInspected = s.symbol === inspectedSymbol;
                        return (
                          <tr
                            key={s.symbol}
                            onClick={() => runNiftySnapshot(s.symbol)}
                            className={`cursor-pointer transition ${
                              isInspected
                                ? 'bg-cyan-500/15'
                                : isTargetRank
                                ? 'bg-emerald-500/5 hover:bg-slate-800/60'
                                : 'hover:bg-slate-800/40'
                            }`}
                          >
                            <td className="p-2.5 font-bold text-cyan-300">#{s.rank}</td>
                            <td className="p-2.5 font-sans font-semibold text-white">{s.symbol}</td>
                            <td className="p-2.5 text-right text-slate-400">₹{s.prevClose.toFixed(2)}<span className="block text-[9px] font-normal text-slate-500">{s.prevCloseDate}</span></td>
                            <td className="p-2.5 text-right text-slate-200">₹{s.open.toFixed(2)}</td>
                            <td className="p-2.5 text-right text-white font-bold">₹{s.ltp.toFixed(2)}<span className="block text-[9px] font-normal text-slate-500">{s.marketDate} {s.lastCandleTime} IST</span></td>
                            <td className={`p-2.5 text-right font-bold ${s.gapPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {s.gapPct >= 0 ? '+' : ''}{s.gapPct.toFixed(2)}%
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Live 1-Minute Candles (Spot + ATM PE) */}
            <div className="bg-slate-900/80 rounded-2xl border border-slate-800 overflow-hidden">
              <div className="p-4 border-b border-slate-800 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-white">
                    Live 1-Minute Candles {inspectedSymbol ? `(${inspectedSymbol})` : ''}
                  </h3>
                  <p className="text-xs text-slate-400">
                    {peContract ? `Paired with ${peContract.symbol} (Lot ${peContract.lotSize})` : 'Select a stock on the left to load live 1-min candles'}
                  </p>
                </div>
                <span className="text-xs font-mono text-slate-400">{spotCandles.length} bars</span>
              </div>
              <div className="overflow-x-auto max-h-64">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-950/70 text-slate-400 border-b border-slate-800 sticky top-0">
                      <th className="p-2.5">Candle Time</th>
                      <th className="p-2.5 text-right">Spot Open</th>
                      <th className="p-2.5 text-right">Spot Low</th>
                      <th className="p-2.5 text-right">Spot Close</th>
                      <th className="p-2.5 text-right">PE Close</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                    {spotCandles.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="p-6 text-center font-sans text-slate-500">
                          No live 1-minute bars received yet.
                        </td>
                      </tr>
                    ) : (
                      spotCandles.slice(-20).reverse().map((bar, idx) => {
                        const matchedPe = peCandles.find(p => p.time === bar.time);
                        return (
                          <tr key={idx} className="hover:bg-slate-800/40">
                            <td className="p-2.5 text-slate-300">{bar.time.replace('T', ' ').slice(0, 19)}</td>
                            <td className="p-2.5 text-right text-slate-200">₹{bar.open.toFixed(2)}</td>
                            <td className="p-2.5 text-right text-rose-300">₹{bar.low.toFixed(2)}</td>
                            <td className="p-2.5 text-right text-white font-bold">₹{bar.close.toFixed(2)}</td>
                            <td className="p-2.5 text-right text-cyan-300 font-bold">
                              {matchedPe ? `₹${matchedPe.close.toFixed(2)}` : '—'}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <details className="rounded-2xl border border-slate-800 bg-slate-900/50 p-3">
            <summary className="cursor-pointer text-sm font-semibold text-slate-200">Saved NIFTY scan history · {savedNiftyScans.length} archived snapshots</summary>
            <section aria-labelledby="saved-nifty-scans-title" className="mt-3 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/80">
            <div className="flex flex-col gap-3 border-b border-slate-800 p-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h3 id="saved-nifty-scans-title" className="text-sm font-bold text-white">Saved NIFTY 50 Live Scans</h3>
                <p className="mt-1 text-xs text-slate-400">
                  Scan ranks, per-stock diagnostics, and the candles fetched with that scan are saved on this server. Up to 30 days or 1,000 scans are retained.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Saved NIFTY 50 live scan"
                  value={selectedSavedNiftyScanId}
                  onChange={event => setSelectedSavedNiftyScanId(event.target.value)}
                  className="max-w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                >
                  <option value="">Choose a saved scan</option>
                  {savedNiftyScans.map(snapshot => (
                    <option key={snapshot.id} value={snapshot.id}>
                      {snapshot.marketDate} · {new Date(snapshot.dataReceivedAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })} IST · {snapshot.rankedCount} ranked
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void loadSavedNiftySnapshot(selectedSavedNiftyScanId)}
                  disabled={!selectedSavedNiftyScanId || savedNiftyLoading}
                  className="rounded-lg bg-cyan-700 px-3 py-2 text-xs font-semibold text-white hover:bg-cyan-600 disabled:opacity-50"
                >
                  {savedNiftyLoading ? 'Loading…' : 'Load scan'}
                </button>
                <button
                  type="button"
                  onClick={() => void refreshSavedNiftyScans()}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800"
                >
                  Refresh history
                </button>
                <button
                  type="button"
                  onClick={downloadSavedNiftySnapshot}
                  disabled={!savedNiftySnapshot}
                  className="flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" /> Export full scan JSON
                </button>
              </div>
            </div>

            {savedNiftyError && (
              <div role="alert" className="m-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                {savedNiftyError}
              </div>
            )}
            {savedNiftyScans.length === 0 && !savedNiftyError && (
              <p className="p-4 text-xs text-slate-400">No live scan snapshots have been archived yet. The next successful MStock NIFTY 50 scan will be saved automatically.</p>
            )}
            {savedNiftySnapshot && (
              <div className="space-y-3 p-4">
                <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3 text-xs text-amber-100">
                  Historical, read-only snapshot · {savedNiftySnapshot.marketDate} · received {new Date(savedNiftySnapshot.dataReceivedAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })} IST · saved {new Date(savedNiftySnapshot.savedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST.
                  These historical values cannot be used for paper entries or live orders.
                  <div className="mt-1 text-[10px] text-slate-400">{savedNiftySnapshot.dataNotice}</div>
                </div>
                <div className="max-h-80 overflow-auto rounded-xl border border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-slate-950 text-slate-400">
                      <tr>
                        <th className="p-2.5">Rank</th>
                        <th className="p-2.5">Symbol</th>
                        <th className="p-2.5 text-right">PrevClose</th>
                        <th className="p-2.5 text-right">Open</th>
                        <th className="p-2.5 text-right">LTP</th>
                        <th className="p-2.5 text-right">Gap %</th>
                        <th className="p-2.5">09:15 candle</th>
                        <th className="p-2.5 text-right">Bars saved</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums text-slate-300">
                      {savedNiftySnapshot.ranked.map(stock => {
                        const diagnostic = savedNiftySnapshot.diagnostics.find(item => item.symbol === stock.symbol);
                        return (
                          <tr key={stock.symbol}>
                            <td className="p-2.5 text-cyan-300">#{stock.rank}</td>
                            <td className="p-2.5 font-sans font-semibold text-white">{stock.symbol}</td>
                            <td className="p-2.5 text-right">₹{stock.prevClose.toFixed(2)}<span className="block text-[9px] text-slate-500">{stock.prevCloseDate}</span></td>
                            <td className="p-2.5 text-right">₹{stock.open.toFixed(2)}</td>
                            <td className="p-2.5 text-right">₹{stock.ltp.toFixed(2)}<span className="block text-[9px] text-slate-500">{stock.lastCandleTime} IST</span></td>
                            <td className={`p-2.5 text-right font-bold ${stock.gapPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{stock.gapPct >= 0 ? '+' : ''}{stock.gapPct.toFixed(2)}%</td>
                            <td className="p-2.5">{diagnostic?.openingCandle ? `O ₹${diagnostic.openingCandle.open.toFixed(2)} · L ₹${diagnostic.openingCandle.low.toFixed(2)}` : 'Unavailable'}</td>
                            <td className="p-2.5 text-right">{diagnostic?.candles.length || 0}</td>
                          </tr>
                        );
                      })}
                      {savedNiftySnapshot.ranked.length === 0 && (
                        <tr><td colSpan={8} className="p-5 text-center font-sans text-slate-500">This scan had no rankable symbols; diagnostic reasons are included in the exported JSON.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <p className="text-[10px] text-slate-500">The JSON export contains all 50 diagnostic records, their unavailable reasons, and the candle arrays fetched for each stock. It is an audit copy only; the live scanner continues to require fresh current-session data.</p>
              </div>
            )}
            </section>
          </details>

          <details className="rounded-2xl border border-cyan-500/20 bg-slate-900/50 p-3">
            <summary className="cursor-pointer text-sm font-semibold text-slate-200">Detailed NIFTY trade diagnostics · {explainerRows.length}/50 symbols · inspected {explainerSelectedSymbol || 'none'}</summary>
            <section aria-labelledby="live-trade-explainer-title" className="mt-3 overflow-hidden rounded-xl border border-cyan-500/20 bg-slate-900/80">
            <div className="p-4 border-b border-slate-800">
              <h3 id="live-trade-explainer-title" className="text-sm font-bold text-white">Live Trade Explainer · all Nifty 50 symbols</h3>
              <p className="mt-1 text-xs text-slate-400">
                Shows the exact MStock ranking inputs, 09:15 candle evidence, freshness, target-rank match, and opening-drop result for each configured symbol. Click any available row to inspect its PE contract and candles.
              </p>
            </div>

            <div className="grid gap-3 border-b border-slate-800 bg-slate-950/40 p-4 lg:grid-cols-2">
              <div className="rounded-lg border border-cyan-500/20 bg-cyan-500/5 p-3 text-xs text-slate-300">
                <strong className="text-cyan-200">Currently inspected stock:</strong>{' '}
                {explainerSelectedSymbol
                  ? <>{explainerSelectedSymbol}{selectedExplainerRow?.diagnostic.rank ? ` · Rank #${selectedExplainerRow.diagnostic.rank}` : ''}</>
                  : 'None yet — fetch a live snapshot to select a stock.'}
                <div className="mt-1 text-[11px] text-slate-400">
                  Target ranks: {selectedRanks.map(rank => `#${rank}`).join(', ') || 'none'}. By default the first available configured rank is inspected; clicking a scanner/explainer row changes the inspected stock. PE contract, PE candle, and premium checks are made for this inspected stock, not all 50 at once.
                </div>
              </div>
              <div className="rounded-lg border border-slate-700 bg-slate-950/40 p-3 text-xs">
                <strong className="text-white">Automatic paper-entry gates for the inspected stock</strong>
                {livePaperGateChecks.length > 0 ? (
                  <ul className="mt-2 grid gap-1 sm:grid-cols-2">
                    {livePaperGateChecks.map(check => (
                      <li key={check.label} className={check.passed ? 'text-emerald-300' : 'text-rose-300'}>
                        {check.passed ? 'PASS' : 'BLOCKED'} · {check.label}
                      </li>
                    ))}
                  </ul>
                ) : <p className="mt-1 text-slate-400">No current scan row is available to evaluate.</p>}
                <p className="mt-2 text-[11px] text-slate-400">
                  Live orders additionally require Auto LIVE opt-in, server live-trading enablement, supported Type B session, and a fresh valid PE quote/depth/spread at submission. The server rechecks these gates; the table does not claim an order was sent.
                </p>
                <strong className="mt-3 block text-white">Live-order gate status</strong>
                {liveOrderGateChecks.length > 0 ? (
                  <ul className="mt-2 grid gap-1 sm:grid-cols-2">
                    {liveOrderGateChecks.map(check => (
                      <li key={check.label} className={check.passed ? 'text-emerald-300' : 'text-rose-300'}>
                        {check.passed ? 'PASS' : 'BLOCKED'} · {check.label}
                      </li>
                    ))}
                    <li className="text-amber-200 sm:col-span-2">Not yet checked here · Server must validate the live PE quote timestamp, two-sided depth, and spread at order submission.</li>
                  </ul>
                ) : <p className="mt-1 text-slate-400">No current scan row is available to evaluate.</p>}
              </div>
            </div>

            <div className="border-b border-slate-800 px-4 py-3 text-[11px] text-slate-400">
              Rank gap = ((session open − previous close) ÷ previous close) × 100. Opening drop = ((09:15 candle open − 09:15 candle low) ÷ 09:15 candle open) × 100; it must meet {openingDropThresholdPct.toFixed(2)}%. If only a quote-open fallback exists, ranking may be shown but the opening-drop test remains unverified without the 09:15 candle. Data date: {scanMarketDate || 'not loaded'}; latest scan response: {lastUpdated || 'not loaded'} IST.
            </div>

            <div className="max-h-[34rem] overflow-auto">
              <table className="min-w-[1750px] w-full border-collapse text-left text-[11px] font-mono tabular-nums">
                <thead className="sticky top-0 z-10 bg-slate-950 text-slate-400">
                  <tr className="border-b border-slate-800">
                    <th className="p-2.5">Symbol / decision</th>
                    <th className="p-2.5 text-right">Rank</th>
                    <th className="p-2.5 text-right">Previous close</th>
                    <th className="p-2.5 text-right">Session open</th>
                    <th className="p-2.5">Latest candle O / H / L / C</th>
                    <th className="p-2.5 text-right">Latest volume</th>
                    <th className="p-2.5 text-right">Gap %</th>
                    <th className="p-2.5">09:15 O / H / L / C</th>
                    <th className="p-2.5 text-right">09:15 volume</th>
                    <th className="p-2.5 text-right">Drop / threshold</th>
                    <th className="p-2.5">Why / remaining checks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {explainerRows.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="p-6 text-center font-sans text-slate-400">
                        {sessionToken
                          ? 'No per-symbol explanation has loaded yet. Start polling or fetch a snapshot; if the scan response is missing diagnostic rows, restart the server from the project root.'
                          : 'Connect an MStock session and fetch a live snapshot to load all 50 symbol decisions.'}
                      </td>
                    </tr>
                  ) : explainerRows.map(({ diagnostic, evaluation }) => {
                    const isSelected = diagnostic.symbol === explainerSelectedSymbol;
                    const opening = diagnostic.openingCandle;
                    const latest = diagnostic.lastCandle;
                    const statusLabel = diagnostic.status === 'unavailable'
                      ? 'DATA UNAVAILABLE'
                      : !evaluation.isFresh
                      ? 'STALE / BLOCKED'
                      : evaluation.equitySignalPassed
                      ? isSelected
                        ? 'EQUITY SIGNAL QUALIFIES'
                        : 'EQUITY GATES PASS · NOT INSPECTED'
                      : 'NOT QUALIFIED';
                    const statusClass = evaluation.equitySignalPassed
                      ? 'text-emerald-300'
                      : diagnostic.status === 'unavailable' || !evaluation.isFresh
                      ? 'text-rose-300'
                      : 'text-amber-300';
                    const openSource = diagnostic.sessionOpenSource === 'INTRADAY_09:15_CANDLE'
                      ? 'intraday 09:15 candle'
                      : diagnostic.sessionOpenSource === 'CACHED_09:15_CANDLE'
                      ? 'cached 09:15 candle'
                      : diagnostic.sessionOpenSource === 'MSTOCK_OHLC_QUOTE'
                      ? 'MStock OHLC quote fallback'
                      : 'unavailable';
                    const openingEvidenceSource = isSelected && selectedOpeningCandle
                      ? selectedOpeningCandleSource === 'CACHED_09:15_CANDLE'
                        ? 'selected-symbol request · server-cached MStock bar'
                        : 'selected-symbol request · current MStock bar'
                      : diagnostic.openingCandleSource === 'CACHED_09:15_CANDLE'
                      ? 'server-cached opening candle'
                      : 'MStock opening candle';
                    const selectionReason = evaluation.equitySignalPassed && !isSelected
                      ? ' Not inspected this cycle: PE contract/candle checks have not been run for this symbol. Click its row to inspect it.'
                      : '';
                    const reasons = `${evaluation.reasons.join(' ')}${selectionReason}`;

                    return (
                      <tr
                        key={diagnostic.symbol}
                        onClick={() => diagnostic.instrumentToken && runNiftySnapshot(diagnostic.symbol)}
                        className={`${diagnostic.instrumentToken ? 'cursor-pointer hover:bg-slate-800/50' : ''} ${isSelected ? 'bg-cyan-500/10' : ''}`}
                        title={diagnostic.instrumentToken ? 'Click to inspect this stock and fetch its PE contract/candles.' : reasons}
                      >
                        <td className="max-w-[240px] whitespace-normal p-2.5">
                          <strong className="text-white">{diagnostic.symbol}</strong>
                          {isSelected && <span className="ml-1 text-cyan-300">· INSPECTED</span>}
                          <span className={`block mt-1 text-[10px] font-bold ${statusClass}`}>{statusLabel}</span>
                        </td>
                        <td className="p-2.5 text-right text-cyan-200">{diagnostic.rank === null ? '—' : `#${diagnostic.rank}`}</td>
                        <td className="p-2.5 text-right text-slate-300">
                          {diagnostic.previousClose === null ? '—' : `₹${diagnostic.previousClose.toFixed(2)}`}
                          <span className="block text-[9px] text-slate-500">{diagnostic.previousCloseDate || 'date unavailable'}</span>
                        </td>
                        <td className="p-2.5 text-right text-slate-200">
                          {diagnostic.sessionOpen === null ? '—' : `₹${diagnostic.sessionOpen.toFixed(2)}`}
                          <span className="block max-w-[150px] whitespace-normal text-[9px] text-slate-500">{openSource}</span>
                        </td>
                        <td className="whitespace-nowrap p-2.5 text-slate-200">
                          {latest
                            ? `${latest.open.toFixed(2)} / ${latest.high.toFixed(2)} / ${latest.low.toFixed(2)} / ${latest.close.toFixed(2)}`
                            : 'Latest candle unavailable'}
                          <span className="block text-[9px] text-slate-500">{latest?.time || '—'}</span>
                        </td>
                        <td className="p-2.5 text-right text-slate-300">{latest ? latest.volume.toLocaleString('en-IN') : '—'}</td>
                        <td className="p-2.5 text-right text-slate-200">
                          {diagnostic.gapPct === null ? '—' : `${diagnostic.gapPct >= 0 ? '+' : ''}${diagnostic.gapPct.toFixed(2)}%`}
                          <span className="block text-[9px] text-slate-500">intraday {diagnostic.intradayChangePct === null ? '—' : `${diagnostic.intradayChangePct >= 0 ? '+' : ''}${diagnostic.intradayChangePct.toFixed(2)}%`}</span>
                        </td>
                        <td className="whitespace-nowrap p-2.5 text-slate-300">
                          {opening
                            ? `${opening.open.toFixed(2)} / ${opening.high.toFixed(2)} / ${opening.low.toFixed(2)} / ${opening.close.toFixed(2)}`
                            : 'No date-matched 09:15 bar'}
                          {opening && <span className="block text-[9px] text-slate-500">{opening.time} · {openingEvidenceSource}</span>}
                        </td>
                        <td className="p-2.5 text-right text-slate-300">{opening ? opening.volume.toLocaleString('en-IN') : '—'}</td>
                        <td className="p-2.5 text-right text-slate-200">
                          {evaluation.openingDropPct === null ? '—' : `${evaluation.openingDropPct.toFixed(2)}%`}
                          <span className="block text-[9px] text-slate-500">required {openingDropThresholdPct.toFixed(2)}%</span>
                        </td>
                        <td className="max-w-[430px] whitespace-normal p-2.5 text-slate-300">
                          <span className={statusClass}>{reasons}</span>
                          {diagnostic.instrumentToken && <span className="block mt-1 text-[9px] text-slate-500">NSE token {diagnostic.instrumentToken} · market date {diagnostic.marketDate} · latest candle timestamp {latest?.timestamp ? new Date(latest.timestamp).toISOString() : 'unavailable'}</span>}
                          {diagnostic.candles.length > 0 && (
                            <details className="mt-2 rounded border border-slate-700/70 p-2">
                              <summary className="cursor-pointer text-cyan-300">Show all {diagnostic.candles.length} validated 1-minute spot bars</summary>
                              <div className="mt-2 max-h-48 overflow-auto">
                                <table className="min-w-full text-[9px] text-slate-300">
                                  <thead className="sticky top-0 bg-slate-950 text-slate-500">
                                    <tr>
                                      <th className="p-1 text-left">Time</th>
                                      <th className="p-1 text-right">Open</th>
                                      <th className="p-1 text-right">High</th>
                                      <th className="p-1 text-right">Low</th>
                                      <th className="p-1 text-right">Close</th>
                                      <th className="p-1 text-right">Volume</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-800">
                                    {diagnostic.candles.map((candle, index) => (
                                      <tr key={`${candle.time}-${index}`}>
                                        <td className="whitespace-nowrap p-1">{candle.time}</td>
                                        <td className="p-1 text-right">{candle.open.toFixed(2)}</td>
                                        <td className="p-1 text-right">{candle.high.toFixed(2)}</td>
                                        <td className="p-1 text-right">{candle.low.toFixed(2)}</td>
                                        <td className="p-1 text-right">{candle.close.toFixed(2)}</td>
                                        <td className="p-1 text-right">{candle.volume.toLocaleString('en-IN')}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </details>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </section>
          </details>

          {/* Paper Trade Blotter */}
          <details open={hasOpenPaperTrades} className="rounded-2xl border border-slate-800 bg-slate-900/80">
            <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-emerald-200">
              <Shield className="mr-1.5 inline h-3.5 w-3.5 text-emerald-400" />Paper trade log · {paperTrades.length} total · {hasOpenPaperTrades ? 'position open' : 'simulated only'}
            </summary>
          <div className="overflow-hidden border-t border-slate-800">
            <div className="p-4 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Shield className="w-4 h-4 text-emerald-400" />
                  Simulated Paper Trade Log ({paperTrades.length})
                </h3>
                <p className="text-xs text-slate-400">
                  Simulated fills evaluated on MStock market data; these entries are separate from the gated live broker orders above.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {paperTrades.length > 0 && (
                  <>
                    <button
                      onClick={() => setPaperTrades([])}
                      className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs transition"
                    >
                      Clear Log
                    </button>
                    <button
                      onClick={downloadNiftyPaperTradesCsv}
                      className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 transition"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download Paper CSV
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-950/70 text-slate-400 border-b border-slate-800">
                    <th className="p-3">Date / Time</th>
                    <th className="p-3">Rank</th>
                    <th className="p-3">Stock &amp; Paper PE</th>
                    <th className="p-3 text-right">Entry ₹</th>
                    <th className="p-3 text-right">Latest verified PE / Exit ₹</th>
                    <th className="p-3 text-center">Status</th>
                    <th className="p-3 text-right">Paper Net P&amp;L</th>
                    <th className="p-3 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                  {paperTrades.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-8 text-center font-sans text-slate-500">
                        No paper trades yet. Start polling during market hours; automatic entries require a selected rank and the ≥{openingDropThresholdPct.toFixed(2)}% opening-drop signal.
                      </td>
                    </tr>
                  ) : (
                    paperTrades.map(pt => {
                      const hasRecordedExit = pt.status === 'CLOSED_PAPER' && Number.isFinite(pt.exitPrice) && Number(pt.exitPrice) > 0;
                      const freshMark = pt.status === 'OPEN_PAPER' && isFreshPaperPrice(pt);
                      return (
                      <tr key={pt.id} className="hover:bg-slate-800/40">
                        <td className="p-3 text-slate-300">
                          <div>{pt.date}</div>
                          <div className="text-[10px] text-slate-500">{pt.entryTime}</div>
                          <div className="text-[10px] text-slate-500">Price as of: {pt.priceAsOfMs ? new Date(pt.priceAsOfMs).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }) : 'unknown'} IST</div>
                        </td>
                        <td className="p-3 text-cyan-300 font-bold">#{pt.rank}</td>
                        <td className="p-3 font-sans">
                          <div className="font-semibold text-white">{pt.peSymbol}</div>
                          <div className="text-[11px] text-slate-400">{pt.underlyingSymbol} · Lot {pt.lotSize}</div>
                        </td>
                        <td className="p-3 text-right text-slate-200">₹{pt.entryPrice.toFixed(2)}</td>
                        <td className="p-3 text-right text-white font-bold">
                          {hasRecordedExit
                            ? `₹${Number(pt.exitPrice).toFixed(2)}`
                            : freshMark
                              ? `₹${pt.currentPrice.toFixed(2)}`
                              : 'Unavailable (missing or stale)'}
                        </td>
                        <td className="p-3 text-center font-sans">
                          <span className={pt.status === 'OPEN_PAPER' ? 'text-amber-300 font-semibold' : 'text-slate-400'}>
                            {pt.status === 'OPEN_PAPER' ? freshMark ? `Open (${pt.waitMinutes}m Rule)` : 'Open (price stale)' : hasRecordedExit ? 'Closed (Paper)' : 'Closed (exit unavailable)'}
                          </span>
                        </td>
                        <td className={`p-3 text-right font-bold ${freshMark && pt.pnl >= 0 ? 'text-emerald-400' : freshMark ? 'text-rose-400' : 'text-slate-500'}`}>
                          {hasRecordedExit || freshMark ? `${pt.pnl >= 0 ? '+' : ''}₹${pt.pnl.toFixed(2)}` : 'Unavailable'}
                        </td>
                        <td className="p-3 text-center font-sans">
                          {pt.status === 'OPEN_PAPER' ? (
                            <button
                              onClick={() => closeNiftyPaperTrade(pt.id)}
                              disabled={!freshMark}
                              className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 text-[11px] font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              Square Off (Paper)
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-500 flex items-center justify-center gap-1">
                              <Clock className="w-3 h-3" /> {pt.exitTime || 'Unavailable'}
                            </span>
                          )}
                        </td>
                      </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
          </details>
        </div>
      )}
      </section>
    </div>
  );
}
