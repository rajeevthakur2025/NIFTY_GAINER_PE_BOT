import { useEffect, useRef, useState } from 'react';
import { Activity, AlertCircle, Clock, Lock, Pause, Play, RefreshCw, Shield, TrendingDown } from 'lucide-react';
import { getIstDateString, isFreshMStockCandle, isFreshMStockCandleSeries } from '../breakout/liveQuote';
import { getEntryExitDeadlineMs, getIstWindowEndMs, isValidEntryTimeWindow, isWithinEntryTimeWindow } from '../utils/entryTimeWindow';
import { hasFnoOpeningBreak } from '../utils/fnoOpeningBreakStrategy';
import { LIVE_PE_PROFIT_TARGET_PCT, getLivePeExitReason } from '../utils/livePeExit';
import { logAppAction } from '../utils/appLogger';

interface FnoRankedStock {
  rank: number;
  symbol: string;
  instrumentToken: string;
  marketDate: string;
  prevCloseDate: string;
  prevClose: number;
  open: number;
  gapPct: number;
}

interface FnoScanResponse {
  ok: boolean;
  marketDate: string;
  dataReceivedAt: string;
  universeTotal: number;
  completeUniverse: boolean;
  omittedCount: number;
  omitted: string[];
  ranked: FnoRankedStock[];
  dataNotice: string;
}

interface FnoCandle {
  time: string;
  timestamp?: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface FnoPeContract {
  symbol: string;
  token: string;
  strike: number;
  expiry: string;
  lotSize: number;
  marketDate: string;
  ltp: number | null;
}

interface FnoPaperTrade {
  id: string;
  date: string;
  symbol: string;
  peSymbol: string;
  lotSize: number;
  entryAtMs: number;
  entryPrice: number;
  currentPrice: number;
  priceAsOfMs?: number;
  exitAtMs: number;
  exitPrice: number | null;
  exitAt: string | null;
  exitReason: string | null;
  waitMinutes: number;
  pnl: number;
  status: 'OPEN_PAPER' | 'CLOSED_PAPER';
}

interface FnoLiveTrade {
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

interface FnoBacktestTrade {
  date: string;
  symbol: string;
  rank: number;
  gapPct: number;
  previousClose: number;
  previousCloseDate: string;
  openingPrice: number;
  signalTime: string;
  signalSpotClose: number;
  peSymbol: string;
  peExpiry: string;
  peStrike: number;
  lotSize: number;
  entryTime: string;
  entryPrice: number;
  exitTime: string;
  exitPrice: number;
  exitReason: 'PROFIT_TARGET' | 'TIME_LIMIT';
  pnl: number;
  returnPct: number;
}

interface FnoBacktestDay {
  date: string;
  status: 'TRADE' | 'NO_CANDIDATE' | 'NO_SIGNAL' | 'UNTESTABLE';
  reason: string;
  omittedSymbols?: string[];
  symbol?: string;
}

interface FnoBacktestResponse {
  ok: boolean;
  startDate: string;
  endDate: string;
  settings: { holdMinutes: number; hardExitTime: string; targetProfitPct: number };
  summary: {
    sessionsRequested: number;
    testedSessions: number;
    untestableSessions: number;
    trades: number;
    wins: number;
    losses: number;
    winRatePct: number;
    totalPnl: number;
    averageReturnPct: number;
    profitFactor: number | null;
  };
  trades: FnoBacktestTrade[];
  days: FnoBacktestDay[];
  dataNotice: string;
}

interface FnoOpeningBreakStrategyProps {
  sessionToken: string | null;
  liveTradingEnabled: boolean;
  liveOrderSupported: boolean;
  onUnresolvedPositionsChange: (hasUnresolvedPositions: boolean) => void;
  onLiveTradesRefresh: () => Promise<void>;
}

const DEFAULT_HOLD_MINUTES = 15;
const DEFAULT_HARD_EXIT_TIME = '15:30';
const MONITORING_STORAGE_KEY = 'mstock_fno_opening_break_monitoring';
const MONITORING_DATE_STORAGE_KEY = 'mstock_fno_opening_break_monitoring_date';
const PAPER_TRADES_STORAGE_KEY = 'mstock_fno_opening_break_paper_trades';

function readStoredPaperTrades(): FnoPaperTrade[] {
  try {
    const saved = localStorage.getItem(PAPER_TRADES_STORAGE_KEY);
    const trades = saved ? JSON.parse(saved) : [];
    return Array.isArray(trades) ? trades : [];
  } catch {
    return [];
  }
}

function readStoredScan(): FnoScanResponse | null {
  try {
    const saved = localStorage.getItem('mstock_fno_opening_gap_scan');
    const scan = saved ? JSON.parse(saved) : null;
    return scan?.marketDate === getIstDateString() && Array.isArray(scan?.ranked) ? scan : null;
  } catch {
    return null;
  }
}

function getIstTime(): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(new Date());
}

function formatPrice(value: number | null | undefined): string {
  return Number.isFinite(value) && Number(value) > 0 ? `₹${Number(value).toFixed(2)}` : '—';
}

function addIsoDateDays(date: string, days: number): string {
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(timestamp) ? new Date(timestamp + days * 86_400_000).toISOString().slice(0, 10) : date;
}

function formatBacktestPnl(value: number): string {
  return `${value < 0 ? '-' : ''}₹${Math.abs(value).toFixed(2)}`;
}

export default function FnoOpeningBreakStrategy({
  sessionToken,
  liveTradingEnabled,
  liveOrderSupported,
  onUnresolvedPositionsChange,
  onLiveTradesRefresh
}: FnoOpeningBreakStrategyProps) {
  const [scan, setScan] = useState<FnoScanResponse | null>(readStoredScan);
  const [scanLoading, setScanLoading] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [backtestEndDate, setBacktestEndDate] = useState(() => addIsoDateDays(getIstDateString(), -1));
  const [backtestStartDate, setBacktestStartDate] = useState(() => addIsoDateDays(getIstDateString(), -7));
  const [backtestLoading, setBacktestLoading] = useState(false);
  const [backtestError, setBacktestError] = useState<string | null>(null);
  const [backtestResult, setBacktestResult] = useState<FnoBacktestResponse | null>(null);
  const [monitoring, setMonitoring] = useState(() =>
    localStorage.getItem(MONITORING_STORAGE_KEY) === 'true' &&
    localStorage.getItem(MONITORING_DATE_STORAGE_KEY) === getIstDateString()
  );
  const [autoPaperTrade, setAutoPaperTrade] = useState(() => localStorage.getItem('mstock_fno_auto_paper') !== 'false');
  const [autoLiveTrade, setAutoLiveTrade] = useState(false);
  const [holdMinutes, setHoldMinutes] = useState(() => {
    const value = Number(localStorage.getItem('mstock_fno_hold_minutes'));
    return Number.isInteger(value) && value >= 5 && value <= 45 ? value : DEFAULT_HOLD_MINUTES;
  });
  const [hardExitTime, setHardExitTime] = useState(() => localStorage.getItem('mstock_fno_hard_exit') || DEFAULT_HARD_EXIT_TIME);
  const [paperTrades, setPaperTrades] = useState<FnoPaperTrade[]>(readStoredPaperTrades);
  const [liveTrades, setLiveTrades] = useState<FnoLiveTrade[]>([]);
  const [currentSpot, setCurrentSpot] = useState<number | null>(null);
  const [openingPrice, setOpeningPrice] = useState<number | null>(null);
  const [breakConfirmed, setBreakConfirmed] = useState(false);
  const [peContract, setPeContract] = useState<FnoPeContract | null>(null);
  const [pePrice, setPePrice] = useState<number | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const pollInFlightRef = useRef(false);
  const liveEntryAttemptsRef = useRef(new Set<string>());
  const paperEntryAttemptsRef = useRef(new Set<string>());
  const scanRequestedRef = useRef(false);
  const topLoser = scan?.ranked?.[0] || null;
  const isLiveEnabled = liveTradingEnabled && liveOrderSupported;
  const hardExitAtMs = scan ? getIstWindowEndMs(scan.marketDate, hardExitTime) : Number.NaN;
  const unresolvedPaper = paperTrades.some(trade => trade.status === 'OPEN_PAPER');
  const unresolvedLive = liveTrades.some(trade => !['CLOSED', 'ENTRY_REJECTED', 'ENTRY_CANCELLED'].includes(trade.status));

  useEffect(() => {
    localStorage.setItem(PAPER_TRADES_STORAGE_KEY, JSON.stringify(paperTrades));
  }, [paperTrades]);

  useEffect(() => {
    if (scan) localStorage.setItem('mstock_fno_opening_gap_scan', JSON.stringify(scan));
  }, [scan]);

  useEffect(() => {
    localStorage.setItem(MONITORING_STORAGE_KEY, String(monitoring));
    if (monitoring) localStorage.setItem(MONITORING_DATE_STORAGE_KEY, getIstDateString());
  }, [monitoring]);

  useEffect(() => {
    onUnresolvedPositionsChange(unresolvedPaper || unresolvedLive);
  }, [onUnresolvedPositionsChange, unresolvedPaper, unresolvedLive]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, []);

  const loadRanking = async (): Promise<FnoScanResponse | null> => {
    if (!sessionToken) {
      setScanError('Connect an authenticated MStock Type B session before scanning F&O stocks.');
      return null;
    }
    setScanLoading(true);
    setScanError(null);
    setFeedError(null);
    try {
      const response = await fetch('/api/mstock/fno-opening-gap-scan', {
        headers: { Authorization: `Bearer ${sessionToken}` }
      });
      const data = await response.json();
      if (!response.ok || !data?.ok) throw new Error(data?.error || `F&O opening-gap scan failed (HTTP ${response.status}).`);
      if (data.marketDate !== getIstDateString() || !Array.isArray(data.ranked)) {
        throw new Error('The F&O ranking is not for today’s IST session; no entries are allowed.');
      }
      const freshScan = data as FnoScanResponse;
      setScan(freshScan);
      if (!freshScan.completeUniverse) {
        setScanError('The F&O universe is incomplete. Automatic paper and live entries are blocked; refresh when MStock data is available.');
      } else if (freshScan.ranked.length === 0) {
        setFeedError('No F&O stock opened below its previous close today; there is no opening-gap loser to trade.');
      }
      return freshScan;
    } catch (error: any) {
      setScanError(error?.message || 'Could not load the F&O opening-gap ranking.');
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
    if (!sessionToken || !scan || !topLoser || !scan.completeUniverse || scan.marketDate !== getIstDateString() || pollInFlightRef.current) return;
    pollInFlightRef.current = true;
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
      if (!openingCandle || Math.abs(Number(openingCandle.open) - topLoser.open) > Math.max(0.05, topLoser.open * 0.0001)) {
        throw new Error('The exact 09:15 candle is missing or does not match the cached opening-gap ranking. Refresh the ranking before entry.');
      }

      const passed = hasFnoOpeningBreak(
        Number(openingCandle.open),
        spotCandles,
        expectedDate,
        freshnessNow
      );
      const latestPePrice = Number(latestPe.close);
      const peTimestamp = Number(latestPe.timestamp);
      const currentTime = getIstTime();
      const insideWindow = isWithinEntryTimeWindow(currentTime, '09:16', hardExitTime);
      const canEnter = passed && insideWindow && Number.isFinite(latestPePrice) && latestPePrice > 0 &&
        Number.isFinite(peTimestamp) && isFreshMStockCandle(expectedDate, peTimestamp, freshnessNow) &&
        Number.isInteger(contract.lotSize) && contract.lotSize > 0;

      setCurrentSpot(Number(latestSpot.close));
      setOpeningPrice(Number(openingCandle.open));
      setBreakConfirmed(passed);
      setPeContract(contract);
      setPePrice(latestPePrice);
      setUpdatedAt(getIstTime());
      setFeedError(null);

      if (Number.isFinite(latestPePrice) && latestPePrice > 0 && Number.isFinite(peTimestamp)) {
        setPaperTrades(previous => previous.map(trade => {
          if (trade.status !== 'OPEN_PAPER' || trade.date !== expectedDate || trade.symbol !== topLoser.symbol) return trade;
          const exitAtMs = Number.isFinite(trade.exitAtMs)
            ? trade.exitAtMs
            : getEntryExitDeadlineMs(trade.entryAtMs, trade.waitMinutes, hardExitAtMs);
          const exitReason = getLivePeExitReason(trade.entryPrice, latestPePrice, exitAtMs, freshnessNow, LIVE_PE_PROFIT_TARGET_PCT);
          const pnl = (latestPePrice - trade.entryPrice) * trade.lotSize;
          if (exitReason) {
            return {
              ...trade,
              currentPrice: latestPePrice,
              priceAsOfMs: peTimestamp,
              exitPrice: latestPePrice,
              exitAt: getIstTime(),
              exitReason,
              pnl,
              status: 'CLOSED_PAPER'
            };
          }
          return { ...trade, currentPrice: latestPePrice, priceAsOfMs: peTimestamp, pnl };
        }));
      }

      const paperId = `FNO_PAPER_${expectedDate}_${topLoser.symbol}`;
      if (
        monitoring && autoPaperTrade && canEnter &&
        !paperEntryAttemptsRef.current.has(paperId) &&
        !paperTrades.some(trade => trade.id === paperId)
      ) {
        paperEntryAttemptsRef.current.add(paperId);
        const exitAtMs = getEntryExitDeadlineMs(freshnessNow, holdMinutes, hardExitAtMs);
        const newTrade: FnoPaperTrade = {
          id: paperId,
          date: expectedDate,
          symbol: topLoser.symbol,
          peSymbol: contract.symbol,
          lotSize: contract.lotSize,
          entryAtMs: freshnessNow,
          entryPrice: latestPePrice,
          currentPrice: latestPePrice,
          priceAsOfMs: peTimestamp,
          exitAtMs,
          exitPrice: null,
          exitAt: null,
          exitReason: null,
          waitMinutes: holdMinutes,
          pnl: 0,
          status: 'OPEN_PAPER'
        };
        setPaperTrades(previous => previous.some(trade => trade.id === paperId) ? previous : [newTrade, ...previous]);
        logAppAction('PAPER_TRADE', 'FNO_OPEN_BREAK_PAPER_ENTRY', {
          symbol: topLoser.symbol,
          openingGapPct: topLoser.gapPct,
          openingPrice: Number(openingCandle.open),
          latestCompletedClose: Number(spotCandles[spotCandles.length - 1]?.close),
          peSymbol: contract.symbol,
          entryPrice: latestPePrice,
          lotSize: contract.lotSize,
          waitMinutes: holdMinutes,
          hardExitTime
        });
      }

      const liveEntryKey = `${expectedDate}:${topLoser.symbol}`;
      if (
        monitoring && autoLiveTrade && isLiveEnabled && canEnter &&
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
            waitMinutes: holdMinutes,
            entryStartTime: '09:16',
            entryEndTime: hardExitTime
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
            openingGapPct: topLoser.gapPct,
            peSymbol: contract.symbol,
            waitMinutes: holdMinutes,
            hardExitTime,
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
      setPePrice(null);
      setBreakConfirmed(false);
    } finally {
      pollInFlightRef.current = false;
    }
  };

  const latestPollRef = useRef(pollTopLoser);
  latestPollRef.current = pollTopLoser;

  useEffect(() => {
    if (!monitoring || !sessionToken || !topLoser || !scan?.completeUniverse) return;
    latestPollRef.current();
    const timer = window.setInterval(() => latestPollRef.current(), 15_000);
    return () => window.clearInterval(timer);
  }, [monitoring, sessionToken, topLoser?.symbol, scan?.completeUniverse]);

  useEffect(() => {
    if (!sessionToken) {
      setLiveTrades([]);
      return;
    }
    refreshLiveTrades();
  }, [sessionToken]);

  useEffect(() => {
    if (monitoring && !scan && !scanRequestedRef.current) {
      scanRequestedRef.current = true;
      loadRanking().then(result => {
        if (!result?.completeUniverse || !result.ranked.length) setMonitoring(false);
      });
    }
  }, [monitoring, scan, sessionToken]);

  const handleStart = async () => {
    const currentScan = scan || await loadRanking();
    if (!currentScan?.completeUniverse || !currentScan.ranked.length) return;
    if (!isValidExitConfiguration()) {
      setScanError('Choose a hard exit after the 09:16 entry start and no later than 15:30 IST.');
      return;
    }
    setMonitoring(true);
  };

  const updateHoldMinutes = (value: number) => {
    const next = Math.max(5, Math.min(45, Math.round(value)));
    setHoldMinutes(next);
    localStorage.setItem('mstock_fno_hold_minutes', String(next));
  };

  const updateHardExitTime = (value: string) => {
    setHardExitTime(value);
    localStorage.setItem('mstock_fno_hard_exit', value);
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
        body: JSON.stringify({ startDate: backtestStartDate, endDate: backtestEndDate, holdMinutes, hardExitTime })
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
    if (!backtestResult?.trades.length) return;
    const columns = ['Date', 'Stock', 'Rank', 'Opening gap %', 'Previous close date', 'Previous close', '09:15 open', 'Signal time', 'PE contract', 'Expiry', 'Strike', 'Lot size', 'Entry time', 'Entry premium', 'Exit time', 'Exit premium', 'Exit reason', 'Gross P&L', 'Return %'];
    const rows = backtestResult.trades.map(trade => [
      trade.date, trade.symbol, trade.rank, trade.gapPct, trade.previousCloseDate, trade.previousClose,
      trade.openingPrice, trade.signalTime, trade.peSymbol, trade.peExpiry, trade.peStrike, trade.lotSize,
      trade.entryTime, trade.entryPrice, trade.exitTime, trade.exitPrice, trade.exitReason, trade.pnl, trade.returnPct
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

  const isValidExitConfiguration = () => isValidEntryTimeWindow('09:16', hardExitTime);

  const targetExitAt = paperTrades.find(trade => trade.status === 'OPEN_PAPER')?.exitAtMs;
  const liveGate = liveTradingEnabled && liveOrderSupported;
  const candidateComplete = Boolean(scan?.completeUniverse && topLoser && scan.marketDate === getIstDateString());

  return (
    <section className="space-y-4 rounded-2xl border border-rose-500/25 bg-slate-900/80 p-5 shadow-lg">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <h3 className="flex items-center gap-2 text-base font-bold text-white">
            <TrendingDown className="h-4 w-4 text-rose-300" />
            F&amp;O Opening-Gap Loser → ATM PE
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            Rank active NSE stock F&amp;O names once by 09:15 open versus previous close; enter the #1 loser’s ATM PE only after a completed one-minute close below its open.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => loadRanking()}
            disabled={!sessionToken || scanLoading || monitoring}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${scanLoading ? 'animate-spin' : ''}`} />
            {scanLoading ? 'Scanning F&O…' : scan ? 'Refresh ranking' : 'Load ranking'}
          </button>
          <button
            type="button"
            onClick={monitoring ? () => {
              setMonitoring(false);
              setAutoLiveTrade(false);
            } : handleStart}
            disabled={!sessionToken || scanLoading || (!monitoring && (!candidateComplete || !isValidExitConfiguration()))}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-50 ${monitoring ? 'bg-rose-500/20 text-rose-200 hover:bg-rose-500/30' : 'bg-emerald-500 text-white hover:bg-emerald-400'}`}
          >
            {monitoring ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {monitoring ? 'Pause monitor' : 'Start monitoring'}
          </button>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-4">
        <label className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs text-slate-300">
          <span className="mb-1 flex items-center justify-between">Maximum hold <strong className="font-mono text-cyan-300">{holdMinutes} min</strong></span>
          <input
            type="range"
            min={5}
            max={45}
            value={holdMinutes}
            disabled={unresolvedPaper || unresolvedLive}
            onChange={event => updateHoldMinutes(Number(event.target.value))}
            className="w-full accent-cyan-500"
          />
        </label>
        <label className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs text-slate-300">
          <span className="mb-1 flex items-center justify-between">Hard exit <Clock className="h-3.5 w-3.5 text-cyan-300" /></span>
          <input
            type="time"
            min="09:17"
            max="15:30"
            value={hardExitTime}
            disabled={unresolvedPaper || unresolvedLive || monitoring}
            onChange={event => updateHardExitTime(event.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-slate-100"
          />
        </label>
        <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={autoPaperTrade}
            onChange={event => {
              setAutoPaperTrade(event.target.checked);
              localStorage.setItem('mstock_fno_auto_paper', String(event.target.checked));
            }}
            className="accent-emerald-500"
          />
          <span><strong className="block text-slate-100">Auto paper trades</strong>Simulated only</span>
        </label>
        <label className={`flex items-center gap-2 rounded-xl border p-3 text-xs ${liveGate ? 'cursor-pointer border-amber-500/30 bg-amber-500/5 text-amber-100' : 'border-slate-800 bg-slate-950 text-slate-500'}`}>
          <input
            type="checkbox"
            checked={autoLiveTrade}
            disabled={!liveGate || !sessionToken}
            onChange={event => {
              if (event.target.checked && !window.confirm('Enable guarded live F&O PE orders? Orders use real funds and require a verified complete ranking, break signal, fresh quote, valid option depth, and server trading gate.')) return;
              setAutoLiveTrade(event.target.checked);
            }}
            className="accent-amber-500"
          />
          <span className="flex items-center gap-1"><Lock className="h-3.5 w-3.5" /><strong>Auto live orders</strong></span>
        </label>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs text-slate-300">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <span>Universe: <strong>{scan?.universeTotal ?? '—'}</strong></span>
            <span>Ranked losers: <strong className="text-rose-300">{scan?.ranked.length ?? '—'}</strong></span>
            <span>Top loser: <strong className="text-white">{topLoser?.symbol || '—'}</strong>{topLoser ? ` (${topLoser.gapPct.toFixed(2)}%)` : ''}</span>
            <span>Opening: <strong>{formatPrice(openingPrice ?? topLoser?.open)}</strong></span>
            <span>Latest spot: <strong>{formatPrice(currentSpot)}</strong></span>
            <span>Break: <strong className={breakConfirmed ? 'text-emerald-300' : 'text-amber-300'}>{breakConfirmed ? 'confirmed' : 'waiting'}</strong></span>
            <span>ATM PE: <strong>{peContract?.symbol || '—'}</strong> {formatPrice(pePrice)}</span>
            {updatedAt && <span className="text-slate-500">Updated {updatedAt} IST</span>}
          </div>
          {monitoring && <span className="inline-flex items-center gap-1 text-emerald-300"><Activity className="h-3.5 w-3.5" />Monitoring</span>}
        </div>
        {scan?.dataNotice && <p className="mt-2 text-[11px] text-slate-400">{scan.dataNotice}</p>}
        {scanError && <p role="alert" className="mt-2 flex items-start gap-1.5 text-rose-300"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{scanError}</p>}
        {feedError && <p role="status" className="mt-2 text-amber-200">{feedError}</p>}
        {!sessionToken && <p className="mt-2 text-amber-200">Connect an authenticated MStock Type B session to load the F&amp;O universe and market candles.</p>}
        {scan && !scan.completeUniverse && scan.omitted.length > 0 && (
          <details className="mt-2 text-[11px] text-amber-200">
            <summary className="cursor-pointer">Unavailable data ({scan.omittedCount} symbols)</summary>
            <ul className="mt-1 list-inside list-disc">{scan.omitted.slice(0, 12).map(item => <li key={item}>{item}</li>)}</ul>
          </details>
        )}
        {targetExitAt && <p className="mt-2 text-[11px] text-slate-500">Paper exit deadline: {new Date(targetExitAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })} IST or +{LIVE_PE_PROFIT_TARGET_PCT}% PE premium.</p>}
      </div>

      {scan?.ranked?.length ? (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-950 text-slate-400">
              <tr><th className="p-2.5">Rank</th><th className="p-2.5">F&amp;O stock</th><th className="p-2.5 text-right">Prev close</th><th className="p-2.5 text-right">09:15 open</th><th className="p-2.5 text-right">Opening gap</th><th className="p-2.5">Close date</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-800 bg-slate-900/50 font-mono">
              {scan.ranked.slice(0, 12).map(stock => (
                <tr key={stock.symbol} className={stock.rank === 1 ? 'bg-rose-500/10 text-white' : 'text-slate-300'}>
                  <td className="p-2.5">#{stock.rank}</td><td className="p-2.5 font-sans font-semibold">{stock.symbol}</td>
                  <td className="p-2.5 text-right">{formatPrice(stock.prevClose)}</td><td className="p-2.5 text-right">{formatPrice(stock.open)}</td>
                  <td className="p-2.5 text-right text-rose-300">{stock.gapPct.toFixed(2)}%</td><td className="p-2.5">{stock.prevCloseDate}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : scan?.completeUniverse ? (
        <p className="rounded-xl border border-slate-800 bg-slate-950 p-4 text-xs text-slate-400">No stocks opened below their previous close today.</p>
      ) : null}

      {(paperTrades.length > 0 || liveTrades.length > 0) && (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950 px-3 py-2">
            <h4 className="flex items-center gap-1.5 text-xs font-bold text-slate-200"><Shield className="h-3.5 w-3.5 text-cyan-300" />F&amp;O strategy trades</h4>
            <button type="button" onClick={clearPaperTrades} className="text-[11px] text-slate-400 hover:text-white">Clear closed paper log</button>
          </div>
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-950/80 text-slate-500"><tr><th className="p-2.5">Mode / Date</th><th className="p-2.5">Stock / PE</th><th className="p-2.5 text-right">Entry</th><th className="p-2.5 text-right">Latest / Exit</th><th className="p-2.5">Status</th><th className="p-2.5 text-right">P&amp;L</th><th className="p-2.5">Action</th></tr></thead>
            <tbody className="divide-y divide-slate-800 bg-slate-900/40 font-mono">
              {paperTrades.map(trade => {
                const fresh = isFreshMStockCandle(trade.date, trade.priceAsOfMs, now);
                return (
                  <tr key={trade.id}>
                    <td className="p-2.5 text-slate-400">Paper · {trade.date}</td><td className="p-2.5 font-sans text-slate-200">{trade.symbol} · {trade.peSymbol}</td>
                    <td className="p-2.5 text-right">{formatPrice(trade.entryPrice)}</td><td className="p-2.5 text-right">{trade.status === 'CLOSED_PAPER' ? formatPrice(trade.exitPrice) : fresh ? formatPrice(trade.currentPrice) : 'Stale'}</td>
                    <td className="p-2.5">{trade.status === 'OPEN_PAPER' ? 'Open paper' : `${trade.exitReason || 'Closed'} · ${trade.exitAt || ''}`}</td>
                    <td className={`p-2.5 text-right ${trade.pnl >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{fresh || trade.status === 'CLOSED_PAPER' ? `₹${trade.pnl.toFixed(2)}` : '—'}</td>
                    <td className="p-2.5">{trade.status === 'OPEN_PAPER' ? <button type="button" disabled={!fresh} onClick={() => closePaperTrade(trade)} className="text-rose-300 disabled:opacity-40">Square off paper</button> : '—'}</td>
                  </tr>
                );
              })}
              {liveTrades.map(trade => (
                <tr key={trade.id}>
                  <td className="p-2.5 text-amber-200">Live · {trade.tradeDate}</td><td className="p-2.5 font-sans text-slate-200">{trade.underlyingSymbol} · {trade.peSymbol}</td>
                  <td className="p-2.5 text-right">{formatPrice(trade.entryAveragePrice)}</td><td className="p-2.5 text-right">{formatPrice(trade.currentPrice)}</td>
                  <td className="p-2.5">{trade.status}{trade.exitReason ? ` · ${trade.exitReason}` : ''}</td><td className="p-2.5 text-right">Broker managed</td><td className="p-2.5 text-amber-300">{trade.error || 'Server exits active'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="space-y-3 rounded-xl border border-cyan-500/20 bg-slate-950/70 p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h4 className="text-sm font-bold text-white">Historical backtest · actual ATM PE</h4>
            <p className="mt-1 max-w-3xl text-[11px] text-slate-400">
              Replays the archived F&amp;O universe and historical PE candles. Requires complete date-stamped ScripMaster snapshots and persisted NSE/NFO data in OCI; missing sessions are reported, not estimated.
            </p>
          </div>
          {backtestResult?.trades.length ? (
            <button type="button" onClick={downloadBacktestCsv} className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800">
              Download CSV
            </button>
          ) : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <label className="text-[11px] text-slate-400">
            From date
            <input
              type="date"
              value={backtestStartDate}
              max={addIsoDateDays(getIstDateString(), -1)}
              disabled={backtestLoading}
              onChange={event => setBacktestStartDate(event.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
            />
          </label>
          <label className="text-[11px] text-slate-400">
            To date
            <input
              type="date"
              value={backtestEndDate}
              max={addIsoDateDays(getIstDateString(), -1)}
              disabled={backtestLoading}
              onChange={event => setBacktestEndDate(event.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
            />
          </label>
          <button
            type="button"
            onClick={runHistoricalBacktest}
            disabled={!sessionToken || backtestLoading || !backtestStartDate || !backtestEndDate}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-cyan-600 px-4 py-2 text-xs font-bold text-white hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${backtestLoading ? 'animate-spin' : ''}`} />
            {backtestLoading ? 'Running replay…' : 'Run backtest'}
          </button>
        </div>
        <p className="text-[10px] text-slate-500">
          Uses the current {holdMinutes}-minute hold limit, {hardExitTime} IST hard exit, and +{LIVE_PE_PROFIT_TARGET_PCT}% PE target. Maximum range: 31 calendar days; gross estimates exclude brokerage, taxes, spread, and slippage.
        </p>
        {backtestLoading && <p role="status" className="text-xs text-cyan-200">Reading archived snapshots and candles for each session. This can take a little while.</p>}
        {backtestError && <p role="alert" className="flex items-start gap-1.5 text-xs text-rose-300"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{backtestError}</p>}

        {backtestResult && (
          <div className="space-y-3 border-t border-slate-800 pt-3">
            <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-lg bg-slate-900 p-2"><div className="text-[10px] text-slate-500">Trades</div><strong className="text-sm text-white">{backtestResult.summary.trades}</strong></div>
              <div className="rounded-lg bg-slate-900 p-2"><div className="text-[10px] text-slate-500">Wins / losses</div><strong className="text-sm text-white">{backtestResult.summary.wins} / {backtestResult.summary.losses}</strong></div>
              <div className="rounded-lg bg-slate-900 p-2"><div className="text-[10px] text-slate-500">Win rate</div><strong className="text-sm text-white">{backtestResult.summary.winRatePct.toFixed(2)}%</strong></div>
              <div className="rounded-lg bg-slate-900 p-2"><div className="text-[10px] text-slate-500">Gross one-lot P&amp;L</div><strong className={`text-sm ${backtestResult.summary.totalPnl >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{formatBacktestPnl(backtestResult.summary.totalPnl)}</strong></div>
              <div className="rounded-lg bg-slate-900 p-2"><div className="text-[10px] text-slate-500">Avg. PE return</div><strong className="text-sm text-white">{backtestResult.summary.averageReturnPct.toFixed(2)}%</strong></div>
              <div className="rounded-lg bg-slate-900 p-2"><div className="text-[10px] text-slate-500">Untestable days</div><strong className="text-sm text-amber-200">{backtestResult.summary.untestableSessions} / {backtestResult.summary.sessionsRequested}</strong></div>
            </div>

            <p className="text-[10px] text-slate-400">{backtestResult.dataNotice}</p>
            {backtestResult.trades.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-slate-800">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-900 text-slate-500"><tr><th className="p-2">Date</th><th className="p-2">Stock / PE</th><th className="p-2">Signal</th><th className="p-2 text-right">Entry</th><th className="p-2 text-right">Exit</th><th className="p-2">Reason</th><th className="p-2 text-right">P&amp;L</th><th className="p-2 text-right">Return</th></tr></thead>
                  <tbody className="divide-y divide-slate-800 font-mono">
                    {backtestResult.trades.map(trade => (
                      <tr key={`${trade.date}-${trade.peSymbol}`}>
                        <td className="p-2 text-slate-400">{trade.date}</td>
                        <td className="p-2 font-sans text-slate-200">{trade.symbol} · {trade.peSymbol}</td>
                        <td className="p-2">{trade.signalTime} · #{trade.rank} ({trade.gapPct.toFixed(2)}%)</td>
                        <td className="p-2 text-right">{trade.entryTime} · {formatPrice(trade.entryPrice)}</td>
                        <td className="p-2 text-right">{trade.exitTime} · {formatPrice(trade.exitPrice)}</td>
                        <td className="p-2">{trade.exitReason === 'PROFIT_TARGET' ? '10% target' : 'Time exit'}</td>
                        <td className={`p-2 text-right ${trade.pnl >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{formatBacktestPnl(trade.pnl)}</td>
                        <td className="p-2 text-right">{trade.returnPct.toFixed(2)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <details className="rounded-lg border border-slate-800 bg-slate-900/50 p-2 text-[11px] text-slate-300">
              <summary className="cursor-pointer">Session diagnostics ({backtestResult.days.length} weekdays)</summary>
              <div className="mt-2 max-h-72 overflow-auto">
                {backtestResult.days.map(day => (
                  <div key={day.date} className="border-t border-slate-800 py-2 first:border-0">
                    <strong className={day.status === 'UNTESTABLE' ? 'text-amber-200' : day.status === 'TRADE' ? 'text-emerald-300' : 'text-slate-200'}>{day.date} · {day.status}</strong>
                    <span className="ml-2 text-slate-400">{day.reason}</span>
                    {day.omittedSymbols?.length ? <div className="mt-1 text-slate-500">{day.omittedSymbols.slice(0, 8).join(' · ')}{day.omittedSymbols.length > 8 ? ` · +${day.omittedSymbols.length - 8} more` : ''}</div> : null}
                  </div>
                ))}
              </div>
            </details>
          </div>
        )}
      </div>

      <p className="text-[10px] text-slate-500">
        Exit rule: PE premium +{LIVE_PE_PROFIT_TARGET_PCT}% or the earlier of the separate {holdMinutes}-minute hold limit and {hardExitTime} IST hard exit. Live orders are off by default and require explicit arming plus the existing server-side validation gates.
      </p>
    </section>
  );
}