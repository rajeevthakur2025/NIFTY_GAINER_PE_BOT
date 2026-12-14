import React, { useEffect, useState } from 'react';
import {
  Database,
  RefreshCw,
  Download,
  Upload,
  Copy,
  Check,
  Search,
  Calendar,
  FileCode2,
  Layers,
  AlertCircle,
  CheckCircle2,
  HardDrive,
  PlugZap
} from 'lucide-react';

interface MarketDatabaseTabProps {
  sessionToken: string;
  isLiveConfigured: boolean;
  onGoToConfig: () => void;
}

type DbDialect = 'sqlite' | 'postgres' | 'oracle';
type SubView = 'explorer' | 'migration' | 'import';

const EXPORT_TABLES = [
  'MARKET_CANDLES',
  'INSTRUMENTS',
  'SCRIP_MASTER_SNAPSHOT',
  'CORPORATE_ACTIONS',
  'INGESTION_RUNS'
] as const;

export default function MarketDatabaseTab({
  sessionToken,
  isLiveConfigured,
  onGoToConfig
}: MarketDatabaseTabProps) {
  const [subView, setSubView] = useState<SubView>('explorer');
  const [stats, setStats] = useState<any>(null);
  const [loadingStats, setLoadingStats] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Explorer state
  const [symbolFilter, setSymbolFilter] = useState('');
  const [timeframeFilter, setTimeframeFilter] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [candles, setCandles] = useState<any[]>([]);
  const [instruments, setInstruments] = useState<any[]>([]);
  const [explorerMode, setExplorerMode] = useState<'candles' | 'instruments' | 'runs'>('candles');
  const [loadingQuery, setLoadingQuery] = useState(false);

  // Capture Daily state
  const todayIso = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().split('T')[0];
  const weekAgoIso = new Date(Date.now() + 5.5 * 3600 * 1000 - 14 * 86400 * 1000).toISOString().split('T')[0];
  const [captureStart, setCaptureStart] = useState(weekAgoIso);
  const [captureEnd, setCaptureEnd] = useState(todayIso);
  const [capturing, setCapturing] = useState(false);
  const [syncingCache, setSyncingCache] = useState(false);
  const [testingOracle, setTestingOracle] = useState(false);

  // Migration DDL state
  const [dialect, setDialect] = useState<DbDialect>('postgres');
  const [ddlText, setDdlText] = useState('');
  const [copiedDdl, setCopiedDdl] = useState(false);

  // CSV Import state
  const [csvText, setCsvText] = useState(
    'symbol,exchange,trade_date,timeframe,open,high,low,close,volume,open_interest,lot_size\nRELIANCE-EQ,NSE,2026-12-11,1D,1305.00,1322.50,1298.00,1316.40,6842100,0,500'
  );
  const [csvSource, setCsvSource] = useState('MANUAL_CSV');
  const [importingCsv, setImportingCsv] = useState(false);

  const loadStats = async () => {
    setLoadingStats(true);
    try {
      const r = await fetch('/api/db/stats');
      const d = await r.json();
      if (d.ok) setStats(d);
    } catch {
      // ignore
    } finally {
      setLoadingStats(false);
    }
  };

  const loadCandles = async () => {
    setLoadingQuery(true);
    try {
      const qs = new URLSearchParams();
      if (symbolFilter.trim()) qs.set('symbol', symbolFilter.trim());
      if (timeframeFilter) qs.set('timeframe', timeframeFilter);
      if (startDate) qs.set('startDate', startDate);
      if (endDate) qs.set('endDate', endDate);
      qs.set('limit', '200');
      const r = await fetch(`/api/db/candles?${qs.toString()}`);
      const d = await r.json();
      if (d.ok) setCandles(d.candles || []);
    } finally {
      setLoadingQuery(false);
    }
  };

  const loadInstruments = async () => {
    setLoadingQuery(true);
    try {
      const qs = new URLSearchParams();
      if (symbolFilter.trim()) qs.set('search', symbolFilter.trim());
      qs.set('limit', '150');
      const r = await fetch(`/api/db/instruments?${qs.toString()}`);
      const d = await r.json();
      if (d.ok) setInstruments(d.instruments || []);
    } finally {
      setLoadingQuery(false);
    }
  };

  const loadDdl = async (d: DbDialect) => {
    try {
      const r = await fetch(`/api/db/ddl?dialect=${d}`);
      const res = await r.json();
      if (res.ok) setDdlText(res.ddl || '');
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadStats();
    loadCandles();
  }, []);

  useEffect(() => {
    loadDdl(dialect);
  }, [dialect]);

  const handleSyncCache = async () => {
    setSyncingCache(true);
    setActionMsg(null);
    try {
      const r = await fetch('/api/db/sync-cache', { method: 'POST' });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Sync failed');
      setActionMsg({
        type: 'ok',
        text: `Synced ${d.scripFilesProcessed} ScripMaster snapshot(s) (${d.instrumentsUpserted} instruments) and ${d.candleFilesProcessed} candle file(s) (${d.candlesWritten} bars) into SQLite.`
      });
      await Promise.all([loadStats(), loadCandles(), loadInstruments()]);
    } catch (e: any) {
      setActionMsg({ type: 'err', text: e?.message || 'Cache sync failed' });
    } finally {
      setSyncingCache(false);
    }
  };

  const handleTestOracleConnection = async () => {
    setTestingOracle(true);
    setActionMsg(null);
    try {
      const r = await fetch('/api/db/oracle/test', { method: 'POST' });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Oracle connection test failed');
      setActionMsg({
        type: 'ok',
        text: d.message || `Connected to Oracle Cloud Lakehouse (${d.latencyMs} ms).`
      });
    } catch (e: any) {
      setActionMsg({
        type: 'err',
        text: e?.message || 'Oracle connection test failed'
      });
    } finally {
      setTestingOracle(false);
    }
  };

  const handleCaptureDaily = async () => {
    if (!sessionToken) {
      onGoToConfig();
      return;
    }
    setCapturing(true);
    setActionMsg(null);
    try {
      const r = await fetch('/api/db/capture-daily', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-mstock-session': sessionToken
        },
        body: JSON.stringify({
          startDate: captureStart,
          endDate: captureEnd,
          refreshScripMaster: false
        })
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Capture failed');
      setActionMsg({
        type: 'ok',
        text: `Archived ${d.candlesStored} daily (1D) candles across ${d.symbolsStored} Nifty 50 stocks (${d.startDate} → ${d.endDate}).`
      });
      await Promise.all([loadStats(), loadCandles(), loadInstruments()]);
    } catch (e: any) {
      setActionMsg({ type: 'err', text: e?.message || 'Daily capture failed' });
    } finally {
      setCapturing(false);
    }
  };

  const handleImportCsv = async () => {
    setImportingCsv(true);
    setActionMsg(null);
    try {
      const r = await fetch('/api/db/import-csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csvText, dataSource: csvSource })
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Import failed');
      setActionMsg({
        type: 'ok',
        text: `Imported ${d.candlesWritten} candle row(s) across ${d.instrumentsCount} instrument(s) into SQLite.`
      });
      await Promise.all([loadStats(), loadCandles(), loadInstruments()]);
    } catch (e: any) {
      setActionMsg({ type: 'err', text: e?.message || 'CSV import failed' });
    } finally {
      setImportingCsv(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setCsvText(reader.result);
    };
    reader.readAsText(file);
  };

  const formatBytes = (bytes: number) => {
    if (!bytes) return '0 KB';
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <div className="max-w-6xl mx-auto p-4 md:p-6 space-y-6">
      {/* Header */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-3xl p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <Database className="w-6 h-6 text-emerald-400" />
            <h2 className="text-xl font-bold text-white">Market Candle SQLite Vault</h2>
          </div>
          <p className="text-xs text-slate-400 max-w-2xl">
            Stores daily (<code className="text-cyan-300">1D</code>) &amp; intraday (<code className="text-cyan-300">1M</code>) OHLCV+OI candles alongside daily ScripMaster snapshots so expired contracts remain queryable. Schema is strict ANSI SQL for 1:1 migration to <strong>PostgreSQL</strong> or <strong>Oracle</strong>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleTestOracleConnection}
            disabled={testingOracle}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-xs font-semibold border border-amber-500/30 transition disabled:opacity-50"
          >
            <PlugZap className={`w-3.5 h-3.5 ${testingOracle ? 'animate-pulse' : ''}`} />
            {testingOracle ? 'Testing Oracle...' : 'Test Oracle Connection'}
          </button>
          <button
            onClick={handleSyncCache}
            disabled={syncingCache}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 transition disabled:opacity-50"
          >
            <HardDrive className="w-3.5 h-3.5 text-cyan-400" />
            {syncingCache ? 'Syncing Cache...' : 'Sync Disk Cache → SQLite'}
          </button>
          <button
            onClick={loadStats}
            disabled={loadingStats}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium border border-slate-700 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingStats ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {actionMsg && (
        <div
          className={`flex items-start gap-2.5 p-3.5 rounded-2xl border text-xs ${
            actionMsg.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
          }`}
        >
          {actionMsg.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{actionMsg.text}</span>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4">
          <div className="text-[11px] text-slate-400">Stored Candles</div>
          <div className="text-xl font-bold text-white mt-1">
            {(stats?.counts?.candles ?? 0).toLocaleString()}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">
            {stats?.dateRange?.minDate ? `${stats.dateRange.minDate} → ${stats.dateRange.maxDate}` : 'No candles yet'}
          </div>
        </div>
        <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4">
          <div className="text-[11px] text-slate-400">Instruments Master</div>
          <div className="text-xl font-bold text-emerald-400 mt-1">
            {(stats?.counts?.instruments ?? 0).toLocaleString()}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">Retained across expiries</div>
        </div>
        <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4">
          <div className="text-[11px] text-slate-400">Daily Snapshots</div>
          <div className="text-xl font-bold text-cyan-400 mt-1">
            {(stats?.counts?.snapshots ?? 0).toLocaleString()}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">Token &amp; lot-size history</div>
        </div>
        <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4">
          <div className="text-[11px] text-slate-400">Ingestion Runs</div>
          <div className="text-xl font-bold text-white mt-1">
            {(stats?.counts?.ingestionRuns ?? 0).toLocaleString()}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">Audit trail records</div>
        </div>
        <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4 col-span-2 lg:col-span-1">
          <div className="text-[11px] text-slate-400">SQLite File Size</div>
          <div className="text-xl font-bold text-amber-400 mt-1">
            {formatBytes(stats?.fileSizeBytes ?? 0)}
          </div>
          <div className="text-[10px] text-slate-500 mt-1 truncate" title={stats?.dbPath || 'data/market_history.db'}>
            data/market_history.db
          </div>
        </div>
      </div>

      {/* Sub-Navigation */}
      <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
        <button
          onClick={() => setSubView('explorer')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition ${
            subView === 'explorer'
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
              : 'bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800'
          }`}
        >
          <Search className="w-3.5 h-3.5" />
          Candle &amp; Instrument Explorer
        </button>
        <button
          onClick={() => setSubView('import')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition ${
            subView === 'import'
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
              : 'bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800'
          }`}
        >
          <Calendar className="w-3.5 h-3.5" />
          Capture Daily &amp; Import CSV
        </button>
        <button
          onClick={() => setSubView('migration')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition ${
            subView === 'migration'
              ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
              : 'bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800'
          }`}
        >
          <FileCode2 className="w-3.5 h-3.5" />
          Oracle / PostgreSQL Migration &amp; DDL
        </button>
      </div>

      {/* View 1: Explorer */}
      {subView === 'explorer' && (
        <div className="space-y-4">
          <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4 flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Symbol / Underlying</label>
              <input
                type="text"
                value={symbolFilter}
                onChange={e => setSymbolFilter(e.target.value)}
                placeholder="RELIANCE, COALINDIA..."
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white w-44"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Timeframe</label>
              <select
                value={timeframeFilter}
                onChange={e => setTimeframeFilter(e.target.value)}
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white"
              >
                <option value="">All (1D + 1M)</option>
                <option value="1D">1D (Daily)</option>
                <option value="1M">1M (1-Min)</option>
                <option value="5M">5M</option>
                <option value="15M">15M</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">From Date</label>
              <input
                type="date"
                value={startDate}
                onChange={e => setStartDate(e.target.value)}
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">To Date</label>
              <input
                type="date"
                value={endDate}
                onChange={e => setEndDate(e.target.value)}
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white"
              />
            </div>
            <button
              onClick={() => (explorerMode === 'instruments' ? loadInstruments() : loadCandles())}
              disabled={loadingQuery}
              className="px-4 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition"
            >
              {loadingQuery ? 'Querying...' : 'Query SQLite'}
            </button>

            <div className="ml-auto flex gap-1.5">
              {(['candles', 'instruments', 'runs'] as const).map(mode => (
                <button
                  key={mode}
                  onClick={() => {
                    setExplorerMode(mode);
                    if (mode === 'instruments' && instruments.length === 0) loadInstruments();
                  }}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold capitalize ${
                    explorerMode === mode
                      ? 'bg-slate-700 text-white'
                      : 'bg-slate-950 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {mode === 'runs' ? 'Ingestion Runs' : mode}
                </button>
              ))}
            </div>
          </div>

          {explorerMode === 'candles' && (
            <div className="bg-slate-900/70 border border-slate-800 rounded-2xl overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950/70 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="px-3 py-2.5">Symbol</th>
                    <th className="px-3 py-2.5">TF</th>
                    <th className="px-3 py-2.5">Timestamp (IST)</th>
                    <th className="px-3 py-2.5 text-right">Open</th>
                    <th className="px-3 py-2.5 text-right">High</th>
                    <th className="px-3 py-2.5 text-right">Low</th>
                    <th className="px-3 py-2.5 text-right">Close</th>
                    <th className="px-3 py-2.5 text-right">Volume</th>
                    <th className="px-3 py-2.5 text-right">OI</th>
                    <th className="px-3 py-2.5">Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-slate-200">
                  {candles.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                        No stored candles match this filter yet. Click <strong>Sync Disk Cache → SQLite</strong>, capture Nifty 50 daily bars, or run a backtest to populate.
                      </td>
                    </tr>
                  ) : (
                    candles.map((c, i) => (
                      <tr key={`${c.instrument_id}-${c.candle_ts_ist}-${i}`} className="hover:bg-slate-800/40">
                        <td className="px-3 py-2 font-mono text-emerald-300">{c.trading_symbol}</td>
                        <td className="px-3 py-2 font-mono text-cyan-300">{c.timeframe}</td>
                        <td className="px-3 py-2 font-mono text-slate-300">{c.candle_ts_ist}</td>
                        <td className="px-3 py-2 text-right font-mono">{Number(c.open_price).toFixed(2)}</td>
                        <td className="px-3 py-2 text-right font-mono">{Number(c.high_price).toFixed(2)}</td>
                        <td className="px-3 py-2 text-right font-mono">{Number(c.low_price).toFixed(2)}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-white">{Number(c.close_price).toFixed(2)}</td>
                        <td className="px-3 py-2 text-right font-mono text-slate-400">{Number(c.volume).toLocaleString()}</td>
                        <td className="px-3 py-2 text-right font-mono text-slate-400">{Number(c.open_interest).toLocaleString()}</td>
                        <td className="px-3 py-2 text-slate-400">{c.data_source}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {explorerMode === 'instruments' && (
            <div className="bg-slate-900/70 border border-slate-800 rounded-2xl overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950/70 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="px-3 py-2.5">Instrument ID</th>
                    <th className="px-3 py-2.5">Segment</th>
                    <th className="px-3 py-2.5">Underlying</th>
                    <th className="px-3 py-2.5">Expiry</th>
                    <th className="px-3 py-2.5 text-right">Strike</th>
                    <th className="px-3 py-2.5 text-right">Lot Size</th>
                    <th className="px-3 py-2.5 text-right">Stored Bars</th>
                    <th className="px-3 py-2.5">Coverage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-slate-200">
                  {instruments.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                        No instruments stored yet.
                      </td>
                    </tr>
                  ) : (
                    instruments.map(inst => (
                      <tr key={inst.instrument_id} className="hover:bg-slate-800/40">
                        <td className="px-3 py-2 font-mono text-emerald-300">{inst.instrument_id}</td>
                        <td className="px-3 py-2 text-slate-300">{inst.segment_type}</td>
                        <td className="px-3 py-2 font-semibold">{inst.underlying_symbol}</td>
                        <td className="px-3 py-2 font-mono text-slate-400">{inst.expiry_date || '—'}</td>
                        <td className="px-3 py-2 text-right font-mono">{inst.strike_price ?? '—'}</td>
                        <td className="px-3 py-2 text-right font-mono text-amber-300">{inst.lot_size}</td>
                        <td className="px-3 py-2 text-right font-mono">{inst.stored_candles}</td>
                        <td className="px-3 py-2 font-mono text-slate-400">
                          {inst.first_date ? `${inst.first_date} → ${inst.last_date}` : 'ScripMaster only'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {explorerMode === 'runs' && (
            <div className="bg-slate-900/70 border border-slate-800 rounded-2xl overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950/70 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="px-3 py-2.5">Run ID</th>
                    <th className="px-3 py-2.5">Trade Date</th>
                    <th className="px-3 py-2.5">Type</th>
                    <th className="px-3 py-2.5">Source</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5 text-right">Instruments</th>
                    <th className="px-3 py-2.5 text-right">Candles Written</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-slate-200">
                  {(stats?.recentRuns || []).length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                        No ingestion runs recorded yet.
                      </td>
                    </tr>
                  ) : (
                    (stats?.recentRuns || []).map((run: any) => (
                      <tr key={run.run_id} className="hover:bg-slate-800/40">
                        <td className="px-3 py-2 font-mono text-slate-400">{run.run_id}</td>
                        <td className="px-3 py-2 font-mono">{run.trade_date}</td>
                        <td className="px-3 py-2 text-cyan-300">{run.run_type}</td>
                        <td className="px-3 py-2">{run.data_source}</td>
                        <td className="px-3 py-2">
                          <span className={run.status === 'SUCCESS' ? 'text-emerald-400' : 'text-amber-400'}>
                            {run.status}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right font-mono">{run.instruments_count}</td>
                        <td className="px-3 py-2 text-right font-mono">{run.candles_written}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* View 2: Capture & Import */}
      {subView === 'import' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* MStock Daily Capture */}
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Calendar className="w-4 h-4 text-emerald-400" />
              Capture Nifty 50 Daily Candles (1D) from MStock
            </h3>
            <p className="text-xs text-slate-400">
              Fetches and persists daily <code className="text-cyan-300">1D</code> bars for all 50 Nifty constituents into <code className="text-cyan-300">MARKET_CANDLES</code> alongside ScripMaster metadata.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Start Date</label>
                <input
                  type="date"
                  value={captureStart}
                  onChange={e => setCaptureStart(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">End Date</label>
                <input
                  type="date"
                  value={captureEnd}
                  onChange={e => setCaptureEnd(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
            </div>
            {isLiveConfigured && sessionToken ? (
              <button
                onClick={handleCaptureDaily}
                disabled={capturing}
                className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition disabled:opacity-50"
              >
                {capturing ? 'Fetching & Storing Daily Candles...' : 'Fetch & Store Nifty 50 Daily Candles'}
              </button>
            ) : (
              <button
                onClick={onGoToConfig}
                className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30 text-xs font-semibold transition"
              >
                Connect MStock Session in Configuration to Capture Live Data
              </button>
            )}
          </div>

          {/* CSV Import */}
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Upload className="w-4 h-4 text-cyan-400" />
                Import Daily / Historical Candle CSV
              </h3>
              <label className="cursor-pointer px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 border border-slate-700">
                Load .csv File
                <input type="file" accept=".csv,text/csv" onChange={handleFileUpload} className="hidden" />
              </label>
            </div>
            <div className="flex items-center gap-3">
              <label className="text-[11px] text-slate-400">Source Tag:</label>
              <input
                type="text"
                value={csvSource}
                onChange={e => setCsvSource(e.target.value)}
                className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-white w-36"
              />
              <span className="text-[11px] text-slate-500">e.g. NSE_BHAV, ANGELONE, DHAN</span>
            </div>
            <textarea
              value={csvText}
              onChange={e => setCsvText(e.target.value)}
              rows={5}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-[11px] font-mono text-slate-200"
            />
            <button
              onClick={handleImportCsv}
              disabled={importingCsv}
              className="w-full py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold transition disabled:opacity-50"
            >
              {importingCsv ? 'Importing Rows...' : 'Import CSV Rows into SQLite'}
            </button>
          </div>
        </div>
      )}

      {/* View 3: Migration & DDL */}
      {subView === 'migration' && (
        <div className="space-y-5">
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Layers className="w-4 h-4 text-cyan-400" />
                  Target Database Schema DDL (1:1 Migration)
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  All table, column, and constraint names are &le; 30 characters with portable ANSI/ISO types and zero SQLite-specific <code className="text-cyan-300">AUTOINCREMENT</code> or <code className="text-cyan-300">ROWID</code> dependencies.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(['postgres', 'oracle', 'sqlite'] as DbDialect[]).map(d => (
                  <button
                    key={d}
                    onClick={() => setDialect(d)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold uppercase ${
                      dialect === d
                        ? 'bg-cyan-500 text-slate-950'
                        : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-white'
                    }`}
                  >
                    {d === 'postgres' ? 'PostgreSQL' : d === 'oracle' ? 'Oracle' : 'SQLite'}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => {
                  navigator.clipboard.writeText(ddlText);
                  setCopiedDdl(true);
                  setTimeout(() => setCopiedDdl(false), 1800);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 border border-slate-700"
              >
                {copiedDdl ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedDdl ? 'Copied DDL' : 'Copy DDL'}
              </button>
              <a
                href={`/api/db/ddl?dialect=${dialect}&download=1`}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-cyan-300 border border-slate-700"
              >
                <Download className="w-3.5 h-3.5" />
                Download schema_{dialect}.sql
              </a>
            </div>

            <pre className="bg-slate-950 border border-slate-800 rounded-xl p-4 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-80">
              {ddlText}
            </pre>
          </div>

          {/* Portable Data Export */}
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-white">Export Table Data for PostgreSQL / Oracle Import</h3>
            <p className="text-xs text-slate-400">
              Export any table in standard ANSI <code className="text-cyan-300">INSERT INTO ...</code> SQL (compatible with <code className="text-cyan-300">psql</code> and Oracle SQL Developer / SQL*Plus) or CSV for <code className="text-cyan-300">\copy</code> / <code className="text-cyan-300">SQL*Loader</code>.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {EXPORT_TABLES.map(tbl => (
                <div
                  key={tbl}
                  className="bg-slate-950 border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-2"
                >
                  <span className="text-xs font-mono text-slate-200">{tbl}</span>
                  <div className="flex gap-1.5">
                    <a
                      href={`/api/db/export?table=${tbl}&format=sql`}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-cyan-300"
                    >
                      .SQL
                    </a>
                    <a
                      href={`/api/db/export?table=${tbl}&format=csv`}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-emerald-300"
                    >
                      .CSV
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
