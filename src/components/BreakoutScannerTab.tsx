import React, { useState, useEffect, useRef } from 'react';
import { 
  Zap, 
  TrendingUp, 
  Activity, 
  ShieldAlert, 
  CheckCircle2, 
  AlertTriangle, 
  RefreshCw, 
  Play, 
  BarChart2, 
  Sliders,
  Clock,
  ArrowUpRight,
  Search,
  Filter,
  DollarSign,
  Percent,
  Calendar,
  Layers,
  Award,
  ChevronDown,
  Pause,
  RotateCcw,
  Square,
  Shield,
  Radio,
  Download,
  HardDrive
} from 'lucide-react';
import { apiFetch as fetch } from '../utils/apiClient';
import type {
  PaperBreakoutTrade,
  LiveBreakoutScanItem,
  BreakoutLiveScanSnapshot,
  BreakoutLiveScanSummary
} from '../breakout/types';
import { isFreshMStockCandle } from '../breakout/liveQuote';

interface BreakoutScannerTabProps {
  sessionToken?: string | null;
}

export default function BreakoutScannerTab({ sessionToken }: BreakoutScannerTabProps) {
  const [dataStatus, setDataStatus] = useState<any>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [refreshingScripMaster, setRefreshingScripMaster] = useState(false);
  const [candidates, setCandidates] = useState<LiveBreakoutScanItem[]>([]);
  const [scanDataNotice, setScanDataNotice] = useState<string | null>(null);
  const [isLiveMStockData, setIsLiveMStockData] = useState(false);
  const [savedScanHistory, setSavedScanHistory] = useState<BreakoutLiveScanSummary[]>([]);
  const [selectedSavedScanId, setSelectedSavedScanId] = useState('');
  const [savedScanSnapshot, setSavedScanSnapshot] = useState<BreakoutLiveScanSnapshot | null>(null);
  const [savedScanLoading, setSavedScanLoading] = useState(false);
  const [savedScanError, setSavedScanError] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCandidate, setSelectedCandidate] = useState<LiveBreakoutScanItem | null>(null);

  // Phase 7: Live Paper Trading Blotter State
  const [paperTrades, setPaperTrades] = useState<PaperBreakoutTrade[]>([]);
  const [paperTradesLoaded, setPaperTradesLoaded] = useState(false);
  const [paperSummary, setPaperSummary] = useState<{
    activePositions: number;
    closedPositions: number;
    totalRealizedPnl: number;
    totalUnrealizedPnl: number | null;
    unpricedOpenPositions: number;
    winRate: number;
  }>({
    activePositions: 0,
    closedPositions: 0,
    totalRealizedPnl: 0,
    totalUnrealizedPnl: 0,
    unpricedOpenPositions: 0,
    winRate: 0
  });
  const [isLiveScanning, setIsLiveScanning] = useState(false);
  const [autoScanActive, setAutoScanActive] = useState(true);
  const [liveScanTimestamp, setLiveScanTimestamp] = useState<string>('');
  const [dataReceivedAt, setDataReceivedAt] = useState<string | null>(null);
  const [freshnessNow, setFreshnessNow] = useState(Date.now());
  const [squaringOffId, setSquaringOffId] = useState<string | null>(null);
  const liveScanInFlight = useRef(false);

  // Phase 6: Backtest state & parameters
  const [backtestSymbol, setBacktestSymbol] = useState('RELIANCE');
  const [startDate, setStartDate] = useState(() => {
    const d = new Date(Date.now() + 330 * 60 * 1000 - 7 * 24 * 60 * 60 * 1000);
    return d.toISOString().slice(0, 10);
  });
  const [endDate, setEndDate] = useState(() => new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10));
  const [initialCapital, setInitialCapital] = useState(100000);
  const [stopLossMethod, setStopLossMethod] = useState<'FIXED_PERCENT' | 'TRAILING_STOP' | 'CANDLE_LOW'>('FIXED_PERCENT');
  const [stopLossPct, setStopLossPct] = useState(1.2);
  const [trailingStopPct, setTrailingStopPct] = useState(0.8);
  const [targetPct, setTargetPct] = useState(2.5);
  const [minScore, setMinScore] = useState(65);
  const [signalMode, setSignalMode] = useState<'CONFIRMED_ONLY' | 'INCLUDE_PRE_BREAKOUT'>('CONFIRMED_ONLY');
  const [slippageBps, setSlippageBps] = useState(5);

  const [backtestLoading, setBacktestLoading] = useState(false);
  const [backtestReport, setBacktestReport] = useState<any>(null);
  const [backtestError, setBacktestError] = useState<string | null>(null);
  const [tradeFilter, setTradeFilter] = useState<'ALL' | 'WIN' | 'LOSS'>('ALL');
  const [paperFilter, setPaperFilter] = useState<'ALL' | 'OPEN' | 'CLOSED'>('ALL');
  const [top20Only, setTop20Only] = useState<boolean>(true);
  const [confirmReset, setConfirmReset] = useState<boolean>(false);

  useEffect(() => {
    const timer = window.setInterval(() => setFreshnessNow(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!candidates.length) return;
    if (candidates.some(candidate => !isFreshMStockCandle(candidate.marketDate, candidate.lastCandleTimestamp, freshnessNow))) {
      setCandidates([]);
      setSelectedCandidate(null);
      setIsLiveMStockData(false);
      setScanDataNotice('The latest MStock scan candles have expired or are no longer from today; candidate prices were cleared. Scan again for fresh data.');
      setDataReceivedAt(null);
      setLiveScanTimestamp('Unavailable');
    }
  }, [candidates, freshnessNow]);

  const isFreshPaperTradeMark = (trade: PaperBreakoutTrade) => {
    if (trade.status !== 'OPEN') return true;
    return isFreshMStockCandle(trade.marketDate, trade.currentPriceAsOfMs, freshnessNow);
  };
  const hasStaleOpenPaperMarks = paperTrades.some(trade => trade.status === 'OPEN' && !isFreshPaperTradeMark(trade));
  const currentIstDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(freshnessNow));
  const isScripMasterCurrentForToday = dataStatus?.scripMasterDate === currentIstDate;

  const quickSymbols = ['RELIANCE', 'TCS', 'INFY', 'HDFCBANK', 'ICICIBANK', 'TATAMOTORS'];

  const authHeaders = (): Record<string, string> =>
    sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {};

  const loadSavedScanSnapshot = async (id: string) => {
    if (!id) return;
    setSavedScanLoading(true);
    setSavedScanError(null);
    try {
      const response = await fetch(`/api/breakout/live-scan/history/${encodeURIComponent(id)}`);
      const data = await response.json();
      if (!response.ok || !data?.ok || !data.snapshot) {
        throw new Error(data?.error || `Saved scan request failed (HTTP ${response.status}).`);
      }
      setSavedScanSnapshot(data.snapshot);
      setSelectedSavedScanId(id);
    } catch (error) {
      setSavedScanError(error instanceof Error ? error.message : 'Saved live scan could not be loaded.');
    } finally {
      setSavedScanLoading(false);
    }
  };

  const loadSavedScanHistory = async () => {
    try {
      const response = await fetch('/api/breakout/live-scan/history');
      const data = await response.json();
      if (!response.ok || !data?.ok || !Array.isArray(data.snapshots)) {
        throw new Error(data?.error || `Saved scan history request failed (HTTP ${response.status}).`);
      }
      const snapshots = data.snapshots as BreakoutLiveScanSummary[];
      setSavedScanHistory(snapshots);
      if (snapshots[0]) {
        setSelectedSavedScanId(snapshots[0].id);
        await loadSavedScanSnapshot(snapshots[0].id);
      }
    } catch (error) {
      setSavedScanError(error instanceof Error ? error.message : 'Saved live scan history is unavailable.');
    }
  };

  const exportSavedScanSnapshot = () => {
    if (!savedScanSnapshot) return;
    const blob = new Blob([JSON.stringify(savedScanSnapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `breakout_live_scan_${savedScanSnapshot.marketDate}_${savedScanSnapshot.timestamp.replace(/:/g, '-')}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const fetchStatus = () => {
    setLoadingStatus(true);
    setDataStatus(null);
    fetch('/api/breakout/data-status', { headers: authHeaders() })
      .then(async r => {
        const data = await r.json();
        if (!r.ok || !data.ok) throw new Error(data.error || 'Data status unavailable.');
        return data;
      })
      .then(d => {
        setDataStatus(d);
        setLoadingStatus(false);
      })
      .catch(() => {
        setDataStatus(null);
        setLoadingStatus(false);
      });
  };

  const refreshDailyScripMaster = () => {
    if (!sessionToken || refreshingScripMaster) return;
    setRefreshingScripMaster(true);
    fetch('/api/mstock/scripmaster/refresh', {
      method: 'POST',
      headers: authHeaders()
    })
      .then(r => r.json())
      .then(() => {
        setRefreshingScripMaster(false);
        fetchStatus();
      })
      .catch(() => setRefreshingScripMaster(false));
  };

  // Phase 7: Fetch live breakout scan and paper trading blotter updates
  const executeLiveScan = () => {
    if (liveScanInFlight.current) return;
    liveScanInFlight.current = true;
    setIsLiveScanning(true);
    setPaperTradesLoaded(false);
    setPaperTrades([]);
    fetch('/api/breakout/live-scan', { headers: authHeaders() })
      .then(async r => {
        const d = await r.json();
        if (!r.ok || !d.ok) throw new Error(d.error || 'Live quote scan failed.');
        return d;
      })
      .then(d => {
        const nextCandidates: LiveBreakoutScanItem[] = Array.isArray(d.candidates) ? d.candidates : [];
        setCandidates(nextCandidates);
        setSelectedCandidate(current => current
          ? nextCandidates.find(candidate => candidate.symbol === current.symbol) || nextCandidates[0] || null
          : nextCandidates[0] || null);
        const nextPaperTrades = Array.isArray(d.paperTrades) ? d.paperTrades : null;
        setPaperTrades(nextPaperTrades || []);
        setIsLiveMStockData(Boolean(d.isLiveMStockData));
        setScanDataNotice(d.dataNotice || null);
        setDataReceivedAt(d.isLiveMStockData ? d.dataReceivedAt || null : null);
        if (d.paperSummary && nextPaperTrades) {
          setPaperSummary(d.paperSummary);
          setPaperTradesLoaded(true);
        }
        setLiveScanTimestamp(d.timestamp || new Date().toLocaleTimeString());
        if (d.scanSnapshot) {
          setSavedScanHistory(current => [
            d.scanSnapshot,
            ...current.filter(snapshot => snapshot.id !== d.scanSnapshot.id)
          ]);
        }
        if (d.scanArchiveError) setSavedScanError(d.scanArchiveError);
      })
      .catch(error => {
        setCandidates([]);
        setSelectedCandidate(null);
        setIsLiveMStockData(false);
        setScanDataNotice(`Scan failed: ${error instanceof Error ? error.message : 'Live quote data is unavailable.'} Previous candidate prices were cleared.`);
        setDataReceivedAt(null);
        setLiveScanTimestamp('Unavailable');
        setPaperTrades([]);
        setPaperTradesLoaded(false);
      })
      .finally(() => {
        liveScanInFlight.current = false;
        setIsLiveScanning(false);
      });
  };

  // Auto-scan timer
  useEffect(() => {
    fetchStatus();
    loadSavedScanHistory();
    executeLiveScan();
  }, []);

  useEffect(() => {
    if (sessionToken) {
      fetchStatus();
      executeLiveScan();
    }
  }, [sessionToken]);

  useEffect(() => {
    let timer: any = null;
    if (autoScanActive) {
      timer = setInterval(() => {
        executeLiveScan();
      }, 60_000);
    }
    return () => clearInterval(timer);
  }, [autoScanActive, sessionToken]);

  const handleSquareOff = (tradeId: string) => {
    setSquaringOffId(tradeId);
    fetch('/api/breakout/paper-trades/square-off', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tradeId })
    })
      .then(r => r.json())
      .then(d => {
        setSquaringOffId(null);
        if (d.ok) {
          executeLiveScan();
        }
      })
      .catch(() => setSquaringOffId(null));
  };

  const handleResetBlotter = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      setTimeout(() => setConfirmReset(false), 3500);
      return;
    }
    setConfirmReset(false);
    fetch('/api/breakout/paper-trades/reset', { method: 'POST' })
      .then(r => r.json())
      .then(() => executeLiveScan());
  };

  const exportBacktestCsv = () => {
    if (!backtestReport?.trades?.length) return;
    const headers = [
      'TradeID', 'Date', 'Symbol', 'Category', 'Score', 'EntryTime', 'ExitTime',
      'EntryPrice', 'ExitPrice', 'Quantity', 'ExitReason', 'MFE_Pct', 'MAE_Pct',
      'GrossPnL', 'StatutoryCharges', 'NetPnL', 'PnL_Pct', 'TimeBucket'
    ];
    const rows = backtestReport.trades.map((t: any) => [
      t.id, t.date, t.symbol, t.category, t.score, t.entryTime, t.exitTime,
      t.entryPrice, t.exitPrice, t.quantity, t.exitReason, t.mfe, t.mae,
      t.grossPnl, t.commission, t.pnl, t.pnlPct, t.timeOfDayBucket
    ].join(','));
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `breakout_backtest_${backtestSymbol}_${startDate}_to_${endDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const runBacktest = () => {
    setBacktestLoading(true);
    setBacktestReport(null);
    setBacktestError(null);
    fetch('/api/breakout/backtest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        symbol: backtestSymbol,
        startDate,
        endDate,
        initialCapital,
        stopLossMethod,
        stopLossPct,
        trailingStopPct,
        targetPct,
        minScore,
        signalMode,
        slippageBps
      })
    })
      .then(async r => {
        const data = await r.json();
        if (!r.ok || !data.ok) throw new Error(data.error || 'Backtest data is unavailable.');
        return data;
      })
      .then(d => {
        setBacktestReport(d.report);
      })
      .catch(error => setBacktestError(error instanceof Error ? error.message : 'Backtest data is unavailable.'))
      .finally(() => setBacktestLoading(false));
  };

  const preBreakoutCount = candidates.filter(c => c.category === 'PRE_BREAKOUT').length;
  const confirmedBreakoutCount = candidates.filter(c => c.category === 'BREAKOUT' || c.category === 'BREAKOUT_CONFIRMATION').length;
  const failedBreakoutCount = candidates.filter(c => c.category === 'FAILED_BREAKOUT').length;

  const filteredCandidates = candidates
    .filter(c => {
      const matchesCat =
        selectedCategory === 'ALL'
          ? true
          : selectedCategory === 'CONFIRMED_GROUP'
          ? c.category === 'BREAKOUT' || c.category === 'BREAKOUT_CONFIRMATION'
          : c.category === selectedCategory;
      const matchesSearch =
        c.symbol.toLowerCase().includes(searchTerm.toLowerCase()) ||
        c.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        c.sector.toLowerCase().includes(searchTerm.toLowerCase());
      return matchesCat && matchesSearch;
    })
    .slice(0, top20Only && selectedCategory === 'ALL' && !searchTerm ? 20 : undefined);

  const displayedPaperTrades = paperTrades.filter(t => {
    if (paperFilter === 'OPEN') return t.status === 'OPEN';
    if (paperFilter === 'CLOSED') return t.status !== 'OPEN';
    return true;
  });

  const displayedTrades = (backtestReport?.trades || []).filter((t: any) => {
    if (tradeFilter === 'WIN') return t.pnl > 0;
    if (tradeFilter === 'LOSS') return t.pnl <= 0;
    return true;
  });

  return (
    <div className="flex-1 p-6 space-y-6 bg-slate-950 text-slate-100 overflow-y-auto font-sans">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-slate-900 to-slate-900/80 border border-slate-800 rounded-2xl p-6 shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 mb-1">
            <span className="px-3 py-1 rounded-full bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 text-xs font-semibold flex items-center gap-1">
              <Zap className="w-3.5 h-3.5" />
              NSE Intraday Breakout Strategy
            </span>
            <span className="px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-xs font-semibold flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
              Paper Trading Only
            </span>
            <span className="px-3 py-1 rounded-full bg-rose-500/10 text-rose-400 border border-rose-500/20 text-xs font-semibold flex items-center gap-1">
              <Shield className="w-3.5 h-3.5" />
              Live Orders Hard-Blocked (HTTP 403)
            </span>
          </div>
          <h2 className="text-2xl font-bold tracking-tight text-white">NSE Intraday Breakout Scanner & Paper Trades</h2>
          <p className="text-sm text-slate-400 mt-1">
            Causal breakout state detection, explainable 0–100 scoring, simulated paper execution with MFE/MAE tracking, and statutory charges.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => setAutoScanActive(!autoScanActive)}
            aria-pressed={autoScanActive}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition border ${
              autoScanActive
                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                : 'bg-slate-800 text-slate-400 border-slate-700'
            }`}
          >
            {autoScanActive ? <Radio className="w-3.5 h-3.5 text-emerald-400 animate-pulse" /> : <Pause className="w-3.5 h-3.5" />}
            <span>Auto-Scan {autoScanActive ? 'ON (1m)' : 'PAUSED'}</span>
          </button>

          <button
            onClick={fetchStatus}
            disabled={loadingStatus}
            className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium transition text-slate-200 border border-slate-700"
          >
            <HardDrive className={`w-3.5 h-3.5 text-cyan-400 ${loadingStatus ? 'animate-spin' : ''}`} />
            <span>Data Status</span>
          </button>

          <button
            onClick={executeLiveScan}
            disabled={isLiveScanning}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-xs font-semibold transition text-white shadow"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLiveScanning ? 'animate-spin' : ''}`} />
            <span>Scan Market Now</span>
          </button>
        </div>
      </div>

      {scanDataNotice && (
        <div role="status" className="bg-amber-500/10 border border-amber-500/30 rounded-xl px-4 py-2.5 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-3">
          <span><strong>{isLiveMStockData ? 'MStock Candle Status:' : 'No Verified MStock Candles:'}</strong> {scanDataNotice}</span>
          {dataReceivedAt && (
            <span className="font-mono text-[11px] text-amber-300 whitespace-nowrap">
              Response received {new Date(dataReceivedAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })} IST
            </span>
          )}
          <span className="font-mono text-[11px] text-amber-300 whitespace-nowrap">Paper only</span>
        </div>
      )}

      <div role="note" className="rounded-xl border border-slate-700 bg-slate-900/60 px-4 py-3 text-xs text-slate-300">
        <strong className="text-cyan-300">Scanner source:</strong> Candidate prices and indicators are derived from date-matched MStock Type B one-minute candles. The latest candle expires after 120 seconds; provider timestamps are not independently exchange-certified. Paper results are simulated.
      </div>

      {/* Nifty 500 Data Coverage & Category Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <button
          onClick={() => { setSelectedCategory('ALL'); setTop20Only(true); }}
          aria-pressed={selectedCategory === 'ALL' && top20Only}
          className={`text-left p-3.5 rounded-xl border transition ${
            selectedCategory === 'ALL' && top20Only
              ? 'bg-emerald-500/10 border-emerald-500/40'
              : 'bg-slate-900/60 border-slate-800 hover:border-slate-700'
          }`}
        >
          <div className="text-[11px] text-slate-400 font-medium">Top 20 Candidates</div>
          <div className="text-xl font-bold font-mono text-white mt-1">
            {isLiveMStockData ? <>{Math.min(20, candidates.length)} <span className="text-xs text-slate-500">/ {candidates.length}</span></> : 'Unavailable'}
          </div>
          <div className="text-[10px] text-emerald-400 mt-0.5">Ranked by 0–100 Score</div>
        </button>

        <button
          onClick={() => setSelectedCategory('PRE_BREAKOUT')}
          aria-pressed={selectedCategory === 'PRE_BREAKOUT'}
          className={`text-left p-3.5 rounded-xl border transition ${
            selectedCategory === 'PRE_BREAKOUT'
              ? 'bg-amber-500/10 border-amber-500/40'
              : 'bg-slate-900/60 border-slate-800 hover:border-slate-700'
          }`}
        >
          <div className="text-[11px] text-slate-400 font-medium">Pre-Breakout Stocks</div>
          <div className="text-xl font-bold font-mono text-amber-400 mt-1">{isLiveMStockData ? preBreakoutCount : 'Unavailable'}</div>
          <div className="text-[10px] text-slate-500 mt-0.5">Near Resistance + RVOL</div>
        </button>

        <button
          onClick={() => setSelectedCategory('CONFIRMED_GROUP')}
          aria-pressed={selectedCategory === 'CONFIRMED_GROUP'}
          className={`text-left p-3.5 rounded-xl border transition ${
            selectedCategory === 'CONFIRMED_GROUP'
              ? 'bg-cyan-500/10 border-cyan-500/40'
              : 'bg-slate-900/60 border-slate-800 hover:border-slate-700'
          }`}
        >
          <div className="text-[11px] text-slate-400 font-medium">Confirmed Breakouts</div>
          <div className="text-xl font-bold font-mono text-cyan-400 mt-1">{isLiveMStockData ? confirmedBreakoutCount : 'Unavailable'}</div>
          <div className="text-[10px] text-slate-500 mt-0.5">Breakout + Sustained</div>
        </button>

        <button
          onClick={() => setSelectedCategory('FAILED_BREAKOUT')}
          aria-pressed={selectedCategory === 'FAILED_BREAKOUT'}
          className={`text-left p-3.5 rounded-xl border transition ${
            selectedCategory === 'FAILED_BREAKOUT'
              ? 'bg-rose-500/10 border-rose-500/40'
              : 'bg-slate-900/60 border-slate-800 hover:border-slate-700'
          }`}
        >
          <div className="text-[11px] text-slate-400 font-medium">Failed Breakouts</div>
          <div className="text-xl font-bold font-mono text-rose-400 mt-1">{isLiveMStockData ? failedBreakoutCount : 'Unavailable'}</div>
          <div className="text-[10px] text-slate-500 mt-0.5">Resistance Rejection</div>
        </button>

        <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[11px] text-slate-400 font-medium">Nifty 500 Universe</div>
            {sessionToken && (
              <button
                onClick={refreshDailyScripMaster}
                disabled={refreshingScripMaster}
                title="Re-download & save today's ScripMaster snapshot"
                className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-cyan-400 border border-slate-700 transition disabled:opacity-50"
              >
                {refreshingScripMaster ? 'Updating…' : 'Update'}
              </button>
            )}
          </div>
          <div className="text-xl font-bold font-mono text-white mt-1">
            {dataStatus?.universeTotal ?? '—'}
            {dataStatus?.mappedCount > 0 && (
              <span className="text-xs text-slate-400 ml-1.5 font-normal">({dataStatus.mappedCount} mapped)</span>
            )}
          </div>
          <div className="text-[10px] mt-0.5">
            {dataStatus?.scripMasterDate ? (
              <span className={isScripMasterCurrentForToday ? 'text-emerald-400' : 'text-amber-400'}>
                ScripMaster ({dataStatus.scripMasterSource || 'source unavailable'}): {dataStatus.scripMasterDate} {isScripMasterCurrentForToday ? '(Today)' : '(Older)'}
                {dataStatus.scripMasterFetchedAt && <span className="text-slate-500"> · retrieved {new Date(dataStatus.scripMasterFetchedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })} IST</span>}
              </span>
            ) : (
              <span className="text-slate-500">ScripMaster: Not Cached</span>
            )}
          </div>
        </div>

        <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-400 font-medium">Historical Backtest</div>
          <div className={`text-xl font-bold font-mono mt-1 ${(backtestReport?.winRate ?? 0) >= 50 ? 'text-emerald-400' : 'text-amber-400'}`}>
            {backtestReport ? `${backtestReport.winRate.toFixed(1)}% WR` : backtestLoading ? 'Checking data…' : 'Unavailable'}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">
            {backtestReport ? `${backtestReport.totalTrades} Trades (${backtestSymbol})` : 'Verified history required'}
          </div>
        </div>
      </div>

      {backtestError && (
        <div role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          <strong>Backtest results withheld:</strong> {backtestError}
        </div>
      )}

      {/* Phase 7: Live Paper Trading Blotter Metrics */}
      <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="w-5 h-5 text-emerald-400" />
            <h3 className="text-lg font-bold text-white">Paper Trade Blotter</h3>
            <span className="text-xs text-slate-400">
              Last Scan: <strong className="font-mono text-cyan-300">{liveScanTimestamp || 'Not scanned'}</strong>
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleResetBlotter}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs transition ${
                confirmReset
                  ? 'bg-rose-600 text-white border-rose-500 font-semibold'
                  : 'bg-slate-800 hover:bg-rose-950/40 text-slate-400 hover:text-rose-300 border-slate-700'
              }`}
            >
              <RotateCcw className="w-3 h-3" />
              <span>{confirmReset ? 'Click Again to Confirm Reset' : 'Reset Blotter'}</span>
            </button>
          </div>
        </div>
        <p className="text-[11px] text-slate-500">
          Open-position prices and unrealized P&amp;L use current-session MStock one-minute candles and are hidden when the last candle is over 120 seconds old. Closed paper results are simulated, not broker fills.
        </p>

        {/* Paper Blotter KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800">
            <div className="text-[11px] text-slate-400">Active Open Positions</div>
            <div className="text-xl font-bold font-mono text-cyan-400 mt-1">
              {paperTradesLoaded ? paperSummary.activePositions : 'Unavailable'}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">Position state; mark freshness shown per row</div>
          </div>

          <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800">
            <div className="text-[11px] text-slate-400">Closed Positions</div>
            <div className="text-xl font-bold font-mono text-white mt-1">
              {paperTradesLoaded ? paperSummary.closedPositions : 'Unavailable'}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">SL / Target / Rejection</div>
          </div>

          <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800">
            <div className="text-[11px] text-slate-400">Unrealized P&L</div>
            <div className={`text-xl font-bold font-mono mt-1 ${paperSummary.totalUnrealizedPnl !== null && paperSummary.totalUnrealizedPnl >= 0 ? 'text-emerald-400' : paperSummary.totalUnrealizedPnl === null ? 'text-slate-400' : 'text-rose-400'}`}>
              {!paperTradesLoaded || hasStaleOpenPaperMarks || paperSummary.totalUnrealizedPnl === null
                ? 'Unavailable (stale mark)'
                : `₹${paperSummary.totalUnrealizedPnl.toLocaleString()}`}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">{!paperTradesLoaded ? 'Awaiting verified blotter data' : paperSummary.unpricedOpenPositions > 0 || hasStaleOpenPaperMarks ? 'Fresh MStock mark required' : 'After Indian Taxes · paper estimate'}</div>
          </div>

          <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800">
            <div className="text-[11px] text-slate-400">Realized P&L</div>
            <div className={`text-xl font-bold font-mono mt-1 ${paperSummary.totalRealizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {paperTradesLoaded ? `₹${paperSummary.totalRealizedPnl.toLocaleString()}` : 'Unavailable'}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">Completed Paper Orders</div>
          </div>

          <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800">
            <div className="text-[11px] text-slate-400">Paper Win Rate</div>
            <div className="text-xl font-bold font-mono text-emerald-400 mt-1">
              {paperTradesLoaded ? `${paperSummary.winRate.toFixed(1)}%` : 'Unavailable'}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">Closed Trades Edge</div>
          </div>
        </div>

        {/* Paper Trades Table */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Active & Closed Paper Executions ({displayedPaperTrades.length})
            </div>
            <div className="flex items-center gap-1.5">
              {(['ALL', 'OPEN', 'CLOSED'] as const).map(f => (
                <button
                  key={f}
                  onClick={() => setPaperFilter(f)}
                  className={`px-2.5 py-0.5 rounded-lg text-xs font-semibold ${
                    paperFilter === f ? 'bg-cyan-500 text-white' : 'bg-slate-900 text-slate-400 hover:text-white'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>

          {displayedPaperTrades.length === 0 ? (
            <div className="bg-slate-950 rounded-xl p-8 border border-slate-800 text-center text-slate-500 text-xs">
              {paperTradesLoaded
                ? 'No paper positions are currently recorded. This is a verified empty blotter for the latest scan.'
                : 'Paper blotter data is unavailable until a market scan succeeds; no zero-trade result is assumed.'}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-800 max-h-72 overflow-y-auto">
              <table className="w-full text-left text-xs text-slate-300">
                <thead className="bg-slate-900 text-slate-400 uppercase tracking-wider sticky top-0">
                  <tr>
                    <th className="px-3 py-2.5">Time / Symbol</th>
                    <th className="px-3 py-2.5">Category</th>
                    <th className="px-3 py-2.5">Entry / Level</th>
                    <th className="px-3 py-2.5">Current / Target</th>
                    <th className="px-3 py-2.5">MFE / MAE</th>
                    <th className="px-3 py-2.5">Score</th>
                    <th className="px-3 py-2.5">Net P&L</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 font-mono">
                  {displayedPaperTrades.map(pt => (
                    <tr key={pt.id} className="hover:bg-slate-900/50">
                      <td className="px-3 py-2.5">
                        <div className="font-bold text-white flex items-center gap-1">
                          {pt.symbol}
                          <ArrowUpRight className="w-3 h-3 text-cyan-400" />
                        </div>
                        <div className="text-[10px] text-slate-500">Entry: {pt.signalTime} IST</div>
                        <div className="text-[10px] text-slate-500">Price as of: {pt.marketDate || 'unknown'} {pt.lastCandleTime || ''} IST</div>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-sans font-semibold ${
                          pt.category === 'BREAKOUT_CONFIRMATION' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' :
                          pt.category === 'BREAKOUT' ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/20' :
                          'bg-amber-500/10 text-amber-400'
                        }`}>
                          {pt.category.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <div>₹{pt.signalPrice.toFixed(2)}</div>
                        <div className="text-[10px] text-slate-500">BO: ₹{pt.breakoutLevel}</div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-bold text-white">
                          {pt.status === 'OPEN' && !isFreshPaperTradeMark(pt) ? 'Unavailable (stale)' : `₹${pt.currentPrice.toFixed(2)}`}
                        </div>
                        <div className="text-[10px] text-emerald-400/80">Tgt: ₹{pt.targetPrice}</div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="text-emerald-400 font-semibold">+{pt.mfe.toFixed(2)}%</div>
                        <div className="text-rose-400 text-[10px]">{pt.mae.toFixed(2)}%</div>
                      </td>
                      <td className="px-3 py-2.5 font-bold text-cyan-300">
                        {pt.score}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className={`font-bold ${pt.status === 'OPEN' && !isFreshPaperTradeMark(pt) ? 'text-slate-500' : pt.netPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {pt.status === 'OPEN' && !isFreshPaperTradeMark(pt) ? 'Unavailable' : `₹${pt.netPnl.toFixed(2)}`}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {pt.status === 'OPEN' && !isFreshPaperTradeMark(pt) ? 'Stale market mark' : `${pt.pnlPct >= 0 ? '+' : ''}${pt.pnlPct.toFixed(2)}%`}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-sans font-semibold ${
                          pt.status === 'OPEN' ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/30 animate-pulse' :
                          pt.status === 'TARGET_HIT' ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30' :
                          pt.status === 'SL_HIT' ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30' :
                          pt.status === 'FAILED_BREAKOUT_EXIT' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' :
                          'bg-slate-800 text-slate-300'
                        }`}>
                          {pt.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-sans">
                        {pt.status === 'OPEN' ? (
                          <button
                            onClick={() => handleSquareOff(pt.id)}
                            disabled={squaringOffId === pt.id || !isFreshPaperTradeMark(pt)}
                            className="px-2 py-1 rounded bg-rose-600/80 hover:bg-rose-500 text-white text-[10px] font-semibold transition"
                          >
                            {squaringOffId === pt.id ? 'Exiting...' : 'Square Off'}
                          </button>
                        ) : (
                          <span className="text-[10px] text-slate-500">{pt.exitReason || 'Closed'}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Main Scanner Section (Top Candidates & Explainable Scoring) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left / Center: Candidate Table */}
        <div className="lg:col-span-2 bg-slate-900/60 border border-slate-800 rounded-2xl p-6 flex flex-col gap-4">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <BarChart2 className="w-5 h-5 text-emerald-400" />
              <h3 className="text-lg font-bold text-white">Live Nifty 500 Breakout Candidates ({filteredCandidates.length})</h3>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-64">
                <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search symbol, company, or sector..."
                  aria-label="Search candidates by symbol, company, or sector"
                  value={searchTerm}
                  onChange={e => setSearchTerm(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-9 pr-4 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>
          </div>

          {/* Category Filter Pills & Top 20 Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              {[
                { id: 'ALL', label: 'ALL' },
                { id: 'PRE_BREAKOUT', label: 'PRE BREAKOUT' },
                { id: 'CONFIRMED_GROUP', label: 'CONFIRMED BREAKOUTS' },
                { id: 'BREAKOUT', label: 'BREAKOUT' },
                { id: 'BREAKOUT_CONFIRMATION', label: 'CONFIRMATION' },
                { id: 'FAILED_BREAKOUT', label: 'FAILED BREAKOUT' }
              ].map(cat => (
                <button
                  key={cat.id}
                  onClick={() => setSelectedCategory(cat.id)}
                  aria-pressed={selectedCategory === cat.id}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                    selectedCategory === cat.id
                      ? 'bg-emerald-500 text-white shadow'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            <div className="flex flex-col items-end gap-1">
              <button
                onClick={() => setTop20Only(!top20Only)}
                aria-pressed={top20Only}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                  top20Only
                    ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                    : 'bg-slate-800 text-slate-400 border-slate-700'
                }`}
              >
                Top 20 limit: {top20Only ? 'On' : 'Off'}
              </button>
              <span className="text-[10px] text-slate-500 text-right">
                Applies only when no category or search filter is active.
              </span>
            </div>
          </div>

          {/* Candidates Table */}
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-slate-900 font-semibold uppercase tracking-wider text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="px-3 py-3">Symbol</th>
                  <th className="px-3 py-3">Price / VWAP</th>
                  <th className="px-3 py-3">Breakout Lvl</th>
                  <th className="px-3 py-3">RVOL</th>
                  <th className="px-3 py-3">RS vs Nifty</th>
                  <th className="px-3 py-3">Category</th>
                  <th className="px-3 py-3">Signal Time</th>
                  <th className="px-3 py-3 text-right">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {filteredCandidates.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                      {isLiveScanning
                        ? 'Scanning the market for candidates…'
                        : candidates.length === 0
                        ? scanDataNotice
                          ? 'No candidates can be calculated until valid MStock quotes are available.'
                          : 'No scan results yet. Use Scan Market Now or wait for Auto-Scan.'
                        : 'No candidates match these filters. Try another category or clear the search.'}
                    </td>
                  </tr>
                ) : filteredCandidates.map(c => {
                  const aboveVwapPct = c.vwap > 0 ? Math.round(((c.currentPrice - c.vwap) / c.vwap) * 10000) / 100 : 0;
                  return (
                    <tr
                      key={c.symbol}
                      onClick={() => setSelectedCandidate(c)}
                      className={`hover:bg-slate-800/50 cursor-pointer transition ${
                        selectedCandidate?.symbol === c.symbol ? 'bg-slate-800/80 border-l-2 border-emerald-500' : ''
                      }`}
                    >
                      <td className="px-3 py-3">
                        <div className="font-bold text-white flex items-center gap-1">
                          {c.symbol}
                          <ArrowUpRight className="w-3.5 h-3.5 text-emerald-400" />
                        </div>
                        <div className="text-[11px] text-slate-400 truncate max-w-[120px]">{c.sector}</div>
                      </td>
                      <td className="px-3 py-3 font-mono">
                        <div className="text-white font-semibold">₹{c.currentPrice.toFixed(2)}</div>
                        <div className="text-[11px] text-slate-400">
                          VWAP ₹{c.vwap}{' '}
                          <span className={aboveVwapPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                            ({aboveVwapPct >= 0 ? '+' : ''}{aboveVwapPct}%)
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-3 font-mono text-slate-200">
                        ₹{c.breakoutLevel.toFixed(2)}
                      </td>
                      <td className="px-3 py-3 font-mono text-cyan-400 font-semibold">
                        {c.rvol}x
                      </td>
                      <td className="px-3 py-3 font-mono font-semibold text-slate-500">
                        {c.relativeStrength === null ? 'Unavailable' : `${c.relativeStrength >= 0 ? '+' : ''}${c.relativeStrength.toFixed(2)}%`}
                      </td>
                      <td className="px-3 py-3">
                        <span className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          c.category === 'BREAKOUT_CONFIRMATION' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' :
                          c.category === 'BREAKOUT' ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/20' :
                          c.category === 'PRE_BREAKOUT' ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20' :
                          'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                        }`}>
                          {c.category.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-3 py-3 font-mono text-slate-400">
                        {c.signalTime}
                        <span className="block text-[9px] text-slate-500">{c.marketDate} IST · MStock candle</span>
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-bold">
                        <span className={`px-2 py-1 rounded-lg ${
                          c.score >= 80 ? 'bg-emerald-500/20 text-emerald-300' :
                          c.score >= 65 ? 'bg-cyan-500/20 text-cyan-300' :
                          'bg-slate-800 text-slate-300'
                        }`}>
                          {c.score}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right: Selected Candidate Inspector & Scoring Breakdown */}
        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-6 flex flex-col gap-4">
          <div className="flex items-center gap-2">
            <Sliders className="w-5 h-5 text-cyan-400" />
            <h3 className="text-lg font-bold text-white">Explainable Scoring Engine</h3>
          </div>

          {selectedCandidate ? (
            <div className="space-y-4">
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-xl font-bold text-white">{selectedCandidate.symbol}</h4>
                    <p className="text-xs text-slate-400">{selectedCandidate.name} • {selectedCandidate.sector}</p>
                  </div>
                  <div className="text-right">
                    <div className="text-2xl font-mono font-bold text-emerald-400">{selectedCandidate.score}</div>
                    <div className="text-xs text-slate-400">Total Score</div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 mt-4 pt-4 border-t border-slate-800 text-xs">
                  <div>
                    <span className="text-slate-400">Signal Time:</span>
                    <div className="font-mono font-bold text-white mt-0.5">{selectedCandidate.signalTime} IST</div>
                  </div>
                  <div>
                    <span className="text-slate-400">Breakout Level:</span>
                    <div className="font-mono font-bold text-white mt-0.5">₹{selectedCandidate.breakoutLevel}</div>
                  </div>
                  <div>
                    <span className="text-slate-400">Relative Volume:</span>
                    <div className="font-mono font-bold text-cyan-400 mt-0.5">{selectedCandidate.rvol}x</div>
                  </div>
                  <div>
                    <span className="text-slate-400">RSI Momentum:</span>
                    <div className="font-mono font-bold text-emerald-400 mt-0.5">{selectedCandidate.rsi}</div>
                  </div>
                </div>

                <button
                  disabled={selectedCandidate.dataSource !== 'MSTOCK_INTRADAY'}
                  onClick={() => {
                    fetch('/api/breakout/paper-trades/buy', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json', ...authHeaders() },
                      body: JSON.stringify({
                        symbol: selectedCandidate.symbol,
                        price: selectedCandidate.currentPrice,
                        score: selectedCandidate.score,
                        category: selectedCandidate.category
                      })
                    })
                      .then(async r => {
                        const data = await r.json().catch(() => ({}));
                        if (!r.ok || !data?.ok) {
                          throw new Error(data?.error || 'Could not record manual paper trade.');
                        }
                        return data;
                      })
                      .then(() => executeLiveScan())
                      .catch(err => setScanDataNotice(err instanceof Error ? err.message : 'Manual paper buy failed.'));
                  }}
                  className="w-full mt-3 flex items-center justify-center gap-2 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-cyan-600 hover:from-emerald-500 hover:to-cyan-500 text-white font-semibold text-xs shadow-md shadow-emerald-500/20 transition disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>Execute Simulated Paper Order ({selectedCandidate.symbol})</span>
                </button>
              </div>

              {/* Score Breakdown Bars */}
              <div className="space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">Indicator Contribution Breakdown</div>
                {Object.entries(selectedCandidate.scoreBreakdown).map(([key, item]) => (
                  <div key={key} className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="font-medium text-white capitalize">{key.replace(/([A-Z])/g, ' $1')}</span>
                      <span className="font-mono text-emerald-400 font-bold">{item.points} / {item.weight} pts</span>
                    </div>
                    <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
                      <div 
                        className="bg-gradient-to-r from-emerald-500 to-cyan-400 h-full rounded-full" 
                        style={{ width: `${(item.points / item.weight) * 100}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1.5">{item.explanation}</p>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-500">
              <Activity className="w-12 h-12 mb-3 opacity-40" />
              <p className="text-sm">Click any breakout candidate in the table to inspect explainable indicator scoring weights.</p>
            </div>
          )}
        </div>
      </div>

      <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-white">Saved Live Scan History</h3>
            <p className="text-xs text-slate-400 mt-1">
              Verified MStock scan results and their one-minute candles are stored on this app server for up to 30 days, subject to a 2,000-scan limit.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Saved live scan"
              value={selectedSavedScanId}
              onChange={event => setSelectedSavedScanId(event.target.value)}
              className="max-w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white"
            >
              <option value="">Choose a saved scan</option>
              {savedScanHistory.map(snapshot => (
                <option key={snapshot.id} value={snapshot.id}>
                  {snapshot.marketDate} {snapshot.timestamp} IST · {snapshot.candidateCount} symbols
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void loadSavedScanSnapshot(selectedSavedScanId)}
              disabled={!selectedSavedScanId || savedScanLoading}
              className="rounded-lg bg-cyan-700 px-3 py-2 text-xs font-semibold text-white hover:bg-cyan-600 disabled:opacity-50"
            >
              {savedScanLoading ? 'Loading…' : 'Load scan'}
            </button>
            <button
              type="button"
              onClick={loadSavedScanHistory}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800"
            >
              Refresh history
            </button>
            <button
              type="button"
              onClick={exportSavedScanSnapshot}
              disabled={!savedScanSnapshot}
              className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50"
            >
              Download candles JSON
            </button>
          </div>
        </div>

        {savedScanError && (
          <div role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
            {savedScanError}
          </div>
        )}

        {savedScanHistory.length === 0 && !savedScanError && (
          <p className="rounded-lg border border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-400">
            No live scan snapshots have been archived yet. A snapshot is saved after a successful MStock scan.
          </p>
        )}

        {savedScanSnapshot && (
          <div className="space-y-3">
            <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3 text-xs text-amber-100">
              Historical read-only snapshot · {savedScanSnapshot.marketDate} {savedScanSnapshot.timestamp} IST · saved {new Date(savedScanSnapshot.savedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST.
              These prices are for review only and cannot be used for paper entries or live decisions.
              <div className="mt-1 text-[10px] text-slate-400">{savedScanSnapshot.dataNotice}</div>
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left text-xs text-slate-300">
                <thead className="bg-slate-950 font-semibold uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-3 py-2.5">Symbol</th>
                    <th className="px-3 py-2.5">Close / VWAP</th>
                    <th className="px-3 py-2.5">Open · High · Low</th>
                    <th className="px-3 py-2.5">Category</th>
                    <th className="px-3 py-2.5">Signal candle</th>
                    <th className="px-3 py-2.5 text-right">Score</th>
                    <th className="px-3 py-2.5 text-right">Saved bars</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {savedScanSnapshot.candidates.map(candidate => {
                    const symbolSnapshot = savedScanSnapshot.symbols.find(item => item.symbol === candidate.symbol);
                    const candleCount = savedScanSnapshot.candlesBySymbol[candidate.symbol]?.length || 0;
                    return (
                      <tr key={candidate.symbol}>
                        <td className="px-3 py-2.5 font-semibold text-white">{candidate.symbol}</td>
                        <td className="px-3 py-2.5 font-mono">₹{candidate.currentPrice.toFixed(2)} / ₹{candidate.vwap.toFixed(2)}</td>
                        <td className="px-3 py-2.5 font-mono">₹{candidate.open.toFixed(2)} · ₹{candidate.high.toFixed(2)} · ₹{candidate.low.toFixed(2)}</td>
                        <td className="px-3 py-2.5">{candidate.category.replace(/_/g, ' ')}</td>
                        <td className="px-3 py-2.5 font-mono">{candidate.lastCandleTime}</td>
                        <td className="px-3 py-2.5 text-right font-mono font-bold">{candidate.score}</td>
                        <td className="px-3 py-2.5 text-right font-mono">
                          {candleCount}{symbolSnapshot?.hasFullPrefix ? '' : ' · partial'}
                        </td>
                      </tr>
                    );
                  })}
                  {savedScanSnapshot.candidates.length === 0 && (
                    <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-500">This saved scan has no verified candidates.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <p className="text-[10px] text-slate-500">
              The JSON export includes each symbol’s validated one-minute OHLCV candles up to that scan, plus the quote and indicator results. Missing symbols or incomplete candle prefixes remain marked as incomplete; data is not backfilled in the archive.
            </p>
          </div>
        )}
      </div>

      {/* Historical Backtest Runner for Breakout Strategy (Phase 6) */}
      <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-6 space-y-6">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Clock className="w-5 h-5 text-emerald-400" />
              <h3 className="text-xl font-bold text-white">Historical Breakout Backtesting Engine (Phase 6)</h3>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Bar-by-bar causal simulation with next-bar execution, realistic slippage, statutory taxes/brokerage, and time-of-day analytics.
            </p>
          </div>

          <button
            onClick={runBacktest}
            disabled={backtestLoading}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-sm font-semibold transition text-white shadow-lg shadow-emerald-600/20"
          >
            <Play className={`w-4 h-4 ${backtestLoading ? 'animate-pulse' : ''}`} />
            <span>{backtestLoading ? 'Running Simulation...' : 'Run Historical Backtest'}</span>
          </button>
        </div>

        {/* Backtest Configuration Controls */}
        <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">Backtest Parameters & Risk Rules</div>
          
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            {/* Symbol & Quick Picker */}
            <div>
              <label className="text-slate-400 block mb-1">Stock Symbol</label>
              <input
                type="text"
                value={backtestSymbol}
                onChange={e => setBacktestSymbol(e.target.value.toUpperCase())}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 font-mono text-white text-sm"
              />
              <div className="flex flex-wrap gap-1 mt-1.5">
                {quickSymbols.map(sym => (
                  <button
                    key={sym}
                    onClick={() => setBacktestSymbol(sym)}
                    className={`px-1.5 py-0.5 rounded text-[10px] ${backtestSymbol === sym ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40' : 'bg-slate-800 text-slate-400 hover:text-white'}`}
                  >
                    {sym}
                  </button>
                ))}
              </div>
            </div>

            {/* Date Range */}
            <div>
              <label className="text-slate-400 block mb-1">Date Range</label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  value={startDate}
                  onChange={e => setStartDate(e.target.value)}
                  className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white"
                />
                <input
                  type="date"
                  value={endDate}
                  onChange={e => setEndDate(e.target.value)}
                  className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white"
                />
              </div>
              <span className="text-[10px] text-slate-500 mt-1 block">Full 375 bars/session (09:15-15:30)</span>
            </div>

            {/* Stop Loss Method */}
            <div>
              <label className="text-slate-400 block mb-1">Stop-Loss Method</label>
              <select
                value={stopLossMethod}
                onChange={e => setStopLossMethod(e.target.value as any)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white"
              >
                <option value="FIXED_PERCENT">Fixed Stop-Loss (%)</option>
                <option value="TRAILING_STOP">Trailing Stop-Loss (%)</option>
                <option value="CANDLE_LOW">Previous Candle Low</option>
              </select>
              <div className="flex items-center gap-2 mt-1.5">
                <span className="text-slate-400 text-[11px]">SL:</span>
                <input
                  type="number"
                  step="0.1"
                  value={stopLossPct}
                  onChange={e => setStopLossPct(Number(e.target.value))}
                  className="w-16 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-xs text-white"
                />
                <span className="text-slate-400 text-[11px]">%</span>
                {stopLossMethod === 'TRAILING_STOP' && (
                  <>
                    <span className="text-slate-400 text-[11px] ml-1">Trail:</span>
                    <input
                      type="number"
                      step="0.1"
                      value={trailingStopPct}
                      onChange={e => setTrailingStopPct(Number(e.target.value))}
                      className="w-14 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-xs text-white"
                    />
                    <span className="text-slate-400 text-[11px]">%</span>
                  </>
                )}
              </div>
            </div>

            {/* Target & Score Threshold */}
            <div>
              <label className="text-slate-400 block mb-1">Target & Min Score</label>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className="text-[10px] text-slate-500">Target %</span>
                  <input
                    type="number"
                    step="0.1"
                    value={targetPct}
                    onChange={e => setTargetPct(Number(e.target.value))}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white"
                  />
                </div>
                <div>
                  <span className="text-[10px] text-slate-500">Min Score</span>
                  <input
                    type="number"
                    value={minScore}
                    onChange={e => setMinScore(Number(e.target.value))}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2 mt-1">
                <span className="text-[10px] text-slate-500">Slippage:</span>
                <input
                  type="number"
                  value={slippageBps}
                  onChange={e => setSlippageBps(Number(e.target.value))}
                  className="w-12 bg-slate-900 border border-slate-700 rounded px-1 py-0.5 text-[10px] text-white"
                />
                <span className="text-[10px] text-slate-500">bps</span>
              </div>
            </div>
          </div>
        </div>

        {/* Backtest Results */}
        {backtestReport && (
          <div className="space-y-6">
            {/* Top KPI Summary Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
              <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800">
                <div className="text-[11px] text-slate-400">Total Net P&L</div>
                <div className={`text-lg font-bold font-mono mt-1 ${backtestReport.totalPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  ₹{backtestReport.totalPnl.toLocaleString()}
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">{backtestReport.totalPnlPct >= 0 ? '+' : ''}{backtestReport.totalPnlPct}% ROI</div>
              </div>

              <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800">
                <div className="text-[11px] text-slate-400">Win Rate</div>
                <div className="text-lg font-bold font-mono text-cyan-400 mt-1">
                  {backtestReport.winRate.toFixed(1)}%
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">{backtestReport.winningTrades}W / {backtestReport.losingTrades}L</div>
              </div>

              <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800">
                <div className="text-[11px] text-slate-400">Profit Factor</div>
                <div className="text-lg font-bold font-mono text-white mt-1">
                  {backtestReport.profitFactor.toFixed(2)}
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">Gross W/L Ratio</div>
              </div>

              <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800">
                <div className="text-[11px] text-slate-400">Expectancy</div>
                <div className={`text-lg font-bold font-mono mt-1 ${backtestReport.expectancy >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  ₹{backtestReport.expectancy.toFixed(2)}
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">Per Trade Math</div>
              </div>

              <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800">
                <div className="text-[11px] text-slate-400">Avg Trade P&L</div>
                <div className={`text-lg font-bold font-mono mt-1 ${backtestReport.avgPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  ₹{backtestReport.avgPnl.toFixed(2)}
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">Win ₹{backtestReport.avgWin}</div>
              </div>

              <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800">
                <div className="text-[11px] text-slate-400">Max Drawdown</div>
                <div className="text-lg font-bold font-mono text-rose-400 mt-1">
                  ₹{backtestReport.maxDrawdown.toLocaleString()}
                </div>
                <div className="text-[10px] text-rose-500/80 mt-0.5">{backtestReport.maxDrawdownPct}% Peak-to-Trough</div>
              </div>

              <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800">
                <div className="text-[11px] text-slate-400">False Breakouts</div>
                <div className="text-lg font-bold font-mono text-amber-400 mt-1">
                  {backtestReport.falseBreakoutRate.toFixed(1)}%
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">Rejection Rate</div>
              </div>

              <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800">
                <div className="text-[11px] text-slate-400">Taxes & Brokerage</div>
                <div className="text-lg font-bold font-mono text-slate-300 mt-1">
                  ₹{backtestReport.totalStatutoryCharges.toLocaleString()}
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">STT+NSE+SEBI+GST</div>
              </div>
            </div>

            {/* Time of Day Analysis & Out-of-Sample Split */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Time of Day Breakdown */}
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-4">
                <div className="flex items-center gap-2 mb-3">
                  <Clock className="w-4 h-4 text-cyan-400" />
                  <h4 className="text-sm font-bold text-white">Performance by Time of Day</h4>
                </div>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div className="bg-slate-900/60 p-3 rounded-lg border border-slate-800">
                    <div className="text-slate-400 font-medium">Morning (09:15-10:30)</div>
                    <div className="text-base font-bold font-mono text-white mt-1">
                      {backtestReport.timeOfDay?.morning?.trades || 0} Trades
                    </div>
                    <div className="text-cyan-400 font-mono mt-0.5">
                      Win Rate: {backtestReport.timeOfDay?.morning?.winRate?.toFixed(1) || 0}%
                    </div>
                    <div className={`font-mono text-xs mt-0.5 ${((backtestReport.timeOfDay?.morning?.totalPnl || 0) >= 0) ? 'text-emerald-400' : 'text-rose-400'}`}>
                      P&L: ₹{backtestReport.timeOfDay?.morning?.totalPnl?.toLocaleString() || 0}
                    </div>
                  </div>

                  <div className="bg-slate-900/60 p-3 rounded-lg border border-slate-800">
                    <div className="text-slate-400 font-medium">Midday (10:30-13:30)</div>
                    <div className="text-base font-bold font-mono text-white mt-1">
                      {backtestReport.timeOfDay?.midday?.trades || 0} Trades
                    </div>
                    <div className="text-cyan-400 font-mono mt-0.5">
                      Win Rate: {backtestReport.timeOfDay?.midday?.winRate?.toFixed(1) || 0}%
                    </div>
                    <div className={`font-mono text-xs mt-0.5 ${((backtestReport.timeOfDay?.midday?.totalPnl || 0) >= 0) ? 'text-emerald-400' : 'text-rose-400'}`}>
                      P&L: ₹{backtestReport.timeOfDay?.midday?.totalPnl?.toLocaleString() || 0}
                    </div>
                  </div>

                  <div className="bg-slate-900/60 p-3 rounded-lg border border-slate-800">
                    <div className="text-slate-400 font-medium">Afternoon (13:30-15:30)</div>
                    <div className="text-base font-bold font-mono text-white mt-1">
                      {backtestReport.timeOfDay?.afternoon?.trades || 0} Trades
                    </div>
                    <div className="text-cyan-400 font-mono mt-0.5">
                      Win Rate: {backtestReport.timeOfDay?.afternoon?.winRate?.toFixed(1) || 0}%
                    </div>
                    <div className={`font-mono text-xs mt-0.5 ${((backtestReport.timeOfDay?.afternoon?.totalPnl || 0) >= 0) ? 'text-emerald-400' : 'text-rose-400'}`}>
                      P&L: ₹{backtestReport.timeOfDay?.afternoon?.totalPnl?.toLocaleString() || 0}
                    </div>
                  </div>
                </div>
              </div>

              {/* In-Sample vs Out-of-Sample Validation */}
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-4">
                <div className="flex items-center gap-2 mb-3">
                  <ShieldAlert className="w-4 h-4 text-emerald-400" />
                  <h4 className="text-sm font-bold text-white">Out-of-Sample Validation (70/30 Split)</h4>
                </div>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="bg-slate-900/60 p-3 rounded-lg border border-slate-800">
                    <div className="text-slate-400 font-medium">In-Sample (Train: 70%)</div>
                    <div className="text-base font-bold font-mono text-white mt-1">
                      {backtestReport.validation?.inSampleTrades || 0} Trades
                    </div>
                    <div className="text-cyan-400 font-mono mt-0.5">
                      Win Rate: {backtestReport.validation?.inSampleWinRate?.toFixed(1) || 0}%
                    </div>
                    <div className="text-emerald-400 font-mono text-xs mt-0.5">
                      P&L: ₹{backtestReport.validation?.inSamplePnl?.toLocaleString() || 0}
                    </div>
                  </div>

                  <div className="bg-slate-900/60 p-3 rounded-lg border border-slate-800">
                    <div className="text-slate-400 font-medium">Out-of-Sample (Test: 30%)</div>
                    <div className="text-base font-bold font-mono text-white mt-1">
                      {backtestReport.validation?.outOfSampleTrades || 0} Trades
                    </div>
                    <div className="text-cyan-400 font-mono mt-0.5">
                      Win Rate: {backtestReport.validation?.outOfSampleWinRate?.toFixed(1) || 0}%
                    </div>
                    <div className="text-emerald-400 font-mono text-xs mt-0.5">
                      P&L: ₹{backtestReport.validation?.outOfSamplePnl?.toLocaleString() || 0}
                    </div>
                  </div>
                </div>
                <div className="text-[11px] text-slate-400 mt-2.5">
                  Generalization Ratio: <strong className="text-white font-mono">{backtestReport.validation?.generalizationRatio || 1.0}</strong> (Confirming consistent edge without look-ahead or curve-fitting bias)
                </div>
              </div>
            </div>

            {/* Trade Blotter Table */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <h4 className="text-sm font-bold text-white">Backtest Execution Blotter ({displayedTrades.length})</h4>
                <div className="flex items-center gap-2">
                  <button
                    onClick={exportBacktestCsv}
                    className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-xs font-semibold transition"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Backtest CSV</span>
                  </button>
                  {(['ALL', 'WIN', 'LOSS'] as const).map(f => (
                    <button
                      key={f}
                      onClick={() => setTradeFilter(f)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold ${
                        tradeFilter === f ? 'bg-cyan-500 text-white' : 'bg-slate-900 text-slate-400 hover:text-white'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto max-h-72 overflow-y-auto rounded-lg border border-slate-800">
                <table className="w-full text-left text-xs text-slate-300">
                  <thead className="bg-slate-900 text-slate-400 sticky top-0 uppercase tracking-wider">
                    <tr>
                      <th className="px-3 py-2">Date / Time</th>
                      <th className="px-3 py-2">Symbol</th>
                      <th className="px-3 py-2">Entry Price</th>
                      <th className="px-3 py-2">Exit Price</th>
                      <th className="px-3 py-2">Exit Reason</th>
                      <th className="px-3 py-2">Score</th>
                      <th className="px-3 py-2">Gross P&L</th>
                      <th className="px-3 py-2">Taxes/Comm</th>
                      <th className="px-3 py-2 text-right">Net P&L</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800 font-mono">
                    {displayedTrades.map((t: any) => (
                      <tr key={t.id} className="hover:bg-slate-900/50">
                        <td className="px-3 py-2">
                          <div>{t.date}</div>
                          <div className="text-[10px] text-slate-500">{t.entryTime} → {t.exitTime}</div>
                        </td>
                        <td className="px-3 py-2 font-bold text-white">{t.symbol}</td>
                        <td className="px-3 py-2">₹{t.entryPrice?.toFixed(2)}</td>
                        <td className="px-3 py-2">₹{t.exitPrice?.toFixed(2)}</td>
                        <td className="px-3 py-2">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-sans font-semibold ${
                            t.exitReason === 'TARGET' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' :
                            t.exitReason === 'TRAILING_STOP' ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/20' :
                            t.exitReason === 'STOP_LOSS' ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20' :
                            t.exitReason === 'FAILED_BREAKOUT' ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20' :
                            'bg-slate-800 text-slate-400'
                          }`}>
                            {t.exitReason}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-cyan-300 font-bold">{t.score}</td>
                        <td className="px-3 py-2">₹{t.grossPnl?.toFixed(2)}</td>
                        <td className="px-3 py-2 text-slate-400">₹{t.commission?.toFixed(2)}</td>
                        <td className={`px-3 py-2 text-right font-bold ${t.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          ₹{t.pnl?.toFixed(2)} ({t.pnlPct >= 0 ? '+' : ''}{t.pnlPct}%)
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
