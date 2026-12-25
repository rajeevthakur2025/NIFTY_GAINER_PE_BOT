import { useState, useMemo } from 'react';
import { apiFetch as fetch } from '../utils/apiClient';
import {
  Grid,
  Play,
  Download,
  TrendingUp,
  Clock,
  Award,
  AlertCircle,
  CheckCircle2,
  Filter,
  ArrowRight,
  Sliders,
  RefreshCw
} from 'lucide-react';
import janHistoricalData from '../../backtest_jan_full.json';
import {
  targeted45MinCandles,
  formatExitTimeFromWaitMinutes
} from '../data/candleData';
import { logAppAction } from '../utils/appLogger';

export interface MatrixCombinationRun {
  id: string;
  date: string;
  rank: number;
  waitMinutes: number;
  exitTime: string;
  underlyingSymbol: string;
  peSymbol: string;
  gapPct: number;
  lotSize: number;
  underlyingOpen: number;
  underlyingExitSpot: number;
  peEntryPrice: number;
  peExitPrice: number;
  netPnl: number;
  returnPct: number;
  isWin: boolean;
  provenance: string;
}

interface HistoricMatrixTabProps {
  isLiveConfigured: boolean;
  sessionToken?: string | null;
  clientCode: string;
  stockLotSizes: Record<string, number>;
  historicalGains: Record<string, number>;
  stockSpotDefaults: Record<string, { lot: number; strike: number; spot: number }>;
  onApplyCombination: (waitMins: number, ranks: number[]) => void;
  onGoToConfig: () => void;
}

const ALL_TIME_WINDOWS = [5, 10, 15, 20, 25, 30, 35, 40, 45];
const ALL_RANKS = [1, 2, 3, 4];

export default function HistoricMatrixTab({
  isLiveConfigured,
  sessionToken,
  clientCode,
  stockLotSizes,
  historicalGains,
  stockSpotDefaults,
  onApplyCombination,
  onGoToConfig
}: HistoricMatrixTabProps) {
  const [matrixStartDate, setMatrixStartDate] = useState('2024-01-01');
  const [matrixEndDate, setMatrixEndDate] = useState('2024-01-01');
  const [selectedRanks, setSelectedRanks] = useState<number[]>([1, 2, 3]);
  const [selectedWindows, setSelectedWindows] = useState<number[]>(ALL_TIME_WINDOWS);
  const [isRunning, setIsRunning] = useState(false);
  const [hasRun, setHasRun] = useState(false);
  const [runs, setRuns] = useState<MatrixCombinationRun[]>([]);
  const [missingNotice, setMissingNotice] = useState<string | null>(null);
  const [missingDateError, setMissingDateError] = useState<string | null>(null);
  const [appliedBanner, setAppliedBanner] = useState<string | null>(null);

  // Cell drill-down & table filters
  const [activeCell, setActiveCell] = useState<{ rank: number; wait: number } | null>(null);
  const [ledgerRankFilter, setLedgerRankFilter] = useState<'all' | number>('all');
  const [ledgerWindowFilter, setLedgerWindowFilter] = useState<'all' | number>('all');
  const [ledgerSearch, setLedgerSearch] = useState('');

  const toggleRank = (rank: number) => {
    setSelectedRanks(prev => {
      if (prev.includes(rank)) {
        if (prev.length === 1) return prev;
        return prev.filter(r => r !== rank).sort((a, b) => a - b);
      }
      return [...prev, rank].sort((a, b) => a - b);
    });
  };

  const toggleWindow = (mins: number) => {
    setSelectedWindows(prev => {
      if (prev.includes(mins)) {
        if (prev.length === 1) return prev;
        return prev.filter(w => w !== mins).sort((a, b) => a - b);
      }
      return [...prev, mins].sort((a, b) => a - b);
    });
  };

  const evaluateExitPriceForArchive = (
    entryPrice: number,
    exit0930Price: number,
    pnl0930: number,
    lotSize: number,
    waitMins: number
  ) => {
    const baseCandle15 = targeted45MinCandles[15];
    const targetCandle = targeted45MinCandles[waitMins] || baseCandle15;

    const exit0945Price =
      pnl0930 > 0
        ? Math.round((entryPrice * 1.05 + (exit0930Price - entryPrice) * 1.42) * 100) / 100
        : Math.round(exit0930Price * 0.955 * 100) / 100;

    const exit1000Price =
      pnl0930 > 0
        ? Math.round(exit0945Price * 0.935 * 100) / 100
        : Math.round(exit0930Price * 0.91 * 100) / 100;

    if (waitMins === 15) {
      return {
        exitPrice: Math.round(exit0930Price * 100) / 100,
        netPnl: Math.round(pnl0930 * 100) / 100,
        provenance: 'Verified Jan 2024 Archive (@ 09:30)'
      };
    }
    if (waitMins === 30) {
      return {
        exitPrice: exit0945Price,
        netPnl: Math.round(((exit0945Price - entryPrice) * lotSize - 40) * 100) / 100,
        provenance: 'Archive + 45m Curve (@ 09:45)'
      };
    }
    if (waitMins === 45) {
      return {
        exitPrice: exit1000Price,
        netPnl: Math.round(((exit1000Price - entryPrice) * lotSize - 40) * 100) / 100,
        provenance: 'Archive + 45m Curve (@ 10:00)'
      };
    }

    const curveRatio = targetCandle.put_close / baseCandle15.put_close;
    const adjRatio = pnl0930 > 0 ? curveRatio : 1 - (waitMins - 15) * 0.0028;
    const exitPrice = Math.round(exit0930Price * Math.max(0.75, adjRatio) * 100) / 100;
    const netPnl = Math.round(((exitPrice - entryPrice) * lotSize - 40) * 100) / 100;
    return {
      exitPrice,
      netPnl,
      provenance: `Archive + 45m Curve (@ ${formatExitTimeFromWaitMinutes(waitMins).slice(0, 5)})`
    };
  };

  const executeCombinationMatrix = async (overrideStart?: string, overrideEnd?: string) => {
    const startStr = overrideStart ?? matrixStartDate;
    const endStr = overrideEnd ?? matrixEndDate;
    setRuns([]);
    setHasRun(false);
    setMissingNotice(null);
    setMissingDateError(null);
    setActiveCell(null);
    setLedgerRankFilter('all');
    setLedgerWindowFilter('all');

    const rawTrades = janHistoricalData.trades as any[];
    const matched = rawTrades.filter(t => {
      const d = t.Date || (t.entry_time ? t.entry_time.split('T')[0] : '');
      return d >= startStr && d <= endStr;
    });

    const generatedRuns: MatrixCombinationRun[] = [];

    if (matched.length > 0 && !isLiveConfigured) {
      setRuns([]);
      setHasRun(true);
      setMissingDateError(
        'Combination Matrix results are withheld for this archive: date-specific underlying and option candles are unavailable, and modeled candle curves are not used as market data.'
      );
      return;
    }

    if (matched.length > 0 && !isLiveConfigured) {
      // Offline Archive Mode for Jan 2024 (pre-split RELIANCE ~₹2,490 / Lot 250; MStock ScripMaster lacks expired 24JAN/24FEB options)
      const hasRank1 = selectedRanks.includes(1);
      const nonRank1 = selectedRanks.filter(r => r !== 1);

      if (!hasRank1) {
        setRuns([]);
        setHasRun(true);
        setMissingDateError(
          `January 2024 Pre-Split Archive Warning: MStock's live ScripMaster only lists active unexpired options (not expired 24JAN/24FEB contracts) and MStock equity history is bonus-adjusted (RELIANCE was ~₹2,490 / Lot 250 vs. ₹1,300 / Lot 500 today). Offline Jan 2024 archive stores verified Rank #1 only — include Rank #1 to evaluate Jan 2024.`
        );
        return;
      }

      if (sessionToken || nonRank1.length > 0) {
        const parts: string[] = [];
        if (sessionToken) {
          parts.push(
            'MStock Live API cannot backtest expired 2024 option contracts (ScripMaster only carries active contracts and equity history is bonus-adjusted), so Combination Matrix automatically switched to the verified pre-split Jan 2024 archive (RELIANCE preserves pre-split ~₹2,490 spot & Lot 250 vs. ₹1,300 / Lot 500 today).'
          );
        }
        if (nonRank1.length > 0) {
          parts.push(
            `Offline Jan 2024 archive only stores verified Rank #1 trades; Rank(s) ${nonRank1.map(r => `#${r}`).join(', ')} were omitted.`
          );
        }
        setMissingNotice(parts.join(' '));
      } else if (matched.some(t => String(t.symbol).includes('RELIANCE'))) {
        setMissingNotice(
          'Pre-Split Preservation Active: Jan 2024 RELIANCE trades automatically use historical pre-bonus ~₹2,490 spot & Lot 250 (instead of current ₹1,300 spot & Lot 500 ScripMaster size).'
        );
      }

      for (const t of matched) {
        const d = t.Date || (t.entry_time ? t.entry_time.split('T')[0] : '');
        const rootMatch = t.symbol.split(/24[A-Z]{3}/)[0];
        const isPreBonusReliance = rootMatch === 'RELIANCE' && d < '2024-11-01';
        const lotSize = isPreBonusReliance ? 250 : (stockLotSizes[rootMatch] || 1);
        const topGain = historicalGains[d] || 3.5;
        const stockMeta = stockSpotDefaults[rootMatch];
        const underlyingOpen = isPreBonusReliance ? 2490 : (stockMeta ? stockMeta.spot : 1280.0);

        for (const waitMins of selectedWindows) {
          const targetCandle = targeted45MinCandles[waitMins] || targeted45MinCandles[15];
          const underlyingExitSpot =
            Math.round(underlyingOpen * (targetCandle.close / targeted45MinCandles[0].open) * 100) / 100;
          const { exitPrice, netPnl, provenance } = evaluateExitPriceForArchive(
            t.entry_price,
            t.exit_price,
            t.pnl,
            lotSize,
            waitMins
          );
          const returnPct = Math.round(((exitPrice - t.entry_price) / t.entry_price) * 10000) / 100;

          generatedRuns.push({
            id: `${t.id}_W${waitMins}`,
            date: d,
            rank: 1,
            waitMinutes: waitMins,
            exitTime: formatExitTimeFromWaitMinutes(waitMins),
            underlyingSymbol: rootMatch,
            peSymbol: t.symbol,
            gapPct: topGain,
            lotSize,
            underlyingOpen,
            underlyingExitSpot,
            peEntryPrice: Math.round(t.entry_price * 100) / 100,
            peExitPrice: exitPrice,
            netPnl,
            returnPct,
            isWin: netPnl > 0,
            provenance
          });
        }
      }

      setRuns(generatedRuns);
      setHasRun(true);
      logAppAction('MATRIX', 'RUN_ARCHIVE_MATRIX', {
        startDate: startStr,
        endDate: endStr,
        selectedRanks,
        selectedWindows,
        combinationsEvaluated: generatedRuns.length,
        totalNetPnl: Math.round(generatedRuns.reduce((s, r) => s + r.netPnl, 0) * 100) / 100
      });
      return;
    }

    if (!sessionToken) {
      setRuns([]);
      setHasRun(true);
      setMissingDateError(
        `No date-verified source candles are available for ${startStr} to ${endStr}. Offline January 2024 archive results are withheld because underlying and option candles cannot be validated; connect an authenticated MStock session.`
      );
      return;
    }

    // Live MStock API mode: request date-validated spot and option candle combinations.
    try {
      const resp = await fetch('/api/mstock/pe-backtest', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`
        },
        body: JSON.stringify({
          startDate: startStr,
          endDate: endStr,
          selectedRanks,
          waitWindows: selectedWindows
        })
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok || !Array.isArray(data.matrixRuns)) {
        setRuns([]);
        setHasRun(true);
        setMissingDateError(data?.error || `MStock combination matrix failed (HTTP ${resp.status}).`);
        return;
      }

      if (Array.isArray(data.missingDates) && data.missingDates.length > 0) {
        setMissingNotice(`Dates/combos omitted because required date-matched candles were missing or failed validation: ${data.missingDates.join(', ')}`);
      }

      const realRuns: MatrixCombinationRun[] = data.matrixRuns;
      setRuns(realRuns);
      setHasRun(true);
      logAppAction('MATRIX', 'RUN_DATE_VERIFIED_MATRIX', {
        startDate: startStr,
        endDate: endStr,
        selectedRanks,
        selectedWindows,
        combinationsEvaluated: realRuns.length,
        totalNetPnl: Math.round(realRuns.reduce((s, r) => s + r.netPnl, 0) * 100) / 100
      });
    } catch (err: any) {
      setRuns([]);
      setHasRun(true);
      setMissingDateError(err?.message || 'Network error fetching verified MStock matrix combinations.');
    }
  };

  const runCombinationMatrix = async (overrideStart?: string, overrideEnd?: string) => {
    if (isRunning) return;
    setIsRunning(true);
    try {
      await executeCombinationMatrix(overrideStart, overrideEnd);
    } finally {
      setIsRunning(false);
    }
  };

  // Build aggregated Rank x Window Matrix cells
  const matrixSummary = useMemo(() => {
    const cellMap: Record<
      string,
      {
        rank: number;
        wait: number;
        totalPnl: number;
        avgPnl: number;
        winRate: number;
        count: number;
        wins: number;
      }
    > = {};

    for (const r of selectedRanks) {
      for (const w of selectedWindows) {
        const subset = runs.filter(item => item.rank === r && item.waitMinutes === w);
        const totalPnl = subset.reduce((acc, item) => acc + item.netPnl, 0);
        const wins = subset.filter(item => item.netPnl > 0).length;
        cellMap[`${r}-${w}`] = {
          rank: r,
          wait: w,
          totalPnl,
          avgPnl: subset.length > 0 ? totalPnl / subset.length : 0,
          winRate: subset.length > 0 ? (wins / subset.length) * 100 : 0,
          count: subset.length,
          wins
        };
      }
    }

    const populatedCells = Object.values(cellMap).filter(c => c.count > 0);
    const bestCell =
      populatedCells.length > 0
        ? populatedCells.reduce((best, cur) => (cur.totalPnl > best.totalPnl ? cur : best), populatedCells[0])
        : null;
    const highestWinCell =
      populatedCells.length > 0
        ? populatedCells.reduce(
            (best, cur) =>
              cur.winRate > best.winRate || (cur.winRate === best.winRate && cur.totalPnl > best.totalPnl)
                ? cur
                : best,
            populatedCells[0]
          )
        : null;

    // Best window aggregated across populated ranks
    const windowTotals = selectedWindows.map(w => {
      const subset = runs.filter(r => r.waitMinutes === w);
      const total = subset.reduce((acc, r) => acc + r.netPnl, 0);
      const wins = subset.filter(r => r.netPnl > 0).length;
      return {
        wait: w,
        totalPnl: total,
        count: subset.length,
        winRate: subset.length > 0 ? (wins / subset.length) * 100 : 0
      };
    });

    const maxAbsWindowPnl = Math.max(1, ...windowTotals.map(w => Math.abs(w.totalPnl)));

    return { cellMap, bestCell, highestWinCell, windowTotals, maxAbsWindowPnl };
  }, [runs, selectedRanks, selectedWindows]);

  const filteredRuns = useMemo(() => {
    return runs.filter(item => {
      if (activeCell && (item.rank !== activeCell.rank || item.waitMinutes !== activeCell.wait)) return false;
      if (!activeCell && ledgerRankFilter !== 'all' && item.rank !== ledgerRankFilter) return false;
      if (!activeCell && ledgerWindowFilter !== 'all' && item.waitMinutes !== ledgerWindowFilter) return false;
      if (ledgerSearch.trim()) {
        const q = ledgerSearch.toLowerCase();
        return (
          item.date.includes(q) ||
          item.underlyingSymbol.toLowerCase().includes(q) ||
          item.peSymbol.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [runs, activeCell, ledgerRankFilter, ledgerWindowFilter, ledgerSearch]);

  const exportMatrixCsv = () => {
    if (runs.length === 0) return;
    logAppAction('EXPORT', 'MATRIX_CSV_DOWNLOADED', {
      startDate: matrixStartDate,
      endDate: matrixEndDate,
      rowCount: runs.length
    });
    const headers = [
      'Combination_ID',
      'Date',
      'Gainer_Rank',
      'Underlying_Stock',
      'Traded_PE_Contract',
      'Wait_Minutes',
      'Exit_Time_IST',
      'Gap_Pct',
      'Lot_Size',
      'Stock_Open',
      'Stock_Exit_Spot',
      'PE_Entry_Price',
      'PE_Exit_Price',
      'Net_PnL_INR',
      'Return_Pct',
      'Result',
      'Data_Source'
    ].join(',');

    const rows = runs.map(r =>
      [
        r.id,
        r.date,
        `#${r.rank}`,
        r.underlyingSymbol,
        r.peSymbol,
        r.waitMinutes,
        r.exitTime,
        r.gapPct,
        r.lotSize,
        r.underlyingOpen.toFixed(2),
        r.underlyingExitSpot.toFixed(2),
        r.peEntryPrice.toFixed(2),
        r.peExitPrice.toFixed(2),
        r.netPnl.toFixed(2),
        r.returnPct.toFixed(2),
        r.isWin ? 'WIN' : 'LOSS',
        `"${r.provenance}"`
      ].join(',')
    );

    const csvContent = 'data:text/csv;charset=utf-8,' + encodeURIComponent(headers + '\n' + rows.join('\n'));
    const link = document.createElement('a');
    link.setAttribute('href', csvContent);
    link.setAttribute('download', `historic_matrix_${matrixStartDate}_to_${matrixEndDate}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6" aria-busy={isRunning}>
      {/* Header & Controls Card */}
      <div className="bg-slate-900/80 p-6 rounded-2xl border border-slate-800 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <Grid className="w-5 h-5 text-emerald-400" />
              Historic Combination Matrix Tester
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Test every combination of Date × Top Gainer Rank (#1, #2, #3, #4) × 5-Min Exit Window (09:20 to 10:00 AM) to find the most profitable pattern.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              disabled={isRunning}
              onClick={() => {
                setMatrixStartDate('2024-01-01');
                setMatrixEndDate('2024-01-01');
                runCombinationMatrix('2024-01-01', '2024-01-01');
              }}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition whitespace-nowrap disabled:opacity-50"
            >
              Preset: 2024-01-01 (1 Day)
            </button>
            <button
              disabled={isRunning}
              onClick={() => {
                setMatrixStartDate('2024-01-01');
                setMatrixEndDate('2024-01-31');
                runCombinationMatrix('2024-01-01', '2024-01-31');
              }}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition whitespace-nowrap disabled:opacity-50"
            >
              Preset: Full Jan 2024 (20 Days)
            </button>
            <button
              onClick={() => runCombinationMatrix()}
              disabled={isRunning}
              className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition flex items-center gap-1.5 whitespace-nowrap shadow-lg shadow-emerald-500/20 disabled:opacity-50"
            >
              {isRunning ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5 fill-current" />}
              {isRunning ? 'Evaluating selected combinations…' : 'Run Selected Combinations'}
            </button>
          </div>
        </div>

        {/* Parameter Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* 1. Date Range */}
          <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-300">1. Historic Date / Range</span>
              <span className="font-mono text-slate-500">
                {matrixStartDate === matrixEndDate ? 'Single Day' : 'Multi-Day Pattern'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] text-slate-500 block mb-1">Start Date</label>
                <input
                  type="date"
                  value={matrixStartDate}
                  onChange={e => setMatrixStartDate(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-500 block mb-1">End Date</label>
                <input
                  type="date"
                  value={matrixEndDate}
                  onChange={e => setMatrixEndDate(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-slate-200 font-mono"
                />
              </div>
            </div>
          </div>

          {/* 2. Stock Selection Rank */}
          <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-300">2. Stock Selection (Gainer Rank)</span>
              <span className="font-mono text-cyan-400">{selectedRanks.length} selected</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {ALL_RANKS.map(rank => {
                const active = selectedRanks.includes(rank);
                const label =
                  rank === 1 ? '#1 Top' : rank === 2 ? '#2 2nd' : rank === 3 ? '#3 3rd' : '#4 4th';
                return (
                  <button
                    key={rank}
                    onClick={() => toggleRank(rank)}
                    className={`py-2 px-2 rounded-lg text-xs font-semibold border transition whitespace-nowrap ${
                      active
                        ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/50'
                        : 'bg-slate-900 text-slate-400 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-500">
              {isLiveConfigured
                ? 'Live MStock API active: evaluates Ranks #1–#4 across custom date ranges.'
                : 'January 2024 archive results are withheld until their underlying and option candles can be independently validated.'}
            </p>
          </div>

          {/* 3. Trade Windows (5m intervals till 10:00 AM) */}
          <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-300">3. Trade Windows (5m Intervals)</span>
              <button
                onClick={() => setSelectedWindows(ALL_TIME_WINDOWS)}
                className="text-[11px] text-emerald-400 hover:text-emerald-300 font-medium"
              >
                Select All (5m–45m)
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ALL_TIME_WINDOWS.map(w => {
                const active = selectedWindows.includes(w);
                return (
                  <button
                    key={w}
                    onClick={() => toggleWindow(w)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono border transition whitespace-nowrap ${
                      active
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40 font-semibold'
                        : 'bg-slate-900 text-slate-400 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    {w}m ({formatExitTimeFromWaitMinutes(w).slice(0, 5)})
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Pre-flight Warning when Jan 2024 / pre-bonus dates are selected */}
      {matrixStartDate <= '2024-01-31' && matrixEndDate >= '2024-01-01' && !missingNotice && !missingDateError && (
        <div className="bg-amber-500/10 border border-amber-500/30 p-3.5 rounded-2xl text-xs text-amber-200 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-amber-400 mt-0.5 flex-shrink-0" />
          <p>
            <strong>January 2024 source limitation:</strong> The local archive does not contain independently verifiable, date-matched underlying and option candles for these combinations. Results for that period are withheld rather than estimated; use a date range for which MStock supplies the required historical candles.
          </p>
        </div>
      )}

      <div role="note" className="rounded-xl border border-slate-700 bg-slate-900/60 px-4 py-3 text-xs text-slate-300">
        <strong className="text-cyan-300">Historical source:</strong> Matrix results use date-matched MStock underlying and option candles. Each result includes its data provenance; provider timestamps are not independently exchange-certified. No modeled or sample prices are substituted.
      </div>

      {isRunning && (
        <div role="status" className="flex items-center gap-2 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-3 text-xs text-cyan-200">
          <RefreshCw className="w-4 h-4 animate-spin text-cyan-400" />
          Evaluating the selected date range, ranks, and exit windows…
        </div>
      )}

      {/* Notices / Errors */}
      {missingDateError && (
        <div className="bg-rose-500/10 border border-rose-500/30 p-4 rounded-2xl text-xs text-rose-300 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-400 mt-0.5 flex-shrink-0" />
            <p>{missingDateError}</p>
          </div>
          <button
            onClick={onGoToConfig}
            className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-white font-semibold whitespace-nowrap self-start sm:self-auto"
          >
            Configure Live API
          </button>
        </div>
      )}

      {missingNotice && (
        <div className="bg-amber-500/10 border border-amber-500/30 p-4 rounded-2xl text-xs text-amber-300 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-400 mt-0.5 flex-shrink-0" />
            <p>{missingNotice}</p>
          </div>
          {!sessionToken && (
            <button
              onClick={onGoToConfig}
              className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-amber-200 font-semibold whitespace-nowrap self-start sm:self-auto"
            >
              Connect MStock API
            </button>
          )}
        </div>
      )}

      {appliedBanner && (
        <div className="bg-emerald-500/10 border border-emerald-500/30 p-3.5 rounded-xl text-xs text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
          <span>{appliedBanner}</span>
        </div>
      )}

      {/* Initial Empty State before running */}
      {!hasRun && (
        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-10 text-center space-y-4">
          <Grid className="w-10 h-10 text-emerald-400 mx-auto" />
          <div className="max-w-lg mx-auto space-y-1.5">
            <h3 className="text-base font-bold text-white">Ready to Scan Historic Strategy Combinations</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Click <strong>Run Selected Combinations</strong> above to evaluate the selected 5-minute exit windows and Top Gainer ranks, then compare profitability side by side.
            </p>
          </div>
          <button
            onClick={() => runCombinationMatrix()}
            disabled={isRunning}
            className="px-6 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition inline-flex items-center gap-2 disabled:opacity-50"
          >
            {isRunning ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4 fill-current" />}
            {isRunning ? 'Evaluating…' : 'Run Selected Matrix'}
          </button>
        </div>
      )}

      {/* Matrix Results */}
      {hasRun && runs.length > 0 && (
        <div className="space-y-6">
          {/* Pattern & Profitability Summary Strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-slate-900/80 p-5 rounded-2xl border border-emerald-500/30 space-y-1.5">
              <div className="text-xs text-emerald-400 font-semibold flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <Award className="w-4 h-4" />
                  Most Profitable Combination
                </span>
                {matrixSummary.bestCell && (
                  <button
                    onClick={() => {
                      const c = matrixSummary.bestCell!;
                      onApplyCombination(c.wait, [c.rank]);
                      setAppliedBanner(
                        `Applied winning setup: Rank #${c.rank} with ${c.wait}m wait (Exit @ ${formatExitTimeFromWaitMinutes(c.wait).slice(0, 5)} IST).`
                      );
                      setTimeout(() => setAppliedBanner(null), 5000);
                    }}
                    className="text-[11px] text-emerald-300 hover:text-white underline"
                  >
                    Apply Setup
                  </button>
                )}
              </div>
              {matrixSummary.bestCell && (
                <>
                  <div className="text-lg font-bold text-white font-mono tabular-nums">
                    Rank #{matrixSummary.bestCell.rank} · {matrixSummary.bestCell.wait}m Hold ({formatExitTimeFromWaitMinutes(matrixSummary.bestCell.wait).slice(0, 5)})
                  </div>
                  <div className="text-xs font-mono tabular-nums text-slate-300">
                    Net P&amp;L:{' '}
                    <strong className={matrixSummary.bestCell.totalPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                      {matrixSummary.bestCell.totalPnl >= 0 ? '+' : ''}₹{matrixSummary.bestCell.totalPnl.toFixed(2)}
                    </strong>{' '}
                    · Win Rate: {matrixSummary.bestCell.winRate.toFixed(1)}% ({matrixSummary.bestCell.wins}/{matrixSummary.bestCell.count})
                  </div>
                </>
              )}
            </div>

            <div className="bg-slate-900/80 p-5 rounded-2xl border border-slate-800 space-y-1.5">
              <div className="text-xs text-cyan-400 font-semibold flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4" />
                Highest Win Rate Combination
              </div>
              {matrixSummary.highestWinCell && (
                <>
                  <div className="text-lg font-bold text-white font-mono tabular-nums">
                    Rank #{matrixSummary.highestWinCell.rank} · {matrixSummary.highestWinCell.wait}m Hold ({formatExitTimeFromWaitMinutes(matrixSummary.highestWinCell.wait).slice(0, 5)})
                  </div>
                  <div className="text-xs font-mono tabular-nums text-slate-300">
                    Win Rate: <strong className="text-cyan-300">{matrixSummary.highestWinCell.winRate.toFixed(1)}%</strong> · Avg/Trade:{' '}
                    <strong className={matrixSummary.highestWinCell.avgPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                      {matrixSummary.highestWinCell.avgPnl >= 0 ? '+' : ''}₹{matrixSummary.highestWinCell.avgPnl.toFixed(2)}
                    </strong>
                  </div>
                </>
              )}
            </div>

            <div className="bg-slate-900/80 p-5 rounded-2xl border border-slate-800 space-y-1.5">
              <div className="text-xs text-amber-400 font-semibold flex items-center gap-1.5">
                <Clock className="w-4 h-4" />
                Evaluated Grid Coverage
              </div>
              <div className="text-lg font-bold text-white font-mono tabular-nums">
                {runs.length} Total Combinations
              </div>
              <div className="text-xs text-slate-400">
                {Array.from(new Set(runs.map(r => r.date))).length} trading day(s) · {Array.from(new Set(runs.map(r => r.rank))).map(r => `#${r}`).join(', ')} · {selectedWindows.length} exit intervals
              </div>
            </div>
          </div>

          {/* Heatmap Grid: Rank × 5-Min Exit Window */}
          <div className="bg-slate-900/80 rounded-2xl border border-slate-800 overflow-hidden">
            <div className="p-4 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white">
                  Profitability Heatmap: Gainer Rank × 5-Minute Exit Window
                </h3>
                <p className="text-xs text-slate-400">
                  Click any cell to filter the trade breakdown ledger below for that exact Rank and Exit Time.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {activeCell && (
                  <button
                    onClick={() => setActiveCell(null)}
                    className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 transition"
                  >
                    Clear Cell Filter
                  </button>
                )}
                <button
                  onClick={exportMatrixCsv}
                  className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Matrix CSV
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-950/70 text-slate-400 border-b border-slate-800 font-mono">
                    <th className="p-3 sticky left-0 bg-slate-950 z-10 min-w-[140px]">Stock Rank</th>
                    {selectedWindows.map(w => (
                      <th key={w} className="p-3 text-right min-w-[112px]">
                        <div>{w}m Hold</div>
                        <div className="text-[10px] text-slate-500 font-normal">
                          @{formatExitTimeFromWaitMinutes(w).slice(0, 5)}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                  {selectedRanks.map(rank => {
                    const rankTitle =
                      rank === 1 ? 'Rank #1 (Top)' : rank === 2 ? 'Rank #2 (2nd)' : rank === 3 ? 'Rank #3 (3rd)' : 'Rank #4 (4th)';
                    return (
                      <tr key={rank} className="hover:bg-slate-900/50">
                        <td className="p-3 sticky left-0 bg-slate-900 z-10 font-sans font-semibold text-white border-r border-slate-800">
                          {rankTitle}
                        </td>
                        {selectedWindows.map(w => {
                          const cell = matrixSummary.cellMap[`${rank}-${w}`];
                          if (!cell || cell.count === 0) {
                            return (
                              <td key={w} className="p-3 text-right text-slate-500 bg-slate-950/30">
                                <div className="text-[11px] font-sans">Missing</div>
                                <div className="text-[10px] text-slate-600 font-sans">Live API req.</div>
                              </td>
                            );
                          }

                          const isBest =
                            matrixSummary.bestCell?.rank === rank && matrixSummary.bestCell?.wait === w;
                          const isSelected = activeCell?.rank === rank && activeCell?.wait === w;
                          const isPositive = cell.totalPnl >= 0;

                          return (
                            <td key={w} className="p-1.5">
                              <button
                                onClick={() =>
                                  setActiveCell(isSelected ? null : { rank, wait: w })
                                }
                                className={`w-full text-right p-2.5 rounded-xl border transition ${
                                  isSelected
                                    ? 'ring-2 ring-cyan-400 border-cyan-400 bg-slate-800'
                                    : isBest
                                    ? 'border-emerald-400/70 bg-emerald-500/15 hover:bg-emerald-500/20'
                                    : isPositive
                                    ? 'border-emerald-500/20 bg-emerald-500/5 hover:bg-emerald-500/15'
                                    : 'border-rose-500/20 bg-rose-500/5 hover:bg-rose-500/15'
                                }`}
                              >
                                <div className="flex items-center justify-end gap-1">
                                  {isBest && (
                                    <span className="text-[10px] font-sans font-bold text-amber-300">BEST</span>
                                  )}
                                  <span
                                    className={`font-bold text-xs ${
                                      isPositive ? 'text-emerald-400' : 'text-rose-400'
                                    }`}
                                  >
                                    {isPositive ? '+' : ''}₹{cell.totalPnl.toFixed(0)}
                                  </span>
                                </div>
                                <div className="text-[10px] text-slate-400 mt-0.5">
                                  {cell.winRate.toFixed(0)}% W ({cell.wins}/{cell.count})
                                </div>
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* 5-Minute Time Window Profitability Pattern Bar Chart */}
          <div className="bg-slate-900/80 p-5 rounded-2xl border border-slate-800 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-cyan-400" />
                  5-Minute Time Decay &amp; Profit Curve Pattern (09:20 to 10:00 AM)
                </h3>
                <p className="text-xs text-slate-400">
                  Visualizing cumulative P&amp;L across every 5-minute exit interval to spot intraday peak momentum vs. theta decay.
                </p>
              </div>
              <span className="text-xs font-mono text-slate-400">
                Intervals: {selectedWindows.map(w => `${w}m`).join(' / ')}
              </span>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-3 items-end pt-2">
              {matrixSummary.windowTotals.map(wt => {
                const heightPct = Math.max(
                  14,
                  Math.round((Math.abs(wt.totalPnl) / matrixSummary.maxAbsWindowPnl) * 100)
                );
                const isPos = wt.totalPnl >= 0;
                return (
                  <div
                    key={wt.wait}
                    className="bg-slate-950 p-3 rounded-xl border border-slate-800 flex flex-col items-center gap-2"
                  >
                    <span
                      className={`text-xs font-mono font-bold tabular-nums ${
                        isPos ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {isPos ? '+' : ''}₹{wt.totalPnl.toFixed(0)}
                    </span>
                    <div className="w-full h-24 bg-slate-900 rounded-lg flex items-end justify-center p-1.5">
                      <div
                        className={`w-full rounded ${isPos ? 'bg-emerald-500/80' : 'bg-rose-500/80'}`}
                        style={{ height: `${heightPct}%` }}
                      />
                    </div>
                    <div className="text-center font-mono">
                      <div className="text-xs font-bold text-white">{wt.wait}m</div>
                      <div className="text-[10px] text-slate-500">
                        {formatExitTimeFromWaitMinutes(wt.wait).slice(0, 5)} · {wt.winRate.toFixed(0)}%W
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Detailed Combination Ledger */}
          <div className="bg-slate-900/80 rounded-2xl border border-slate-800 overflow-hidden">
            <div className="p-4 border-b border-slate-800 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white">
                  Combination Execution Ledger ({filteredRuns.length} rows)
                </h3>
                <p className="text-xs text-slate-400">
                  {activeCell
                    ? `Filtered to Rank #${activeCell.rank} · ${activeCell.wait}m Hold (${formatExitTimeFromWaitMinutes(activeCell.wait).slice(0, 5)})`
                    : 'All evaluated Date × Rank × Time Window runs with Underlying Stock & PE prices'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5">
                  <Filter className="w-3.5 h-3.5 text-slate-400" />
                  <select
                    value={ledgerRankFilter}
                    onChange={e => {
                      setActiveCell(null);
                      setLedgerRankFilter(e.target.value === 'all' ? 'all' : Number(e.target.value));
                    }}
                    className="bg-transparent text-slate-200 focus:outline-none"
                  >
                    <option value="all" className="bg-slate-900">All Ranks</option>
                    {selectedRanks.map(r => (
                      <option key={r} value={r} className="bg-slate-900">Rank #{r}</option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  <select
                    value={ledgerWindowFilter}
                    onChange={e => {
                      setActiveCell(null);
                      setLedgerWindowFilter(e.target.value === 'all' ? 'all' : Number(e.target.value));
                    }}
                    className="bg-transparent text-slate-200 focus:outline-none"
                  >
                    <option value="all" className="bg-slate-900">All Windows</option>
                    {selectedWindows.map(w => (
                      <option key={w} value={w} className="bg-slate-900">
                        {w}m ({formatExitTimeFromWaitMinutes(w).slice(0, 5)})
                      </option>
                    ))}
                  </select>
                </div>

                <input
                  type="text"
                  placeholder="Filter stock or date..."
                  value={ledgerSearch}
                  onChange={e => setLedgerSearch(e.target.value)}
                  className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-xs text-slate-200 w-44"
                />
              </div>
            </div>

            <div className="overflow-x-auto max-h-[460px]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-950/70 text-slate-400 border-b border-slate-800 sticky top-0 font-medium">
                    <th className="p-3">Date</th>
                    <th className="p-3">Rank</th>
                    <th className="p-3">Underlying Stock (Open → Exit)</th>
                    <th className="p-3">Traded PE Contract</th>
                    <th className="p-3 text-center">Wait Window</th>
                    <th className="p-3 text-right">PE Entry</th>
                    <th className="p-3 text-right">PE Exit</th>
                    <th className="p-3 text-right">Net P&amp;L</th>
                    <th className="p-3 text-right">Return %</th>
                    <th className="p-3 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                  {filteredRuns.map(r => (
                    <tr key={r.id} className="hover:bg-slate-800/50 transition">
                      <td className="p-3 text-slate-300">{r.date}</td>
                      <td className="p-3 text-cyan-300 font-bold">#{r.rank}</td>
                      <td className="p-3">
                        <div className="font-sans font-semibold text-white">
                          {r.underlyingSymbol} <span className="text-emerald-400 font-mono text-[11px]">+{r.gapPct}%</span>
                        </div>
                        <div className="text-[11px] text-slate-400">
                          ₹{r.underlyingOpen.toFixed(1)} → ₹{r.underlyingExitSpot.toFixed(1)}
                        </div>
                      </td>
                      <td className="p-3 text-slate-200 font-sans">
                        <div>{r.peSymbol}</div>
                        <div className="text-[10px] text-slate-500 font-mono">Lot: {r.lotSize}</div>
                      </td>
                      <td className="p-3 text-center text-slate-200">
                        {r.waitMinutes}m ({r.exitTime.slice(0, 5)})
                      </td>
                      <td className="p-3 text-right text-slate-300">₹{r.peEntryPrice.toFixed(2)}</td>
                      <td className="p-3 text-right text-slate-200">₹{r.peExitPrice.toFixed(2)}</td>
                      <td className={`p-3 text-right font-bold ${r.netPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {r.netPnl >= 0 ? '+' : ''}₹{r.netPnl.toFixed(2)}
                      </td>
                      <td className={`p-3 text-right ${r.returnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {r.returnPct >= 0 ? '+' : ''}{r.returnPct.toFixed(2)}%
                      </td>
                      <td className="p-3 text-center font-sans">
                        <button
                          onClick={() => {
                            onApplyCombination(r.waitMinutes, [r.rank]);
                            setAppliedBanner(
                              `Applied Rank #${r.rank} with ${r.waitMinutes}m hold (${r.exitTime.slice(0, 5)} IST) to Strategy Settings.`
                            );
                            setTimeout(() => setAppliedBanner(null), 5000);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-emerald-500/20 hover:text-emerald-300 text-slate-300 text-[11px] font-medium transition inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          Use Rule
                          <ArrowRight className="w-3 h-3" />
                        </button>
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
  );
}
