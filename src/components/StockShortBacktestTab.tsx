import React, { useState } from 'react';
import { apiFetch as fetch } from '../utils/apiClient';
import {
  TrendingDown,
  Play,
  Download,
  AlertCircle,
  BarChart3,
  Clock,
  CheckCircle2,
  X,
  Eye
} from 'lucide-react';

interface StockShortBacktestTabProps {
  sessionToken: string;
  isLiveConfigured: boolean;
  onGoToConfig: () => void;
}

interface MinuteCandle {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  below_open: boolean;
}

interface StockShortTrade {
  id: string;
  date: string;
  rank: number;
  symbol: string;
  data_source: string;
  latest_candle_time: string;
  prev_close: number;
  open_price: number;
  gap_pct: number;
  entry_mode: 'open_0916' | 'open_break';
  entry_triggered: boolean;
  entry_time: string;
  entry_price: number;
  exit_time: string;
  exit_price: number;
  virtual_qty: number;
  short_pnl: number;
  short_return_pct: number;
  drop_from_open_pct: number;
  closed_below_open_at_exit: boolean;
  open_broken_in_window: boolean;
  open_broken_in_45m: boolean;
  first_low_break_time: string | null;
  first_close_break_time: string | null;
  max_drop_45m_pct: number;
  max_rise_45m_pct: number;
  checkpoints: Record<
    string,
    {
      time: string;
      price: number;
      dropFromOpenPct: number;
      shortReturnPct: number;
      shortPnl: number;
      belowOpen: boolean;
    }
  >;
  minute_candles: MinuteCandle[];
}

export default function StockShortBacktestTab({
  sessionToken,
  isLiveConfigured,
  onGoToConfig
}: StockShortBacktestTabProps) {
  const todayIso = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().split('T')[0];
  const twoWeeksAgoIso = new Date(Date.now() + 5.5 * 3600 * 1000 - 14 * 86400 * 1000).toISOString().split('T')[0];

  const [startDate, setStartDate] = useState(twoWeeksAgoIso);
  const [endDate, setEndDate] = useState(todayIso);
  const [selectedRanks, setSelectedRanks] = useState<number[]>([1, 2, 3]);
  const [waitMinutes, setWaitMinutes] = useState<number>(15);
  const [entryMode, setEntryMode] = useState<'open_0916' | 'open_break'>('open_0916');
  const [positionCapital, setPositionCapital] = useState<number>(100000);
  const [universe, setUniverse] = useState<'NIFTY_50' | 'SENSEX_30' | 'SENSEX_NON_COMMON' | 'COMBINED'>('COMBINED');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<any>(null);
  const [trades, setTrades] = useState<StockShortTrade[]>([]);
  const [missingDates, setMissingDates] = useState<string[]>([]);
  const [inspectTrade, setInspectTrade] = useState<StockShortTrade | null>(null);

  const toggleRank = (rank: number) => {
    setSelectedRanks(prev => {
      if (prev.includes(rank)) {
        return prev.length > 1 ? prev.filter(r => r !== rank) : prev;
      }
      return [...prev, rank].sort((a, b) => a - b);
    });
  };

  const handleRunBacktest = async () => {
    if (!sessionToken) {
      onGoToConfig();
      return;
    }
    setLoading(true);
    setSummary(null);
    setTrades([]);
    setMissingDates([]);
    setInspectTrade(null);
    setError(null);
    try {
      const resp = await fetch('/api/mstock/stock-short-backtest', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${sessionToken}`
        },
        body: JSON.stringify({
          startDate,
          endDate,
          selectedRanks,
          waitMinutes,
          entryMode,
          positionCapital,
          universe
        })
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || 'Backtest failed');
      }
      setSummary(data.summary);
      setTrades(data.trades || []);
      setMissingDates(data.missingDates || []);
    } catch (e: any) {
      setError(e?.message || 'Failed to run stock short backtest');
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadCsv = () => {
    if (trades.length === 0) return;
    const headers = [
      'Date',
      'DataSource',
      'LatestCandleTimeIST',
      'Rank',
      'Symbol',
      'PrevClose',
      'Open0915',
      'GapPct',
      'EntryTime',
      'EntryPrice',
      'ExitTime',
      'ExitPrice',
      'OpenBrokenInWindow',
      'FirstLowBreakTime',
      'FirstCloseBreakTime',
      'ClosedBelowOpenAtExit',
      'DropFromOpenPct',
      'ShortReturnPct',
      'ShortPnlINR',
      'MaxDrop45mPct',
      'MaxRise45mPct'
    ];
    const rows = trades.map(t =>
      [
        t.date,
        t.data_source,
        t.latest_candle_time,
        t.rank,
        t.symbol,
        t.prev_close,
        t.open_price,
        t.gap_pct,
        t.entry_time,
        t.entry_price,
        t.exit_time,
        t.exit_price,
        t.open_broken_in_window ? 'YES' : 'NO',
        t.first_low_break_time || '',
        t.first_close_break_time || '',
        t.closed_below_open_at_exit ? 'YES' : 'NO',
        t.drop_from_open_pct,
        t.short_return_pct,
        t.short_pnl,
        t.max_drop_45m_pct,
        t.max_rise_45m_pct
      ].join(',')
    );
    const blob = new Blob([[headers.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stock_short_pe_proxy_${startDate}_to_${endDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderSvgCandleChart = (trade: StockShortTrade) => {
    const candles = trade.minute_candles || [];
    if (candles.length === 0) return null;
    const w = 720;
    const h = 230;
    const padX = 48;
    const padY = 20;

    let minP = trade.open_price;
    let maxP = trade.open_price;
    for (const c of candles) {
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
    }
    const span = Math.max(0.5, maxP - minP);
    const pLow = minP - span * 0.08;
    const pHigh = maxP + span * 0.08;
    const scaleY = (p: number) => h - padY - ((p - pLow) / (pHigh - pLow)) * (h - padY * 2);
    const stepX = (w - padX * 1.5) / Math.max(1, candles.length);
    const openY = scaleY(trade.open_price);

    return (
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-56 bg-slate-950 rounded-xl border border-slate-800">
        {/* 09:15 Open reference line */}
        <line x1={padX} x2={w - 14} y1={openY} y2={openY} stroke="#f59e0b" strokeDasharray="5 4" strokeWidth="1.5" />
        <text x={8} y={Math.max(14, openY + 4)} fill="#fbbf24" fontSize="10" fontFamily="monospace">
          Open {trade.open_price.toFixed(1)}
        </text>
        {candles.map((c, idx) => {
          const x = padX + idx * stepX + stepX / 2;
          const yHigh = scaleY(c.high);
          const yLow = scaleY(c.low);
          const yOpen = scaleY(c.open);
          const yClose = scaleY(c.close);
          const isBear = c.close <= c.open;
          const brokeOpen = c.low < trade.open_price;
          const color = c.close < trade.open_price ? '#10b981' : isBear ? '#22d3ee' : '#f43f5e';
          const bodyTop = Math.min(yOpen, yClose);
          const bodyH = Math.max(2, Math.abs(yClose - yOpen));
          return (
            <g key={c.time}>
              <line x1={x} x2={x} y1={yHigh} y2={yLow} stroke={color} strokeWidth="1.2" />
              <rect
                x={x - Math.max(2.5, stepX * 0.34)}
                y={bodyTop}
                width={Math.max(5, stepX * 0.68)}
                height={bodyH}
                fill={color}
                opacity={brokeOpen ? 0.95 : 0.75}
                rx={1}
              />
              {idx % 10 === 0 && (
                <text x={x - 12} y={h - 5} fill="#64748b" fontSize="9" fontFamily="monospace">
                  {c.time.slice(0, 5)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    );
  };

  return (
    <div className="max-w-6xl mx-auto p-4 md:p-6 space-y-6">
      {/* Header & Configuration */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-3xl p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2.5">
              <TrendingDown className="w-6 h-6 text-emerald-400" />
              Stock Short / PE-Direction Backtest (Historical Equity)
            </h2>
            <p className="text-xs text-slate-400 mt-1 max-w-3xl">
              Tests the exact same Top-Gainer fade logic directly on <strong>NSE Equity (-EQ) 1-minute historical candles</strong>—so you can backtest past months/years (even after NFO PE options expire) and verify whether Top Gainers that break below their <code className="text-amber-300">09:15 Open</code> keep falling over the 5–45 min window.
            </p>
          </div>
          {trades.length > 0 && (
            <button
              onClick={handleDownloadCsv}
              className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-emerald-300 border border-slate-700 shrink-0"
            >
              <Download className="w-4 h-4" />
              Export CSV
            </button>
          )}
        </div>

        <div role="note" className="rounded-xl border border-slate-700 bg-slate-950/70 px-4 py-3 text-xs text-slate-300">
          <strong className="text-cyan-300">Historical source:</strong> Results use date-matched MStock NSE equity candles for the selected dates and symbols; this is a historical PE-direction proxy, not option-price data or a live quote. Provider timestamps are not independently exchange-certified, and results are simulations.
        </div>

        {/* Universe Selector */}
        <div className="space-y-2">
          <div>
            <label className="text-xs font-medium text-slate-400">Stock universe</label>
            <p className="text-[11px] text-slate-500 mt-0.5">Sensex selections include non-common constituents such as ETERNAL and INDIGO.</p>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            {[
              { id: 'NIFTY_50', label: 'Nifty 50 (50)' },
              { id: 'SENSEX_30', label: 'Sensex 30 (30)' },
              { id: 'SENSEX_NON_COMMON', label: 'Sensex Non-Common Only' },
              { id: 'COMBINED', label: 'Nifty 50 + Sensex 30 Union' }
            ].map(u => (
              <button
                key={u.id}
                type="button"
                onClick={() => setUniverse(u.id as any)}
                aria-pressed={universe === u.id}
                className={`px-3 py-2 rounded-xl text-xs font-semibold border transition text-left ${
                  universe === u.id
                    ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                    : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-slate-200'
                }`}
              >
                {u.label}
              </button>
            ))}
          </div>
        </div>

        {/* Inputs */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-400">Start Date (NSE Historical)</label>
            <input
              type="date"
              value={startDate}
              onChange={e => setStartDate(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-400">End Date</label>
            <input
              type="date"
              value={endDate}
              onChange={e => setEndDate(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-400">Entry trigger</label>
            <select
              value={entryMode}
              onChange={e => setEntryMode(e.target.value as 'open_0916' | 'open_break')}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
            >
              <option value="open_0916">Fixed entry at 09:16 (PE mirror)</option>
              <option value="open_break">Wait for a break below the 09:15 open (Low &lt; Open)</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-400">Notional Capital / Trade (₹)</label>
            <input
              type="number"
              min={10000}
              step={10000}
              value={positionCapital}
              onChange={e => setPositionCapital(Number(e.target.value) || 100000)}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
            />
          </div>
        </div>

        {/* Rank Picker & Duration */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
          <div className="space-y-2">
            <label className="text-xs font-medium text-slate-400">
              Top Gainer Ranks to Test (at 09:15 AM)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {[1, 2, 3, 4, 5, 6].map(r => (
                <button
                  key={r}
                  onClick={() => toggleRank(r)}
                  aria-pressed={selectedRanks.includes(r)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition border ${
                    selectedRanks.includes(r)
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                      : 'bg-slate-950 text-slate-500 border-slate-800 hover:text-slate-300'
                  }`}
                >
                  Rank #{r}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-slate-400">
                Hold Duration: <span className="text-cyan-300 font-bold">{waitMinutes} mins</span> (Exit {`${Math.floor((9 * 60 + 15 + waitMinutes) / 60).toString().padStart(2, '0')}:${((9 * 60 + 15 + waitMinutes) % 60).toString().padStart(2, '0')}`} IST)
              </label>
              <div className="flex gap-1">
                {[5, 10, 15, 20, 30, 45].map(m => (
                  <button
                    key={m}
                    onClick={() => setWaitMinutes(m)}
                    aria-pressed={waitMinutes === m}
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                      waitMinutes === m ? 'bg-cyan-500 text-slate-950' : 'bg-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    {m}m
                  </button>
                ))}
              </div>
            </div>
            <input
              type="range"
              min={5}
              max={45}
              step={1}
              value={waitMinutes}
              aria-label="Hold duration in minutes"
              onChange={e => setWaitMinutes(Number(e.target.value))}
              className="w-full accent-cyan-400"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          {isLiveConfigured && sessionToken ? (
            <button
              onClick={handleRunBacktest}
              disabled={loading}
              className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition disabled:opacity-50"
            >
              <Play className="w-4 h-4" />
              {loading ? 'Analyzing MStock NSE Equity Candles...' : 'Run Historical Equity Short Backtest'}
            </button>
          ) : (
            <button
              onClick={onGoToConfig}
              className="px-5 py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-xs font-semibold"
            >
              Connect MStock Session in Configuration First
            </button>
          )}
          <span className="text-[11px] text-slate-500">
            All fetched NSE daily &amp; 1-min candles automatically save to SQLite for instant repeat tests.
          </span>
        </div>

        {!summary && !loading && !error && (
          <div className="bg-slate-900/50 border border-slate-800 rounded-2xl p-4 text-sm text-slate-400">
            Backtest results will appear here after a run. This historical analysis does not place broker orders.
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Results & Open-Break Correlation */}
      {summary && (
        <>
          {/* Open-Price Break Insight */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4">
              <div className="text-[11px] text-slate-400">Triggered Signals ({summary.waitMinutes}m)</div>
              <div className="text-2xl font-bold text-white mt-1">
                {summary.triggeredTrades} <span className="text-xs font-normal text-slate-500">/ {summary.totalSignals}</span>
              </div>
              <div className="text-xs text-emerald-400 mt-1">Win Rate: {summary.winRatePct}%</div>
            </div>

            <div className="bg-slate-900/80 border border-emerald-500/30 rounded-2xl p-4">
              <div className="text-[11px] text-emerald-300 font-semibold">When 09:15 Open BROKE</div>
              <div className="text-2xl font-bold text-emerald-400 mt-1">
                {summary.openBreakAnalysis.followThroughRatePct}% <span className="text-xs font-normal text-slate-400">closed down</span>
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                {summary.openBreakAnalysis.brokenContinuedDownCount}/{summary.openBreakAnalysis.brokenCount} trades stayed below Open (Avg drop {summary.openBreakAnalysis.avgDropWhenBrokenPct}%)
              </div>
            </div>

            <div className="bg-slate-900/80 border border-amber-500/30 rounded-2xl p-4">
              <div className="text-[11px] text-amber-300 font-semibold">When 09:15 Open HELD</div>
              <div className="text-2xl font-bold text-amber-300 mt-1">
                {summary.openBreakAnalysis.heldCount} <span className="text-xs font-normal text-slate-400">never broke Open</span>
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                Avg move vs Open: {summary.openBreakAnalysis.avgMoveWhenHeldPct >= 0 ? `-${summary.openBreakAnalysis.avgMoveWhenHeldPct}%` : `+${Math.abs(summary.openBreakAnalysis.avgMoveWhenHeldPct)}% (rallied)`}
              </div>
            </div>

            <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4">
              <div className="text-[11px] text-slate-400">Simulated Short P&amp;L (₹{summary.positionCapital.toLocaleString()}/trade)</div>
              <div className={`text-2xl font-bold mt-1 ${summary.totalShortPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {summary.totalShortPnl >= 0 ? '+' : ''}₹{summary.totalShortPnl.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">Avg drop vs Open: {summary.avgDropFromOpenPct}%</div>
            </div>
          </div>

          {/* 5-45 Min Duration Comparison Matrix */}
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-cyan-400" />
              5–45 Minute Duration Matrix (All Selected Gainers)
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              {(summary.durationSummary || []).map((d: any) => (
                <div
                  key={d.waitMinutes}
                  className={`rounded-xl p-3 border ${
                    d.waitMinutes === summary.waitMinutes
                      ? 'bg-cyan-500/10 border-cyan-500/40'
                      : 'bg-slate-950/70 border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-bold text-white">
                    <span>{d.waitMinutes}m</span>
                    <span className="text-[10px] font-mono text-slate-400">{d.exitTime.slice(0, 5)}</span>
                  </div>
                  <div className="text-xs text-emerald-400 font-semibold mt-1">{d.belowOpenRatePct}% below Open</div>
                  <div className="text-[11px] text-slate-400">Avg: {d.avgDropFromOpenPct}%</div>
                  <div className={`text-[11px] font-mono font-semibold mt-0.5 ${d.totalShortPnl >= 0 ? 'text-emerald-300' : 'text-rose-400'}`}>
                    {d.totalShortPnl >= 0 ? '+' : ''}₹{Math.round(d.totalShortPnl).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Trade Ledger */}
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950/70 text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="px-3 py-3">Date / Source Candle</th>
                  <th className="px-3 py-3">Rank</th>
                  <th className="px-3 py-3">Stock</th>
                  <th className="px-3 py-3 text-right">Gap %</th>
                  <th className="px-3 py-3 text-right">09:15 Open</th>
                  <th className="px-3 py-3">Open Break?</th>
                  <th className="px-3 py-3 text-right">Exit ({summary.waitMinutes}m)</th>
                  <th className="px-3 py-3 text-right">Drop vs Open</th>
                  <th className="px-3 py-3 text-right">Max Fade (45m)</th>
                  <th className="px-3 py-3 text-right">Short P&amp;L</th>
                  <th className="px-3 py-3 text-center">Chart</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-slate-200">
                {trades.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="px-4 py-8 text-center text-slate-500">
                      No trade rows were returned for this run.
                    </td>
                  </tr>
                ) : trades.map(t => (
                  <tr key={t.id} className="hover:bg-slate-800/40">
                    <td className="px-3 py-2.5 font-mono">
                      <div>{t.date}</div>
                      <div className="text-[10px] text-slate-500">{t.data_source} · {t.latest_candle_time} IST</div>
                    </td>
                    <td className="px-3 py-2.5 font-bold text-cyan-300">#{t.rank}</td>
                    <td className="px-3 py-2.5 font-bold text-white">{t.symbol}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-emerald-400">+{t.gap_pct}%</td>
                    <td className="px-3 py-2.5 text-right font-mono">₹{t.open_price.toFixed(2)}</td>
                    <td className="px-3 py-2.5">
                      {t.open_broken_in_window ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[11px] font-semibold">
                          <CheckCircle2 className="w-3 h-3" />
                          {t.first_low_break_time?.slice(0, 5)}
                        </span>
                      ) : (
                        <span className="text-[11px] text-amber-400">Held above Open</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono">₹{t.exit_price.toFixed(2)}</td>
                    <td className={`px-3 py-2.5 text-right font-mono font-semibold ${t.drop_from_open_pct > 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {t.drop_from_open_pct > 0 ? `+${t.drop_from_open_pct}% down` : `${t.drop_from_open_pct}%`}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-cyan-300">{t.max_drop_45m_pct}%</td>
                    <td className={`px-3 py-2.5 text-right font-mono font-bold ${t.short_pnl > 0 ? 'text-emerald-400' : t.short_pnl < 0 ? 'text-rose-400' : 'text-slate-400'}`}>
                      {t.entry_triggered ? `${t.short_pnl >= 0 ? '+' : ''}₹${t.short_pnl.toLocaleString()}` : 'Skipped'}
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <button
                        onClick={() => setInspectTrade(t)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] text-cyan-300"
                      >
                        <Eye className="w-3 h-3" />
                        View 45m
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {missingDates.length > 0 && (
            <div className="text-[11px] text-slate-500 px-1">
              Skipped sessions: {missingDates.slice(0, 8).join('; ')}
            </div>
          )}
        </>
      )}

      {/* 45-Min Chart & Candle Inspection Modal */}
      {inspectTrade && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-4xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto relative">
            <button
              onClick={() => setInspectTrade(null)}
              className="absolute top-5 right-5 p-1.5 rounded-full bg-slate-800 text-slate-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>

            <div>
              <div className="flex items-center gap-2">
                <BarChart3 className="w-5 h-5 text-emerald-400" />
                <h3 className="text-lg font-bold text-white">
                  {inspectTrade.symbol} · {inspectTrade.date} (Rank #{inspectTrade.rank}, +{inspectTrade.gap_pct}% Gap)
                </h3>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                09:15 Open: <strong className="text-amber-300">₹{inspectTrade.open_price.toFixed(2)}</strong> · First Open Break:{' '}
                <strong className="text-emerald-300">{inspectTrade.first_low_break_time || 'Never in 45m'}</strong> · Close &lt; Open:{' '}
                <strong>{inspectTrade.first_close_break_time || 'Never in 45m'}</strong> · Max 45m Drop: <strong>{inspectTrade.max_drop_45m_pct}%</strong>
              </p>
              <p className="text-[11px] text-slate-500">Source: {inspectTrade.data_source}, market date {inspectTrade.date}, last candle {inspectTrade.latest_candle_time} IST.</p>
            </div>

            {renderSvgCandleChart(inspectTrade)}

            <div className="flex flex-wrap gap-2 text-[11px]">
              {['5m', '10m', '15m', '20m', '30m', '45m'].map(k => {
                const cp = inspectTrade.checkpoints[k];
                if (!cp) return null;
                return (
                  <div key={k} className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5">
                    <span className="text-slate-400 font-semibold">{k} ({cp.time.slice(0, 5)}): </span>
                    <span className={cp.belowOpen ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                      ₹{cp.price.toFixed(2)} ({cp.dropFromOpenPct >= 0 ? `-${cp.dropFromOpenPct}%` : `+${Math.abs(cp.dropFromOpenPct)}%`})
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="max-h-56 overflow-y-auto border border-slate-800 rounded-xl">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-slate-950 text-slate-400 sticky top-0">
                  <tr>
                    <th className="px-3 py-2">Time</th>
                    <th className="px-3 py-2 text-right">Open</th>
                    <th className="px-3 py-2 text-right">High</th>
                    <th className="px-3 py-2 text-right">Low</th>
                    <th className="px-3 py-2 text-right">Close</th>
                    <th className="px-3 py-2 text-right">vs 09:15 Open</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono">
                  {inspectTrade.minute_candles.map(c => {
                    const diffPct = inspectTrade.open_price > 0
                      ? ((c.close - inspectTrade.open_price) / inspectTrade.open_price) * 100
                      : 0;
                    return (
                      <tr key={c.time} className={c.below_open ? 'bg-emerald-500/5' : ''}>
                        <td className="px-3 py-1.5 text-slate-300">{c.time}</td>
                        <td className="px-3 py-1.5 text-right">{c.open.toFixed(2)}</td>
                        <td className="px-3 py-1.5 text-right">{c.high.toFixed(2)}</td>
                        <td className={`px-3 py-1.5 text-right ${c.low < inspectTrade.open_price ? 'text-amber-300' : ''}`}>
                          {c.low.toFixed(2)}
                        </td>
                        <td className="px-3 py-1.5 text-right font-semibold">{c.close.toFixed(2)}</td>
                        <td className={`px-3 py-1.5 text-right ${diffPct < 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {diffPct >= 0 ? `+${diffPct.toFixed(2)}%` : `${diffPct.toFixed(2)}%`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
