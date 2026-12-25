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
  PlugZap,
  ShieldCheck
} from 'lucide-react';
import { apiFetch as fetch } from '../utils/apiClient';
import { formatOracleDateDisplay, formatOracleDateTimeDisplay } from '../utils/oracleDateDisplay';

interface MarketDatabaseTabProps {
  sessionToken: string;
  isLiveConfigured: boolean;
  onGoToConfig: () => void;
}

type DbDialect = 'oracle-raw' | 'oracle-curated';
type OracleConnectionMode = 'tls' | 'mtls';
type SubView = 'explorer' | 'import' | 'migration';

const EXPORT_RAW_TABLES = [
  'RAW_MSTOCK_CANDLES',
  'RAW_MSTOCK_OHLC',
  'RAW_MSTOCK_SCRIP_MASTER',
  'RAW_MSTOCK_QUOTES',
  'RAW_NSE_BSE_BHAVCOPY',
  'RAW_INGESTION_RUNS'
] as const;

interface RawDbStats {
  configured: boolean;
  connected: boolean;
  rawTablesReady: boolean;
  tables: Record<string, { exists: boolean; rows: number; schemaCompatible?: boolean; schemaError?: string }>;
  dateRange: { minDate: string | null; maxDate: string | null };
  recentRuns: any[];
  error?: string;
}

export default function MarketDatabaseTab({
  sessionToken,
  isLiveConfigured,
  onGoToConfig
}: MarketDatabaseTabProps) {
  const [subView, setSubView] = useState<SubView>('explorer');
  const [stats, setStats] = useState<RawDbStats | null>(null);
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
  const [queryError, setQueryError] = useState<string | null>(null);

  // Capture Daily & OCI Actions state
  const todayIso = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().split('T')[0];
  const weekAgoIso = new Date(Date.now() + 5.5 * 3600 * 1000 - 14 * 86400 * 1000).toISOString().split('T')[0];
  const [captureStart, setCaptureStart] = useState(weekAgoIso);
  const [captureEnd, setCaptureEnd] = useState(todayIso);
  const [capturing, setCapturing] = useState(false);
  const [syncingCache, setSyncingCache] = useState(false);
  const [testingOracle, setTestingOracle] = useState(false);
  const [initializingRaw, setInitializingRaw] = useState(false);
  const [oracleConnectionMode, setOracleConnectionMode] = useState<OracleConnectionMode>('tls');

  // Schema DDL state
  const [dialect, setDialect] = useState<DbDialect>('oracle-raw');
  const [ddlText, setDdlText] = useState('');
  const [copiedDdl, setCopiedDdl] = useState(false);

  // CSV Import state
  const [csvText, setCsvText] = useState(
    'symbol,exchange,trade_date,timeframe,open,high,low,close,volume,open_interest,lot_size'
  );
  const [csvSource, setCsvSource] = useState('MANUAL_CSV');
  const [importingCsv, setImportingCsv] = useState(false);

  const loadStats = async () => {
    setLoadingStats(true);
    try {
      const r = await fetch('/api/db/stats');
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Could not load OCI Raw Table statistics.');
      setStats(d);
    } catch {
      setStats(null);
    } finally {
      setLoadingStats(false);
    }
  };

  const loadCandles = async () => {
    setLoadingQuery(true);
    setCandles([]);
    setInstruments([]);
    setQueryError(null);
    try {
      const qs = new URLSearchParams();
      if (symbolFilter.trim()) qs.set('symbol', symbolFilter.trim());
      if (timeframeFilter) qs.set('timeframe', timeframeFilter);
      if (startDate) qs.set('startDate', startDate);
      if (endDate) qs.set('endDate', endDate);
      qs.set('limit', '200');
      const r = await fetch(`/api/db/candles?${qs.toString()}`);
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Could not query OCI RAW_MSTOCK_CANDLES.');
      setCandles(d.candles || []);
    } catch (e: any) {
      setCandles([]);
      setQueryError(e?.message || 'Could not query OCI RAW_MSTOCK_CANDLES.');
    } finally {
      setLoadingQuery(false);
    }
  };

  const loadInstruments = async () => {
    setLoadingQuery(true);
    setCandles([]);
    setInstruments([]);
    setQueryError(null);
    try {
      const qs = new URLSearchParams();
      if (symbolFilter.trim()) qs.set('search', symbolFilter.trim());
      qs.set('limit', '150');
      const r = await fetch(`/api/db/instruments?${qs.toString()}`);
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Could not query OCI RAW_MSTOCK_SCRIP_MASTER.');
      setInstruments(d.instruments || []);
    } catch (e: any) {
      setInstruments([]);
      setQueryError(e?.message || 'Could not query OCI RAW_MSTOCK_SCRIP_MASTER.');
    } finally {
      setLoadingQuery(false);
    }
  };

  const loadDdl = async (d: DbDialect) => {
    setDdlText('');
    try {
      const r = await fetch(`/api/db/ddl?dialect=${d}`);
      const res = await r.json();
      if (!r.ok || !res.ok) throw new Error(res.error || 'Could not load Oracle schema DDL.');
      setDdlText(res.ddl || '');
    } catch {
      setDdlText('');
    }
  };

  useEffect(() => {
    loadStats();
    loadCandles();
  }, []);

  useEffect(() => {
    loadDdl(dialect);
  }, [dialect]);

  const handleInitRawTables = async () => {
    setInitializingRaw(true);
    setActionMsg(null);
    try {
      const r = await fetch('/api/db/oracle/init-raw-tables', { method: 'POST' });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || d.message || 'Raw tables initialization failed');
      setActionMsg({
        type: 'ok',
        text: d.message || 'OCI Raw Tables initialized.'
      });
      await Promise.all([loadStats(), loadCandles()]);
    } catch (e: any) {
      setActionMsg({ type: 'err', text: e?.message || 'Could not create OCI raw tables.' });
    } finally {
      setInitializingRaw(false);
    }
  };

  const handleSyncCache = async () => {
    setSyncingCache(true);
    setActionMsg(null);
    try {
      const r = await fetch('/api/db/sync-cache', { method: 'POST' });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Sync failed');
      setActionMsg({
        type: 'ok',
        text: `Synced ${d.scripFilesProcessed} ScripMaster snapshot(s) (${d.instrumentsUpserted} instruments) and ${d.candleFilesProcessed} candle file(s) (${d.candlesWritten} bars) into OCI Raw Tables.`
      });
      await Promise.all([loadStats(), loadCandles(), loadInstruments()]);
    } catch (e: any) {
      setActionMsg({ type: 'err', text: e?.message || 'Cache sync to OCI failed' });
    } finally {
      setSyncingCache(false);
    }
  };

  const handleTestOracleConnection = async () => {
    setTestingOracle(true);
    setActionMsg(null);
    try {
      const r = await fetch('/api/db/oracle/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connectionMode: oracleConnectionMode })
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Oracle connection test failed');
      setActionMsg({
        type: 'ok',
        text: d.message || `Connected to Oracle Cloud (${d.latencyMs} ms).`
      });
      await loadStats();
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
        text: `Persisted ${d.candlesStored} daily (1D) candles across ${d.symbolsStored} Nifty 50 stocks into OCI RAW_MSTOCK_CANDLES (${d.startDate} → ${d.endDate}).`
      });
      await Promise.all([loadStats(), loadCandles(), loadInstruments()]);
    } catch (e: any) {
      setActionMsg({ type: 'err', text: e?.message || 'Daily capture to OCI failed' });
    } finally {
      setCapturing(false);
    }
  };

  const handleImportCsv = async () => {
    if (csvText.trim().split(/\r?\n/).filter(Boolean).length < 2) {
      setActionMsg({ type: 'err', text: 'Add at least one candle data row below the CSV header before importing.' });
      return;
    }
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
        text: `Imported ${d.candlesWritten} candle row(s) across ${d.instrumentsCount} instrument(s) into OCI RAW_MSTOCK_CANDLES.`
      });
      await Promise.all([loadStats(), loadCandles(), loadInstruments()]);
    } catch (e: any) {
      setActionMsg({ type: 'err', text: e?.message || 'CSV import to OCI failed' });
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

  const renderTableCard = (title: string, tableKey: string, subtitle: string) => {
    const info = stats?.tables?.[tableKey];
    const schemaMismatch = info?.schemaCompatible === false;
    return (
      <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[11px] font-semibold text-slate-400 truncate">{title}</div>
          <span
            className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
              info?.exists && !schemaMismatch
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : schemaMismatch
                ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
            }`}
          >
            {loadingStats ? '…' : schemaMismatch ? 'SCHEMA MISMATCH' : info?.exists ? 'READY' : 'MISSING'}
          </span>
        </div>
        <div className="text-xl font-bold text-white mt-1">
          {loadingStats ? 'Loading…' : info ? info.rows.toLocaleString() : '—'}
        </div>
        <div className="text-[10px] text-slate-500 mt-1 truncate" title={schemaMismatch ? info?.schemaError : subtitle}>
          {schemaMismatch ? info?.schemaError || 'Required column names or Oracle types do not match.' : subtitle}
        </div>
      </div>
    );
  };

  return (
    <div className="max-w-6xl mx-auto p-4 md:p-6 space-y-6">
      {/* Header */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-3xl p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <Database className="w-6 h-6 text-emerald-400" />
            <h2 className="text-xl font-bold text-white">OCI Raw Tables &amp; Market Lakehouse</h2>
          </div>
          <p className="text-xs text-slate-400 max-w-2xl">
            Create raw landing tables in Oracle Cloud Autonomous Database, including <code className="text-cyan-300">RAW_MSTOCK_*</code> and <code className="text-cyan-300">RAW_NSE_BSE_BHAVCOPY</code>, before persisting downloaded market data or importing local exchange archives.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Oracle connection security mode" className="flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-950 p-1">
            {(['tls', 'mtls'] as OracleConnectionMode[]).map(mode => (
              <button
                key={mode}
                type="button"
                onClick={() => setOracleConnectionMode(mode)}
                aria-pressed={oracleConnectionMode === mode}
                className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${
                  oracleConnectionMode === mode ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                }`}
              >
                {mode === 'tls' ? 'TLS' : 'mTLS wallet'}
              </button>
            ))}
          </div>
          <button
            onClick={handleTestOracleConnection}
            disabled={testingOracle}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-xs font-semibold border border-amber-500/30 transition disabled:opacity-50"
          >
            <PlugZap className={`w-3.5 h-3.5 ${testingOracle ? 'animate-pulse' : ''}`} />
            {testingOracle ? 'Testing OCI...' : `Test OCI (${oracleConnectionMode === 'mtls' ? 'mTLS' : 'TLS'})`}
          </button>
          <button
            onClick={handleInitRawTables}
            disabled={initializingRaw}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition disabled:opacity-50"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {initializingRaw ? 'Creating Raw Tables…' : 'Create Raw Tables in OCI'}
          </button>
          <button
            onClick={handleSyncCache}
            disabled={syncingCache}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 transition disabled:opacity-50"
          >
            <HardDrive className="w-3.5 h-3.5 text-cyan-400" />
            {syncingCache ? 'Syncing Cache...' : 'Sync Disk Cache → OCI'}
          </button>
          <button
            onClick={loadStats}
            disabled={loadingStats}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium border border-slate-700 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingStats ? 'animate-spin' : ''}`} />
            {loadingStats ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {stats && !stats.configured && (
        <div role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          <strong>OCI Not Configured:</strong> {stats.error || 'Set ORACLE_DB_USER, ORACLE_DB_PASSWORD, and ORACLE_DB_DSN in server .env to connect to Oracle Autonomous Database.'}
        </div>
      )}

      {stats && stats.configured && stats.error && (
        <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          <strong>OCI Connection Notice:</strong> {stats.error}
        </div>
      )}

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
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
        {renderTableCard(
          'RAW_MSTOCK_CANDLES',
          'RAW_MSTOCK_CANDLES',
          stats?.dateRange?.minDate
            ? `${formatOracleDateDisplay(stats.dateRange.minDate)} → ${formatOracleDateDisplay(stats.dateRange.maxDate)}`
            : 'Intraday / candle OHLCV bars'
        )}
        {renderTableCard('RAW_MSTOCK_OHLC', 'RAW_MSTOCK_OHLC', 'Daily date/OHLC rows (no volume)')}
        {renderTableCard('RAW_MSTOCK_SCRIP_MASTER', 'RAW_MSTOCK_SCRIP_MASTER', 'NSE / NFO tokens & lot sizes')}
        {renderTableCard('RAW_MSTOCK_QUOTES', 'RAW_MSTOCK_QUOTES', 'LTP & OHLC quote payloads')}
        {renderTableCard('RAW_NSE_BSE_BHAVCOPY', 'RAW_NSE_BSE_BHAVCOPY', 'NSE EQ/FO and BSE EOD bhavcopy rows')}
        {renderTableCard('RAW_INGESTION_RUNS', 'RAW_INGESTION_RUNS', 'Batch audit history')}
        <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4 col-span-2 lg:col-span-1">
          <div className="text-[11px] text-slate-400">OCI Schema Status</div>
          <div className={`text-lg font-bold mt-1 ${stats?.rawTablesReady ? 'text-emerald-400' : 'text-amber-400'}`}>
            {loadingStats
              ? 'Checking…'
              : !stats?.configured
              ? 'Not Configured'
              : !stats?.connected
              ? 'Disconnected'
              : stats.rawTablesReady
              ? 'Raw Tables Ready'
              : stats.tables?.RAW_NSE_BSE_BHAVCOPY?.schemaCompatible === false
              ? 'Schema Mismatch'
              : 'Create Raw Tables'}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">Oracle Autonomous DB</div>
        </div>
      </div>

      {/* Sub-Navigation */}
      <div role="group" aria-label="Market database views" className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
        <button
          onClick={() => setSubView('explorer')}
          aria-pressed={subView === 'explorer'}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition ${
            subView === 'explorer'
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
              : 'bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800'
          }`}
        >
          <Search className="w-3.5 h-3.5" />
          Raw Table Explorer
        </button>
        <button
          onClick={() => setSubView('import')}
          aria-pressed={subView === 'import'}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition ${
            subView === 'import'
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
              : 'bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800'
          }`}
        >
          <Calendar className="w-3.5 h-3.5" />
          Capture &amp; CSV → OCI
        </button>
        <button
          onClick={() => setSubView('migration')}
          aria-pressed={subView === 'migration'}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition ${
            subView === 'migration'
              ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
              : 'bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800'
          }`}
        >
          <FileCode2 className="w-3.5 h-3.5" />
          OCI DDL &amp; Export
        </button>
      </div>

      {/* View 1: Explorer */}
      {subView === 'explorer' && (
        <div className="space-y-4" aria-busy={loadingQuery}>
          <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4 flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Symbol / Underlying</label>
              <input
                type="text"
                value={symbolFilter}
                onChange={e => setSymbolFilter(e.target.value)}
                placeholder="RELIANCE, COALINDIA..."
                aria-label="Filter by symbol or underlying"
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white w-full sm:w-44"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Timeframe</label>
              <select
                value={timeframeFilter}
                onChange={e => setTimeframeFilter(e.target.value)}
                aria-label="Filter by timeframe"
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
                aria-label="Filter from date"
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">To Date</label>
              <input
                type="date"
                value={endDate}
                onChange={e => setEndDate(e.target.value)}
                aria-label="Filter to date"
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white"
              />
            </div>
            <button
              onClick={() => (explorerMode === 'instruments' ? loadInstruments() : explorerMode === 'runs' ? loadStats() : loadCandles())}
              disabled={loadingQuery || loadingStats}
              className="px-4 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition disabled:opacity-50"
            >
              {loadingQuery || loadingStats ? 'Querying…' : 'Query OCI'}
            </button>

            <div className="ml-auto flex gap-1.5">
              {(['candles', 'instruments', 'runs'] as const).map(mode => (
                <button
                  key={mode}
                  onClick={() => {
                    setExplorerMode(mode);
                    setQueryError(null);
                    if (mode === 'instruments' && instruments.length === 0) loadInstruments();
                  }}
                  aria-pressed={explorerMode === mode}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold capitalize ${
                    explorerMode === mode
                      ? 'bg-slate-700 text-white'
                      : 'bg-slate-950 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {mode === 'runs' ? 'Ingestion Runs' : mode === 'candles' ? 'RAW_MSTOCK_CANDLES' : 'RAW_SCRIP_MASTER'}
                </button>
              ))}
            </div>
          </div>

          {queryError && (
            <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
              {queryError}
            </div>
          )}

          {explorerMode === 'candles' && (
            <div className="bg-slate-900/70 border border-slate-800 rounded-2xl overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950/70 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="px-3 py-2.5">Symbol</th>
                    <th className="px-3 py-2.5">Token</th>
                    <th className="px-3 py-2.5">TF</th>
                    <th className="px-3 py-2.5">Timestamp (IST)</th>
                    <th className="px-3 py-2.5 text-right">Open</th>
                    <th className="px-3 py-2.5 text-right">High</th>
                    <th className="px-3 py-2.5 text-right">Low</th>
                    <th className="px-3 py-2.5 text-right">Close</th>
                    <th className="px-3 py-2.5 text-right">Volume</th>
                    <th className="px-3 py-2.5">Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-slate-200">
                  {candles.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                        {loadingQuery
                          ? 'Querying OCI RAW_MSTOCK_CANDLES…'
                          : 'No rows in OCI RAW_MSTOCK_CANDLES for these filters. Create raw tables first and persist data via Data Downloader or CSV import.'}
                      </td>
                    </tr>
                  ) : (
                    candles.map((c, i) => (
                      <tr key={`${c.symbol_token}-${c.candle_ts_ist}-${i}`} className="hover:bg-slate-800/40">
                        <td className="px-3 py-2 font-mono text-emerald-300">{c.trading_symbol}</td>
                        <td className="px-3 py-2 font-mono text-slate-400">{c.symbol_token}</td>
                        <td className="px-3 py-2 font-mono text-cyan-300">{c.timeframe}</td>
                        <td className="px-3 py-2 font-mono text-slate-300">{formatOracleDateTimeDisplay(c.candle_ts_ist)}</td>
                        <td className="px-3 py-2 text-right font-mono">{Number(c.open_price).toFixed(2)}</td>
                        <td className="px-3 py-2 text-right font-mono">{Number(c.high_price).toFixed(2)}</td>
                        <td className="px-3 py-2 text-right font-mono">{Number(c.low_price).toFixed(2)}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-white">{Number(c.close_price).toFixed(2)}</td>
                        <td className="px-3 py-2 text-right font-mono text-slate-400">{Number(c.volume).toLocaleString()}</td>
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
                    <th className="px-3 py-2.5">Snapshot Date</th>
                    <th className="px-3 py-2.5">Exchange</th>
                    <th className="px-3 py-2.5">Token</th>
                    <th className="px-3 py-2.5">Trading Symbol</th>
                    <th className="px-3 py-2.5">Underlying</th>
                    <th className="px-3 py-2.5">Expiry</th>
                    <th className="px-3 py-2.5 text-right">Strike</th>
                    <th className="px-3 py-2.5 text-right">Lot Size</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-slate-200">
                  {instruments.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                        {loadingQuery ? 'Querying OCI RAW_MSTOCK_SCRIP_MASTER…' : 'No ScripMaster rows found in OCI yet.'}
                      </td>
                    </tr>
                  ) : (
                    instruments.map((inst, i) => (
                      <tr key={`${inst.exchange_code}-${inst.symbol_token}-${i}`} className="hover:bg-slate-800/40">
                        <td className="px-3 py-2 font-mono text-slate-400">{formatOracleDateDisplay(inst.snapshot_date)}</td>
                        <td className="px-3 py-2 text-slate-300">{inst.exchange_code}</td>
                        <td className="px-3 py-2 font-mono text-cyan-300">{inst.symbol_token}</td>
                        <td className="px-3 py-2 font-mono text-emerald-300">{inst.trading_symbol}</td>
                        <td className="px-3 py-2 font-semibold">{inst.underlying_symbol}</td>
                        <td className="px-3 py-2 font-mono text-slate-400">{formatOracleDateDisplay(inst.expiry_date)}</td>
                        <td className="px-3 py-2 text-right font-mono">{inst.strike_price ?? '—'}</td>
                        <td className="px-3 py-2 text-right font-mono text-amber-300">{inst.lot_size}</td>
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
                    <th className="px-3 py-2.5">Trade Date</th>
                    <th className="px-3 py-2.5">Run Type</th>
                    <th className="px-3 py-2.5">Target Table</th>
                    <th className="px-3 py-2.5">Source</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5 text-right">Instruments</th>
                    <th className="px-3 py-2.5 text-right">Rows Written</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-slate-200">
                  {(stats?.recentRuns || []).length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                        No OCI ingestion runs recorded yet.
                      </td>
                    </tr>
                  ) : (
                    (stats?.recentRuns || []).map((run: any) => (
                      <tr key={run.run_id} className="hover:bg-slate-800/40">
                        <td className="px-3 py-2 font-mono">{formatOracleDateDisplay(run.trade_date)}</td>
                        <td className="px-3 py-2 text-cyan-300">{run.run_type}</td>
                        <td className="px-3 py-2 font-mono text-slate-300">{run.target_table}</td>
                        <td className="px-3 py-2">{run.data_source}</td>
                        <td className="px-3 py-2">
                          <span className={run.status === 'SUCCESS' ? 'text-emerald-400' : 'text-amber-400'}>
                            {run.status}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right font-mono">{run.instruments_count}</td>
                        <td className="px-3 py-2 text-right font-mono">{run.rows_written}</td>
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
              Capture Nifty 50 Daily Candles (1D) → OCI
            </h3>
            <p className="text-xs text-slate-400">
              Fetches daily <code className="text-cyan-300">1D</code> bars for all 50 Nifty constituents from MStock and persists them into OCI <code className="text-cyan-300">RAW_MSTOCK_CANDLES</code>.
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
                {capturing ? 'Persisting Daily Candles to OCI...' : 'Fetch & Persist Nifty 50 Daily Candles to OCI'}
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
                Import Candle CSV → OCI RAW_MSTOCK_CANDLES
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
              <span className="text-[11px] text-slate-500">e.g. NSE_BHAV, MSTOCK_CSV</span>
            </div>
            <textarea
              value={csvText}
              onChange={e => setCsvText(e.target.value)}
              rows={5}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-[11px] font-mono text-slate-200"
            />
            <button
              onClick={handleImportCsv}
              disabled={importingCsv || csvText.trim().split(/\r?\n/).filter(Boolean).length < 2}
              className="w-full py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold transition disabled:opacity-50"
            >
              {importingCsv ? 'Importing Rows to OCI...' : 'Import CSV Rows into OCI Raw Tables'}
            </button>
          </div>
        </div>
      )}

      {/* View 3: DDL & Export */}
      {subView === 'migration' && (
        <div className="space-y-5">
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Layers className="w-4 h-4 text-cyan-400" />
                  Oracle Cloud Autonomous DB Schema DDL
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Start with <strong className="text-emerald-300">Oracle Raw Tables</strong> first for fast, unblocked broker ingestion before promoting into Curated Lakehouse tables.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {([
                  { id: 'oracle-raw', label: 'Oracle Raw Tables (Phase 1)' },
                  { id: 'oracle-curated', label: 'Oracle Curated Lakehouse' }
                ] as const).map(item => (
                  <button
                    key={item.id}
                    onClick={() => setDialect(item.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                      dialect === item.id
                        ? 'bg-cyan-500 text-slate-950'
                        : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-white'
                    }`}
                  >
                    {item.label}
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
                Download oci_{dialect}.sql
              </a>
            </div>

            <pre className="bg-slate-950 border border-slate-800 rounded-xl p-4 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-80">
              {ddlText}
            </pre>
          </div>

          {/* OCI Data Export */}
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-white">Export OCI Raw Tables</h3>
            <p className="text-xs text-slate-400">
              Download rows directly from Oracle Cloud Raw Tables as <code className="text-cyan-300">.SQL</code> or <code className="text-cyan-300">.CSV</code>.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {EXPORT_RAW_TABLES.map(tbl => (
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
