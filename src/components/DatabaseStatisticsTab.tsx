import React, { useEffect, useState } from 'react';
import { AlertCircle, Calendar, CheckCircle2, Database, RefreshCw } from 'lucide-react';
import { apiFetch as fetch } from '../utils/apiClient';
import { formatOracleDateDisplay, formatOracleMonthDisplay } from '../utils/oracleDateDisplay';

interface DatabaseTableStats {
  exists: boolean;
  rows: number;
  availableDays: number;
  minDate: string | null;
  maxDate: string | null;
  monthlyCoverage: Array<{ month: string; availableDays: number }>;
  schemaCompatible?: boolean;
  schemaError?: string;
}

interface DatabaseStatsResponse {
  ok: boolean;
  configured: boolean;
  connected: boolean;
  rawTablesReady: boolean;
  tables: Record<string, DatabaseTableStats>;
  error?: string;
}

const TABLE_DETAILS = [
  { name: 'RAW_MSTOCK_CANDLES', label: 'MStock candles', dateLabel: 'Trade date', description: 'Intraday and daily candle records' },
  { name: 'RAW_MSTOCK_OHLC', label: 'MStock daily OHLC', dateLabel: 'Trade date', description: 'Daily open, high, low, and close records' },
  { name: 'RAW_MSTOCK_SCRIP_MASTER', label: 'MStock ScripMaster', dateLabel: 'Snapshot date', description: 'Archived instrument master snapshots' },
  { name: 'RAW_MSTOCK_QUOTES', label: 'MStock quotes', dateLabel: 'Quote timestamp', description: 'Persisted quote snapshots with a provider timestamp' },
  { name: 'RAW_NSE_BSE_BHAVCOPY', label: 'NSE / BSE Bhavcopy', dateLabel: 'Trade date', description: 'Imported exchange bhavcopy rows' },
  { name: 'RAW_INGESTION_RUNS', label: 'Ingestion runs', dateLabel: 'Trade date', description: 'Database ingestion audit records' }
] as const;

function formatCount(value: number | undefined): string {
  return Number(value || 0).toLocaleString('en-IN');
}

function formatCoverage(table: DatabaseTableStats | undefined): string {
  if (!table?.minDate || !table.maxDate) return '—';
  const minDate = formatOracleDateDisplay(table.minDate);
  const maxDate = formatOracleDateDisplay(table.maxDate);
  return table.minDate === table.maxDate ? minDate : `${minDate} — ${maxDate}`;
}

function getMonthlyCoverage(table: DatabaseTableStats | undefined): Array<{ month: string; availableDays: number }> {
  if (!table?.minDate || !table.maxDate) return [];
  const [startYear, startMonth] = table.minDate.slice(0, 7).split('-').map(Number);
  const [endYear, endMonth] = table.maxDate.slice(0, 7).split('-').map(Number);
  const firstMonth = startYear * 12 + startMonth - 1;
  const lastMonth = endYear * 12 + endMonth - 1;
  if (!Number.isFinite(firstMonth) || !Number.isFinite(lastMonth) || lastMonth < firstMonth) return [];

  const availableDaysByMonth = new Map((table.monthlyCoverage || []).map(item => [item.month, item.availableDays]));
  return Array.from({ length: lastMonth - firstMonth + 1 }, (_, index) => {
    const monthIndex = firstMonth + index;
    const month = `${Math.floor(monthIndex / 12)}-${String(monthIndex % 12 + 1).padStart(2, '0')}`;
    return { month, availableDays: availableDaysByMonth.get(month) || 0 };
  });
}

export default function DatabaseStatisticsTab() {
  const [stats, setStats] = useState<DatabaseStatsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncedAt, setSyncedAt] = useState<string | null>(null);

  const syncStats = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/db/stats', { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok || !data?.ok) throw new Error(data?.error || 'Could not load database statistics.');
      setStats(data as DatabaseStatsResponse);
      setSyncedAt(new Date().toISOString());
    } catch (syncError: any) {
      setError(syncError?.message || 'Could not sync database statistics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void syncStats();
  }, []);

  const tableStats = TABLE_DETAILS.map(table => ({ ...table, stats: stats?.tables?.[table.name] }));
  const totalRows = tableStats.reduce((sum, table) => sum + Number(table.stats?.rows || 0), 0);
  const tablesWithData = tableStats.filter(table => table.stats?.exists && Number(table.stats.rows) > 0).length;
  const tablesWithDates = tableStats.filter(table => table.stats?.exists && Number(table.stats.availableDays) > 0).length;
  const isConnected = Boolean(stats?.configured && stats?.connected);
  const connectionLabel = !stats
    ? loading ? 'Checking OCI…' : 'Status unavailable'
    : !stats.configured ? 'Not Configured' : stats.connected ? 'OCI Connected' : 'OCI Unavailable';

  return (
    <div className="max-w-6xl mx-auto p-4 md:p-6 space-y-6">
      <header className="bg-slate-900/80 border border-slate-800 rounded-3xl p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <Database className="w-6 h-6 text-cyan-400" />
            <h2 className="text-xl font-bold text-white">Database Statistics</h2>
          </div>
          <p className="mt-1 text-xs text-slate-400 max-w-2xl">
            Current row counts and date coverage for the OCI raw data tables.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
            isConnected
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
          }`}>
            {isConnected ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
            {connectionLabel}
          </span>
          <button
            type="button"
            onClick={() => void syncStats()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Syncing Stats…' : 'Sync Stats'}
          </button>
        </div>
      </header>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      {stats?.error && (
        <div role="alert" className={`rounded-xl border px-4 py-3 text-xs ${
          stats.configured
            ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
            : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
        }`}>
          {stats.error}
        </div>
      )}

      <section aria-label="Database summary" className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-[11px] text-slate-400">Raw records</div>
          <div className="mt-1 text-2xl font-bold font-mono text-white">{loading && !stats ? '…' : isConnected ? formatCount(totalRows) : '—'}</div>
          <div className="mt-1 text-[10px] text-slate-500">Across the six tracked raw tables</div>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-[11px] text-slate-400">Tables containing data</div>
          <div className="mt-1 text-2xl font-bold font-mono text-white">{isConnected ? tablesWithData : '—'} <span className="text-sm text-slate-500">/ {TABLE_DETAILS.length}</span></div>
          <div className="mt-1 text-[10px] text-slate-500">Existing tables with at least one row</div>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-[11px] text-slate-400">Tables with date coverage</div>
          <div className="mt-1 text-2xl font-bold font-mono text-white">{isConnected ? tablesWithDates : '—'} <span className="text-sm text-slate-500">/ {TABLE_DETAILS.length}</span></div>
          <div className="mt-1 text-[10px] text-slate-500">At least one distinct data date recorded</div>
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-800 px-4 py-3">
          <div>
            <h3 className="text-sm font-bold text-white">Per-table data coverage</h3>
            <p className="mt-0.5 text-[10px] text-slate-500">Date counts are distinct dates present in each table, not a guarantee of complete rows for every symbol. The date range shows only the first and last dates; red monthly chips mark months with no dates.</p>
          </div>
          <div className="flex items-center gap-1.5 text-[10px] text-slate-500">
            <Calendar className="h-3.5 w-3.5" />
            {syncedAt ? `Last synced ${new Date(syncedAt).toLocaleString()}` : 'Not synced yet'}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px] text-left text-xs">
            <thead className="bg-slate-950/70 text-[10px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Table</th>
                <th className="px-4 py-3 text-right">Rows</th>
                <th className="px-4 py-3 text-right">Distinct dates</th>
                <th className="px-4 py-3">Available date range</th>
                <th className="px-4 py-3">Monthly coverage</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-slate-200">
              {tableStats.map(table => {
                const monthlyCoverage = getMonthlyCoverage(table.stats);
                const tableStatus = !stats
                  ? loading ? 'Loading…' : 'Unavailable'
                  : !stats.configured
                    ? 'Not configured'
                    : !stats.connected
                      ? 'Unavailable'
                      : table.stats?.schemaCompatible === false
                        ? 'Schema mismatch'
                        : !table.stats?.exists
                          ? 'Missing'
                          : !table.stats.rows
                            ? 'Empty'
                            : !table.stats.availableDays
                              ? 'No date coverage'
                              : 'Available';
                const statusClass = tableStatus === 'Available'
                  ? 'text-emerald-300'
                  : tableStatus === 'Missing' || tableStatus === 'Schema mismatch'
                    ? 'text-rose-300'
                    : 'text-amber-300';
                return (
                  <tr key={table.name} className="hover:bg-slate-800/30">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-white">{table.label}</div>
                      <div className="mt-0.5 font-mono text-[10px] text-slate-500">{table.name} · {table.dateLabel}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono">{formatCount(table.stats?.rows)}</td>
                    <td className="px-4 py-3 text-right font-mono">{formatCount(table.stats?.availableDays)}</td>
                    <td className="px-4 py-3 font-mono text-slate-300">{formatCoverage(table.stats)}</td>
                    <td className="px-4 py-3">
                      {monthlyCoverage.length ? (
                        <div className="flex max-w-[420px] flex-wrap gap-1" aria-label={`${table.label} monthly date coverage`}>
                          {monthlyCoverage.map(month => (
                            <span
                              key={month.month}
                              title={`${formatOracleMonthDisplay(month.month)}: ${month.availableDays} distinct date(s)`}
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${month.availableDays
                                ? 'bg-slate-800 text-slate-300'
                                : 'bg-rose-500/10 text-rose-300'
                              }`}
                            >
                              {formatOracleMonthDisplay(month.month)}: {month.availableDays}
                            </span>
                          ))}
                        </div>
                      ) : '—'}
                    </td>
                    <td className={`px-4 py-3 font-semibold ${statusClass}`} title={table.stats?.schemaError || table.description}>
                      {tableStatus}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <p className="text-[10px] text-slate-500">
        Dates are displayed as DD-MON-YY for readability; OCI storage and date queries are unchanged. Sync Stats re-queries OCI and updates this summary only; it does not download, import, or modify market data.
      </p>
    </div>
  );
}