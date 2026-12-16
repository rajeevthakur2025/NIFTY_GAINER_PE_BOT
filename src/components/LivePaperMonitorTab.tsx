import { useState, useEffect, useRef } from 'react';
import {
  Activity,
  Shield,
  Play,
  Pause,
  RefreshCw,
  Download,
  AlertCircle,
  CheckCircle2,
  Key,
  Clock,
  TrendingDown,
  Lock
} from 'lucide-react';
import EntryTimeWindowFields from './EntryTimeWindowFields';
import { getIstDateString, isFreshMStockCandle, isFreshMStockCandleSeries } from '../breakout/liveQuote';
import { logAppAction } from '../utils/appLogger';
import { getOpeningDropPct, isQualifyingOpeningDrop, isValidOpeningDropThresholdPct } from '../utils/livePaperEntry';
import { LIVE_PE_PROFIT_TARGET_PCT } from '../utils/livePeExit';
import type { Nifty50HistoryAuditRow } from '../utils/nifty50HistoryAudit';
import {
  DEFAULT_ENTRY_END,
  DEFAULT_ENTRY_START,
  getIstWindowEndMs,
  isValidEntryTimeWindow,
  isWithinEntryTimeWindow
} from '../utils/entryTimeWindow';

interface LiveRankedStock {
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

interface NiftyHistoryAuditRecord extends Nifty50HistoryAuditRow {
  rankAtOpen: number | null;
  rankByDay: number | null;
}

interface NiftyHistoryAuditResponse {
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

interface LiveCandleBar {
  time: string;
  timestamp?: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface LivePeContract {
  symbol: string;
  token: string;
  strike: number;
  expiry: string;
  lotSize: number;
  ltp: number | null;
  marketDate: string;
  lastCandleTime: string | null;
}

interface LivePeTrade {
  id: string;
  tradeDate: string;
  underlyingSymbol: string;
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

interface PaperTradeRecord {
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

interface LivePaperMonitorTabProps {
  sessionToken: string | null;
  onSessionTokenChange: (token: string | null, maskedClient?: string) => void;
  onGoToConfig: () => void;
  onUnresolvedPositionsChange: (hasUnresolvedPositions: boolean) => void;
  waitMinutes: number;
  openingDropThresholdPct: number;
  selectedRanks: number[];
  stockLotSizes: Record<string, number>;
}

export default function LivePaperMonitorTab({
  sessionToken,
  onSessionTokenChange,
  onGoToConfig,
  onUnresolvedPositionsChange,
  waitMinutes,
  openingDropThresholdPct,
  selectedRanks,
  stockLotSizes
}: LivePaperMonitorTabProps) {
  const [envStatus, setEnvStatus] = useState<{
    envConfigured: boolean;
    hasEnvTotp: boolean;
    envClientCodeMasked: string;
    liveTradingEnabled: boolean;
    liveOrderSupported: boolean;
  } | null>(null);

  // Connection form state (in React memory only, never saved to localStorage)
  const [authMode, setAuthMode] = useState<'credentials' | 'token'>('credentials');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [clientCodeInput, setClientCodeInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [totpInput, setTotpInput] = useState('');
  const [directAccessToken, setDirectAccessToken] = useState('');

  const [pendingSessionToken, setPendingSessionToken] = useState<string | null>(null);
  const [otpPromptMessage, setOtpPromptMessage] = useState<string | null>(null);
  const [otpInput, setOtpInput] = useState('');
  const [otpMode, setOtpMode] = useState<'otp' | 'totp'>('otp');

  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [maskedClient, setMaskedClient] = useState('');

  // Live Market Scanner & Candles State
  const [isPolling, setIsPolling] = useState(false);
  const [pollLoading, setPollLoading] = useState(false);
  const [autoPaperTrade, setAutoPaperTrade] = useState(true);
  const [autoLiveTrade, setAutoLiveTrade] = useState(false);
  const [liveEntryStartTime, setLiveEntryStartTime] = useState(() => localStorage.getItem('mstock_live_entry_start') || DEFAULT_ENTRY_START);
  const [liveEntryEndTime, setLiveEntryEndTime] = useState(() => localStorage.getItem('mstock_live_entry_end') || DEFAULT_ENTRY_END);
  const [livePeTrades, setLivePeTrades] = useState<LivePeTrade[]>([]);
  const [livePeTradesLoaded, setLivePeTradesLoaded] = useState(false);
  const [liveTradeError, setLiveTradeError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [scanMarketDate, setScanMarketDate] = useState<string | null>(null);
  const [scanDataNotice, setScanDataNotice] = useState<string | null>(null);
  const [freshnessNow, setFreshnessNow] = useState(Date.now());
  const [rankedStocks, setRankedStocks] = useState<LiveRankedStock[]>([]);
  const [historyAuditDate, setHistoryAuditDate] = useState(() => getIstDateString());
  const [historyAuditLoading, setHistoryAuditLoading] = useState(false);
  const [historyAuditError, setHistoryAuditError] = useState<string | null>(null);
  const [historyAudit, setHistoryAudit] = useState<NiftyHistoryAuditResponse | null>(null);
  const [inspectedSymbol, setInspectedSymbol] = useState<string>('');
  const [spotCandles, setSpotCandles] = useState<LiveCandleBar[]>([]);
  const [peContract, setPeContract] = useState<LivePeContract | null>(null);
  const [peCandles, setPeCandles] = useState<LiveCandleBar[]>([]);
  const [breakdownStatus, setBreakdownStatus] = useState<string>('Waiting for live 09:15–09:16 candle check');

  // Simulated Paper Trade Blotter
  const [paperTrades, setPaperTrades] = useState<PaperTradeRecord[]>(() => {
    const saved = localStorage.getItem('mstock_live_paper_trades');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch {
        return [];
      }
    }
    return [];
  });

  useEffect(() => {
    localStorage.setItem('mstock_live_paper_trades', JSON.stringify(paperTrades));
  }, [paperTrades]);

  const hasUnresolvedLiveTrades = livePeTrades.some(trade => !['CLOSED', 'ENTRY_REJECTED', 'ENTRY_CANCELLED'].includes(trade.status));
  const hasPersistedUnresolvedPosition = localStorage.getItem('mstock_unresolved_positions') === 'true';
  const unresolvedLivePositionFallback = !livePeTradesLoaded && hasPersistedUnresolvedPosition;
  const hasOpenPaperTrades = paperTrades.some(trade => trade.status === 'OPEN_PAPER');
  const hasUnresolvedPositions = hasUnresolvedLiveTrades || unresolvedLivePositionFallback || hasOpenPaperTrades;
  const isLiveEntryWindowValid = isValidEntryTimeWindow(liveEntryStartTime, liveEntryEndTime);
  const isOpeningDropThresholdValid = isValidOpeningDropThresholdPct(openingDropThresholdPct);
  const isFreshPaperPrice = (trade: PaperTradeRecord) => {
    return isFreshMStockCandle(trade.date, trade.priceAsOfMs, freshnessNow);
  };
  const isFreshLiveTradePrice = (trade: LivePeTrade) => {
    return isFreshMStockCandle(trade.tradeDate, trade.currentPriceAsOfMs, freshnessNow);
  };
  const latestSelectedPeCandle = peCandles[peCandles.length - 1];
  const isFreshSelectedPeCandle = Boolean(
    latestSelectedPeCandle &&
    isFreshMStockCandle(latestSelectedPeCandle.time.slice(0, 10), latestSelectedPeCandle.timestamp, freshnessNow)
  );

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
      setPeCandles([]);
      setPeContract(null);
      setScanMarketDate(null);
      setScanDataNotice('Displayed MStock candles have expired or are no longer from today; market values were cleared. Refresh to load verified current-session data.');
      setFeedError('Market data exceeded the 120-second freshness limit.');
    }
  }, [freshnessNow, rankedStocks, spotCandles, peCandles]);

  useEffect(() => {
    onUnresolvedPositionsChange(hasUnresolvedPositions);
  }, [hasUnresolvedPositions, onUnresolvedPositionsChange]);

  const pollTimerRef = useRef<number | null>(null);
  const pollInFlightRef = useRef<boolean>(false);
  const inspectedSymbolRef = useRef<string>('');
  inspectedSymbolRef.current = inspectedSymbol;
  const liveEntryAttemptsRef = useRef<Set<string>>(new Set());

  const checkServerStatus = async () => {
    try {
      const headers: Record<string, string> = {};
      if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
      const resp = await fetch('/api/mstock/status', { headers });
      const data = await resp.json();
      if (data?.ok) {
        setEnvStatus({
          envConfigured: Boolean(data.envConfigured),
          hasEnvTotp: Boolean(data.hasEnvTotp),
          envClientCodeMasked: data.envClientCodeMasked || '',
          liveTradingEnabled: Boolean(data.liveTradingEnabled),
          liveOrderSupported: Boolean(data.liveOrderSupported)
        });
        if (data.sessionClientCodeMasked) setMaskedClient(data.sessionClientCodeMasked);
      }
    } catch {
      // Server status check failed silently
    }
  };

  const fetchLivePeTrades = async () => {
    if (!sessionToken) return;
    try {
      const resp = await fetch('/api/mstock/live-pe-trades', {
        headers: { Authorization: `Bearer ${sessionToken}` }
      });
      const data = await resp.json();
      if (resp.ok && data?.ok) {
        setLivePeTrades(Array.isArray(data.trades) ? data.trades : []);
        setLivePeTradesLoaded(true);
      }
    } catch (err: any) {
      setLiveTradeError(err?.message || 'Could not refresh live broker trade status.');
    }
  };

  useEffect(() => {
    checkServerStatus();
  }, [sessionToken]);

  useEffect(() => {
    if (sessionToken) fetchLivePeTrades();
    else {
      setLivePeTrades([]);
      setLivePeTradesLoaded(false);
    }
  }, [sessionToken]);

  const handleLogin = async (useEnvOnly = false) => {
    setAuthLoading(true);
    setAuthError(null);
    setOtpPromptMessage(null);
    try {
      const resp = await fetch('/api/mstock/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          useEnvOnly
            ? { apiType: 'typeb' }
            : {
                apiKey: apiKeyInput.trim() || undefined,
                clientCode: clientCodeInput.trim() || undefined,
                password: passwordInput.trim() || undefined,
                totpCode: /^\d{6}$/.test(totpInput.trim()) ? totpInput.trim() : undefined,
                totpSecret: !/^\d{6}$/.test(totpInput.trim()) && totpInput.trim() ? totpInput.trim() : undefined,
                apiType: 'typeb'
              }
        )
      });
      const json = await resp.json();
      if (!resp.ok || !json.ok) {
        setAuthError(json.error || 'MStock login failed.');
        setAuthLoading(false);
        return;
      }

      if (json.authenticated && json.sessionToken) {
        onSessionTokenChange(json.sessionToken, json.clientCodeMasked);
        setMaskedClient(json.clientCodeMasked || '');
        setPendingSessionToken(null);
      } else if (json.requiresOtp && json.sessionToken) {
        setPendingSessionToken(json.sessionToken);
        setOtpPromptMessage(json.message || 'Enter your 6-digit OTP or TOTP code to finish connecting.');
      }
    } catch (err: any) {
      setAuthError(err?.message || 'Unable to connect to local MStock proxy.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!pendingSessionToken || !otpInput.trim()) return;
    setAuthLoading(true);
    setAuthError(null);
    try {
      const resp = await fetch('/api/mstock/verify-otp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${pendingSessionToken}`
        },
        body: JSON.stringify({ otpCode: otpInput.trim(), mode: otpMode })
      });
      const json = await resp.json();
      if (!resp.ok || !json.ok || !json.authenticated) {
        setAuthError(json.error || 'OTP/TOTP verification failed.');
        setAuthLoading(false);
        return;
      }
      onSessionTokenChange(json.sessionToken, json.clientCodeMasked);
      setMaskedClient(json.clientCodeMasked || '');
      setPendingSessionToken(null);
      setOtpPromptMessage(null);
      setOtpInput('');
    } catch (err: any) {
      setAuthError(err?.message || 'Verification failed.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleDirectTokenConnect = async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const resp = await fetch('/api/mstock/session-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKey: apiKeyInput.trim() || undefined,
          accessToken: directAccessToken.trim().replace(/^Bearer\s+/i, ''),
          clientCode: clientCodeInput.trim() || undefined,
          apiType: 'typeb'
        })
      });
      const json = await resp.json();
      if (!resp.ok || !json.ok || !json.sessionToken) {
        setAuthError(json.error || 'Failed to activate direct access token.');
        setAuthLoading(false);
        return;
      }
      onSessionTokenChange(json.sessionToken, json.clientCodeMasked);
      setMaskedClient(json.clientCodeMasked || '');
      setDirectAccessToken('');
    } catch (err: any) {
      setAuthError(err?.message || 'Failed to save session token.');
    } finally {
      setAuthLoading(false);
    }
  };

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
    try {
      const scanResp = await fetch('/api/mstock/nifty50-scan', {
        headers: { Authorization: `Bearer ${sessionToken}` }
      });
      const scanJson = await scanResp.json();
      if (!scanResp.ok || !scanJson.ok) {
        const msg = scanJson.error || `MStock scan returned HTTP ${scanResp.status}.`;
        setRankedStocks([]);
        setSpotCandles([]);
        setPeCandles([]);
        setPeContract(null);
        setScanMarketDate(null);
        setLastUpdated(null);
        if (scanResp.status === 401) {
          setIsPolling(false);
          setAuthError(msg);
          onSessionTokenChange(null);
        } else {
          setFeedError(msg);
          setScanDataNotice(msg);
        }
        return;
      }

      const expectedMarketDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
      const ranked: LiveRankedStock[] = Array.isArray(scanJson.ranked) ? scanJson.ranked : [];
      const scanServerMs = Date.parse(String(scanJson.dataReceivedAt || ''));
      const scanNowMs = Number.isFinite(scanServerMs) ? Math.max(Date.now(), scanServerMs) : Date.now();
      const freshRanked = ranked.filter(stock =>
        stock.marketDate === expectedMarketDate &&
        stock.dataSource === 'MSTOCK_INTRADAY' &&
        Boolean(stock.lastCandleTimestamp) &&
        scanNowMs - stock.lastCandleTimestamp <= 120_000 &&
        stock.lastCandleTimestamp <= scanNowMs
      );
      if (scanJson.marketDate !== expectedMarketDate || freshRanked.length === 0) {
        setRankedStocks([]);
        setSpotCandles([]);
        setPeCandles([]);
        setPeContract(null);
        setScanMarketDate(null);
        setScanDataNotice(null);
        setLastUpdated(null);
        setFeedError('Live ranking data failed the current IST date/freshness check; old values were cleared.');
        return;
      }
      setRankedStocks(freshRanked);
      setScanMarketDate(scanJson.marketDate);
      const filteredNotice = freshRanked.length < ranked.length
        ? ` (${ranked.length - freshRanked.length} stale symbol(s) hidden on client.)`
        : '';
      setScanDataNotice(scanJson.dataNotice ? `${scanJson.dataNotice}${filteredNotice}` : null);
      setLastUpdated(new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }));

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
            setAuthError(msg);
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
      setSpotCandles([]);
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
      pollTimerRef.current = window.setInterval(() => {
        latestFetchRef.current();
      }, 30_000);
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

  return (
    <div className="space-y-6">
      {/* Header & Live Trading Status Banner */}
      <div className="bg-slate-900/80 p-6 rounded-2xl border border-slate-800 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Activity className="w-5 h-5 text-emerald-400" />
            Live Monitor
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            View Nifty 50 opening-gap ranks and paired PE candles. Paper trades are simulated; live orders require server opt-in and a separate arming control.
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

      <div role="note" className="rounded-xl border border-slate-700 bg-slate-900/60 px-4 py-3 text-xs text-slate-300">
        <strong className="text-cyan-300">Market-data source:</strong> MStock Type B current-session one-minute candles; previous close comes from the dated daily-candle history. The latest candle must be today’s IST session and at most 120 seconds old. Provider timestamps are not independently certified by the exchange; expired values are cleared.
      </div>

      {/* Single-Place Auth Redirect Banner (when not yet authenticated) */}
      {!sessionToken && (
        <div className="bg-slate-900/80 p-6 rounded-2xl border border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Key className="w-4 h-4 text-cyan-400" />
              MStock Session Required
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              Connect once in Configuration (using <code className="text-cyan-300">.env</code>, OTP/TOTP, or daily token) to stream live market data across all tabs.
            </p>
          </div>
          <button
            onClick={onGoToConfig}
            className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition whitespace-nowrap"
          >
            Connect MStock in Configuration
          </button>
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
        <div role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
          An open paper/live position or unresolved broker order exists. Closing the browser pauses paper monitoring; live exits continue only while the server stays running and the MStock session remains authenticated. Disconnecting may interrupt automatic exits. A browser-close warning is enabled.
        </div>
      )}

      {/* Active Live Session Dashboard */}
      {sessionToken && (
        <div className="space-y-6">
          {/* Live Control Bar */}
          <div className="bg-slate-900/80 p-5 rounded-2xl border border-slate-800 flex flex-wrap items-center justify-between gap-4">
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
                onClick={() => fetchLiveMarketSnapshot(inspectedSymbolRef.current || undefined)}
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

          <div className="bg-amber-500/10 border border-amber-500/30 p-4 rounded-xl text-xs text-amber-100">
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
          <div className="bg-slate-900/80 rounded-2xl border border-amber-500/20 overflow-hidden">
            <div className="p-4 border-b border-slate-800">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Shield className="w-4 h-4 text-amber-400" />
                Live MStock PE Orders ({livePeTrades.length})
              </h3>
              <p className="text-xs text-slate-400 mt-1">Broker-reported order status and average fills. Rejected/uncertain exits require checking the MStock order book and open positions.</p>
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
                  {livePeTrades.length === 0 ? (
                    <tr><td colSpan={6} className="p-6 text-center font-sans text-slate-500">No live broker orders for this session.</td></tr>
                  ) : livePeTrades.map(trade => {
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

          {/* Real Broker Order Blotter ends */}

          <section aria-labelledby="nifty50-history-audit-title" className="bg-slate-900/80 rounded-2xl border border-slate-800 overflow-hidden">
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
                  onClick={fetchNiftyHistoryAudit}
                  disabled={!sessionToken || !historyAuditDate || historyAuditLoading}
                  className="px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {historyAuditLoading ? 'Checking 50 stocks…' : 'Load date verification'}
                </button>
                {historyAudit && (
                  <button
                    type="button"
                    onClick={exportNiftyHistoryAuditCsv}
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
                  onClick={handleManualPaperEnter}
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
                  <h3 className="text-sm font-bold text-white">Live Nifty 50 Opening Gap Scanner</h3>
                  <p className="text-xs text-slate-400">Ranked by ((Open - PrevClose) / PrevClose) × 100</p>
                </div>
                <span className="text-xs font-mono text-slate-400">{rankedStocks.length} stocks</span>
              </div>
              <div className="overflow-x-auto max-h-80">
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
                      rankedStocks.slice(0, 15).map(s => {
                        const isTargetRank = selectedRanks.includes(s.rank);
                        const isInspected = s.symbol === inspectedSymbol;
                        return (
                          <tr
                            key={s.symbol}
                            onClick={() => fetchLiveMarketSnapshot(s.symbol)}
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
              <div className="overflow-x-auto max-h-80">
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

          {/* Paper Trade Blotter */}
          <div className="bg-slate-900/80 rounded-2xl border border-slate-800 overflow-hidden">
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
                      onClick={exportPaperTradesCsv}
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
                              onClick={() => handleClosePaperTrade(pt.id)}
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
        </div>
      )}
    </div>
  );
}
