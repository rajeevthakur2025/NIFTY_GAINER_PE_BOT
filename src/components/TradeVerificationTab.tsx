import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCheck, ChevronDown, ChevronRight, Download, RefreshCw, Shield } from 'lucide-react';
import { getIstDateString } from '../breakout/liveQuote';
import { readJsonApiResponse } from '../utils/apiResponse';
import { apiFetch as fetch } from '../utils/apiClient';
import {
  listTradeVerificationSnapshots,
  loadTradeVerificationSnapshot,
  type TradeVerificationSnapshotSummary
} from '../utils/tradeVerificationSnapshots';

interface TradeVerificationCandle {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface TradeVerificationRow {
  symbol: string;
  instrumentToken: string | null;
  previousCloseDate: string | null;
  previousClose: number | null;
  openingTime: string | null;
  openingPrice: number | null;
  openingPriceSource: '09:15 ONE_MINUTE' | 'MStock OHLC quote fallback' | 'ONE_DAY fallback' | null;
  openingLow: number | null;
  openingGapPct: number | null;
  openingDropPct: number | null;
  rank: number | null;
  candleCount: number;
  firstCandleTime: string | null;
  lastCandleTime: string | null;
  signalEligible: boolean;
  rejectionReason: string;
  dataError: string | null;
  candles: TradeVerificationCandle[];
}

interface TradeVerificationResponse {
  ok: boolean;
  marketDate: string;
  dataSource: string;
  requestedAt: string;
  totalSymbols: number;
  verifiedCount: number;
  missingCount: number;
  signalCount: number;
  selectedRanks: number[];
  openingDropThresholdPct: number;
  dataNotice: string;
  rows: TradeVerificationRow[];
  snapshotStorage?: { saved: boolean; id?: string; savedAt?: string; error?: string };
}

interface TradeVerificationTabProps {
  sessionToken: string | null;
  selectedRanks: number[];
  openingDropThresholdPct: number;
  entryStartTime: string;
  entryEndTime: string;
}

function escapeCsv(value: string | number | null | undefined): string {
  const text = value === null || value === undefined ? '' : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

function downloadCandleCsv(result: TradeVerificationResponse): void {
  const rows = [
    ['Market Date', 'Symbol', 'Rank', 'Previous Close Date', 'Previous Close', 'Opening Gap %', 'Candle Time IST', 'Open', 'High', 'Low', 'Close', 'Volume'],
    ...result.rows.flatMap(stock => stock.candles.map(candle => [
      result.marketDate,
      stock.symbol,
      stock.rank ?? '',
      stock.previousCloseDate ?? '',
      stock.previousClose ?? '',
      stock.openingGapPct ?? '',
      candle.time,
      candle.open,
      candle.high,
      candle.low,
      candle.close,
      candle.volume
    ]))
  ];
  const content = rows.map(row => row.map(escapeCsv).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `nifty50-trade-verification-${result.marketDate}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}

export default function TradeVerificationTab({
  sessionToken,
  selectedRanks: configuredRanks,
  openingDropThresholdPct: configuredThreshold,
  entryStartTime,
  entryEndTime
}: TradeVerificationTabProps) {
  const [marketDate, setMarketDate] = useState(getIstDateString());
  const [selectedRanks, setSelectedRanks] = useState(configuredRanks);
  const [threshold, setThreshold] = useState(configuredThreshold);
  const [result, setResult] = useState<TradeVerificationResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedSymbols, setExpandedSymbols] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<'all' | 'eligible' | 'excluded'>('all');
  const [savedSnapshots, setSavedSnapshots] = useState<TradeVerificationSnapshotSummary[]>([]);
  const [selectedSnapshotId, setSelectedSnapshotId] = useState('');
  const [snapshotLoading, setSnapshotLoading] = useState(false);
  const [snapshotListLoading, setSnapshotListLoading] = useState(true);
  const [snapshotMessage, setSnapshotMessage] = useState<string | null>(null);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const [loadedSnapshotId, setLoadedSnapshotId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    listTradeVerificationSnapshots()
      .then(snapshots => {
        if (active) setSavedSnapshots(snapshots);
      })
      .catch(storageError => {
        if (active) setSnapshotError(storageError?.message || 'Could not load saved audit history from the app folder.');
      })
      .finally(() => {
        if (active) setSnapshotListLoading(false);
      });
    return () => { active = false; };
  }, []);

  const sortedRows = useMemo(() => {
    const rows = result?.rows || [];
    return [...rows].sort((a, b) => {
      if (a.rank !== null && b.rank !== null) return a.rank - b.rank;
      if (a.rank !== null) return -1;
      if (b.rank !== null) return 1;
      return a.symbol.localeCompare(b.symbol);
    });
  }, [result]);

  const visibleRows = sortedRows.filter(row =>
    filter === 'all' || (filter === 'eligible' ? row.signalEligible : !row.signalEligible)
  );

  const toggleRank = (rank: number) => {
    setSelectedRanks(current => current.includes(rank)
      ? current.filter(item => item !== rank)
      : [...current, rank].sort((a, b) => a - b));
  };

  const runAudit = async () => {
    if (!sessionToken) {
      setError('Connect an MStock session before running this verification.');
      return;
    }
    if (!marketDate || selectedRanks.length === 0 || !Number.isFinite(threshold) || threshold < 0.01 || threshold > 5) {
      setError('Choose a market date, at least one rank, and an opening-drop threshold from 0.01% to 5.00%.');
      return;
    }
    setLoading(true);
    setError(null);
    setSnapshotMessage(null);
    setSnapshotError(null);
    setSelectedSnapshotId('');
    setResult(null);
    setLoadedSnapshotId(null);
    setExpandedSymbols(new Set());
    try {
      const response = await fetch('/api/mstock/trade-verification', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ marketDate, selectedRanks, openingDropThresholdPct: threshold })
      });
      const data = await readJsonApiResponse<TradeVerificationResponse & { error?: string }>(response, 'Trade verification');
      if (!response.ok || !data?.ok || !Array.isArray(data?.rows)) {
        throw new Error(data?.error || `Trade verification failed (HTTP ${response.status}).`);
      }
      setResult(data as TradeVerificationResponse);
      if (data.snapshotStorage?.saved && data.snapshotStorage.id) {
        setSelectedSnapshotId(data.snapshotStorage.id);
        setSnapshotMessage('Audit snapshot saved in the app data folder for later review.');
        try {
          setSavedSnapshots(await listTradeVerificationSnapshots());
        } catch (listError: any) {
          setSnapshotError(`Snapshot saved, but the history list could not be refreshed: ${listError?.message || 'storage unavailable.'}`);
        }
      } else {
        setSnapshotError(data.snapshotStorage?.error || 'Audit completed, but its snapshot could not be saved in the app data folder.');
      }
    } catch (requestError: any) {
      setError(requestError?.message || 'Could not load the NIFTY 50 verification data.');
    } finally {
      setLoading(false);
    }
  };

  const loadSavedSnapshot = async () => {
    if (!selectedSnapshotId) return;
    setSnapshotLoading(true);
    setSnapshotMessage(null);
    setSnapshotError(null);
    setError(null);
    try {
      const snapshot = await loadTradeVerificationSnapshot<TradeVerificationResponse>(selectedSnapshotId);
      setResult(snapshot.result);
      setMarketDate(snapshot.marketDate);
      setSelectedRanks(snapshot.selectedRanks);
      setThreshold(snapshot.openingDropThresholdPct);
      setExpandedSymbols(new Set());
      setFilter('all');
      setLoadedSnapshotId(snapshot.id);
      setSnapshotMessage('Saved snapshot loaded. No MStock request was made.');
    } catch (storageError: any) {
      setSnapshotError(storageError?.message || 'Could not load that saved audit snapshot.');
    } finally {
      setSnapshotLoading(false);
    }
  };

  const toggleExpanded = (symbol: string) => {
    setExpandedSymbols(current => {
      const next = new Set(current);
      if (next.has(symbol)) next.delete(symbol);
      else next.add(symbol);
      return next;
    });
  };

  return (
    <div className="mx-auto w-full max-w-[1500px] space-y-5 p-4 md:p-6">
      <section className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 md:p-6">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
          <div className="max-w-3xl">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-500/10 text-cyan-300">
                <CheckCheck className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-xl font-bold text-white">Trade Verification</h2>
                <p className="text-xs text-slate-400">Read-only replay of the NIFTY 50 equity selection and opening signal.</p>
              </div>
            </div>
            <p className="mt-4 rounded-xl border border-amber-500/25 bg-amber-500/5 px-4 py-3 text-xs leading-relaxed text-amber-100/90">
              This bot ranks the configured <strong>NSE NIFTY 50</strong> universe by 09:15 open versus previous close; it does not select from BSE market-wide top gainers. A qualifying equity signal is not proof that an order was placed: PE contract/option data, entry-window, automation, quote-depth, and server safety checks also apply.
            </p>
          </div>

          <div className="grid w-full gap-3 sm:grid-cols-2 xl:max-w-2xl">
            <label className="grid gap-1.5 text-[11px] font-medium text-slate-400">
              Market date (IST)
              <input
                type="date"
                value={marketDate}
                max={getIstDateString()}
                disabled={loading}
                onChange={event => setMarketDate(event.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white"
              />
            </label>
            <label className="grid gap-1.5 text-[11px] font-medium text-slate-400">
              Opening-drop threshold (%)
              <input
                type="number"
                min="0.01"
                max="5"
                step="0.01"
                value={threshold}
                disabled={loading}
                onChange={event => setThreshold(Number(event.target.value))}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 font-mono text-sm text-white"
              />
            </label>
            <div className="sm:col-span-2">
              <span className="mb-1.5 block text-[11px] font-medium text-slate-400">Rank(s) enabled in this audit</span>
              <div className="flex flex-wrap gap-2">
                {[1, 2, 3, 4].map(rank => (
                  <button
                    key={rank}
                    type="button"
                    disabled={loading}
                    aria-pressed={selectedRanks.includes(rank)}
                    onClick={() => toggleRank(rank)}
                    className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${selectedRanks.includes(rank)
                      ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-white'}`}
                  >
                    Rank #{rank}
                  </button>
                ))}
                <span className="self-center text-[10px] text-slate-500">Starts from current setting: #{configuredRanks.join(', #')} · {configuredThreshold.toFixed(2)}%; historical settings are not stored.</span>
              </div>
            </div>
            <div className="flex items-end sm:col-span-2 sm:justify-end">
              <button
                type="button"
                onClick={runAudit}
                disabled={!sessionToken || loading || selectedRanks.length === 0}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
              >
                {loading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Shield className="h-4 w-4" />}
                {loading ? 'Checking all 50 stocks…' : 'Run read-only audit'}
              </button>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
            <label className="grid gap-2 text-[11px] font-medium text-slate-400 sm:grid-cols-[1fr_auto] sm:items-end">
              <span className="grid gap-1.5">
                Saved audit snapshots · app folder
                <select
                  value={selectedSnapshotId}
                  disabled={snapshotListLoading || snapshotLoading || loading || savedSnapshots.length === 0}
                  onChange={event => setSelectedSnapshotId(event.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2.5 text-sm text-white disabled:opacity-50"
                >
                  <option value="">{snapshotListLoading ? 'Loading saved audits…' : 'Choose a saved audit to reopen'}</option>
                  {savedSnapshots.map(snapshot => (
                    <option key={snapshot.id} value={snapshot.id}>
                      {snapshot.marketDate} · saved {new Date(snapshot.savedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })} IST · {snapshot.signalCount} signal pass
                    </option>
                  ))}
                </select>
              </span>
              <button
                type="button"
                onClick={loadSavedSnapshot}
                disabled={!selectedSnapshotId || snapshotLoading || loading}
                className="flex items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {snapshotLoading ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : null}
                {snapshotLoading ? 'Loading snapshot…' : 'Load saved snapshot'}
              </button>
            </label>
            <p className="mt-2 text-[10px] text-slate-500">Completed audits save as JSON files under <code>data/trade-verification-snapshots</code> on the app server; the newest 20 are retained. They are not written to OCI and can be reopened without MStock or internet access while this local app server is running.</p>
          </div>
        </div>

        <div className="mt-4 grid gap-2 text-[11px] leading-relaxed text-slate-400 md:grid-cols-2">
          <p className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <strong className="text-slate-200">Signal rules:</strong> rank by ((09:15 open − previous close) / previous close); pass the opening gate when ((09:15 open − low) / 09:15 open) ≥ threshold. Strategy entry window is {entryStartTime}–{entryEndTime} IST.
          </p>
          <p className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <strong className="text-slate-200">Data route:</strong> past dates use MStock Type B historical `ONE_MINUTE`; today uses current-session intraday bars, historical backfill, and the same OHLC quote-open fallback as the live scanner. Requests follow MStock pacing and may take a few minutes.
          </p>
        </div>
      </section>

      {!sessionToken && (
        <div role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
          Connect MStock from the app header to retrieve date-matched market data.
        </div>
      )}

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {(snapshotMessage || snapshotError) && (
        <div role={snapshotError ? 'alert' : 'status'} className={`rounded-xl border p-3 text-xs ${snapshotError ? 'border-amber-500/30 bg-amber-500/10 text-amber-100' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'}`}>
          {snapshotError || snapshotMessage}
        </div>
      )}

      {loading && (
        <div role="status" className="rounded-xl border border-cyan-500/20 bg-cyan-500/5 p-4 text-xs text-cyan-100">
          Fetching one-minute candles, previous-session closes, and today&apos;s OHLC quote-open fallback for the full NIFTY 50 universe. MStock data calls are paced; this can take a few minutes, so leave this page open while the read-only verification runs.
        </div>
      )}

      {result && (
        <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/80">
          <div className="flex flex-col gap-3 border-b border-slate-800 p-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h3 className="text-sm font-bold text-white">{result.marketDate} · NSE NIFTY 50 signal audit</h3>
              <p className="mt-1 text-[10px] text-slate-500">{result.dataSource.replaceAll('_', ' ')} · requested {new Date(result.requestedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })} IST</p>
              {loadedSnapshotId && <p className="mt-1 text-[10px] text-cyan-300">Loaded from app-folder snapshot · no new market-data request</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setFilter('all')} aria-pressed={filter === 'all'} className={`rounded-lg border px-3 py-2 text-[11px] ${filter === 'all' ? 'border-slate-500 bg-slate-800 text-white' : 'border-slate-800 text-slate-400'}`}>All {result.rows.length}</button>
              <button type="button" onClick={() => setFilter('eligible')} aria-pressed={filter === 'eligible'} className={`rounded-lg border px-3 py-2 text-[11px] ${filter === 'eligible' ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200' : 'border-slate-800 text-slate-400'}`}>Signal pass {result.signalCount}</button>
              <button type="button" onClick={() => setFilter('excluded')} aria-pressed={filter === 'excluded'} className={`rounded-lg border px-3 py-2 text-[11px] ${filter === 'excluded' ? 'border-amber-500/40 bg-amber-500/10 text-amber-200' : 'border-slate-800 text-slate-400'}`}>Not qualified {result.rows.length - result.signalCount}</button>
              <button type="button" onClick={() => downloadCandleCsv(result)} disabled={!result.rows.some(row => row.candles.length)} className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-[11px] text-slate-200 hover:bg-slate-800 disabled:opacity-40">
                <Download className="h-3.5 w-3.5" /> Export all bars CSV
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 p-4 md:grid-cols-4">
            <SummaryCard label="Universe" value={`${result.totalSymbols} stocks`} detail="Configured NIFTY 50 list" />
            <SummaryCard label="Verified opening data" value={`${result.verifiedCount}/${result.totalSymbols}`} detail={`${result.missingCount} incomplete or missing`} />
            <SummaryCard label="Equity gates passed" value={String(result.signalCount)} detail={`Selected ranks #${result.selectedRanks.join(', #')}`} accent="emerald" />
            <SummaryCard label="Threshold" value={`${result.openingDropThresholdPct.toFixed(2)}%`} detail="09:15 candle open-to-low" />
          </div>

          {result.rows.some(row => row.previousClose === null) && (
            <p role="alert" className="mx-4 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-100">
              <strong>Some trades cannot be verified.</strong> The required prior-session close is missing; no older close is substituted. For each affected row, confirm the previous NSE trading session, refresh/download or import that exact daily candle, then rerun the audit.
            </p>
          )}

          <p className="mx-4 mb-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-[10px] leading-relaxed text-slate-400">
            {result.dataNotice} Rows are ranked from verified opening-gap inputs only; a missing 09:15 bar is not estimated. Expand any stock to inspect its returned one-minute OHLCV candles.
          </p>

          <div className="max-h-[70vh] overflow-auto">
            <table className="w-full min-w-[1050px] border-collapse text-left text-[11px]">
              <thead className="sticky top-0 z-10 border-y border-slate-800 bg-slate-950 text-slate-400">
                <tr>
                  <th className="p-3">Rank</th>
                  <th className="p-3">NSE symbol</th>
                  <th className="p-3 text-right">Prev close</th>
                  <th className="p-3 text-right">Session open</th>
                  <th className="p-3 text-right">Opening gap</th>
                  <th className="p-3 text-right">09:15 low</th>
                  <th className="p-3 text-right">Drop</th>
                  <th className="p-3 text-right">1m bars</th>
                  <th className="p-3">Signal decision / reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                {visibleRows.map(row => {
                  const expanded = expandedSymbols.has(row.symbol);
                  return (
                    <FragmentRows
                      key={row.symbol}
                      row={row}
                      expanded={expanded}
                      onToggle={() => toggleExpanded(row.symbol)}
                    />
                  );
                })}
                {visibleRows.length === 0 && <tr><td colSpan={9} className="p-8 text-center font-sans text-slate-500">No rows match this filter.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

function SummaryCard({ label, value, detail, accent = 'slate' }: { label: string; value: string; detail: string; accent?: 'slate' | 'emerald' }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
      <p className="text-[10px] uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-1 text-lg font-bold ${accent === 'emerald' ? 'text-emerald-300' : 'text-white'}`}>{value}</p>
      <p className="mt-0.5 text-[10px] text-slate-500">{detail}</p>
    </div>
  );
}

function FragmentRows({ row, expanded, onToggle }: { row: TradeVerificationRow; expanded: boolean; onToggle: () => void }) {
  return (
    <>
      <tr className="align-top hover:bg-slate-800/30">
        <td className="p-3 text-cyan-300">{row.rank ? `#${row.rank}` : '—'}</td>
        <td className="p-3 font-sans font-semibold text-white">{row.symbol}<span className="mt-0.5 block text-[9px] font-normal text-slate-600">NSE · {row.instrumentToken || 'no token'}</span></td>
        <td className="p-3 text-right text-slate-300">{row.previousClose !== null ? `₹${row.previousClose.toFixed(2)}` : '—'}{row.previousCloseDate && <span className="block text-[9px] text-slate-600">{row.previousCloseDate}</span>}</td>
        <td className="p-3 text-right text-slate-200">{row.openingPrice !== null ? `₹${row.openingPrice.toFixed(2)}` : '—'}<span className="block text-[9px] text-slate-600">{row.openingTime ? `${row.openingTime} 1m` : row.openingPriceSource || 'unavailable'}</span></td>
        <td className={`p-3 text-right ${row.openingGapPct === null ? 'text-slate-600' : row.openingGapPct >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{row.openingGapPct === null ? '—' : `${row.openingGapPct > 0 ? '+' : ''}${row.openingGapPct.toFixed(2)}%`}</td>
        <td className="p-3 text-right text-slate-300">{row.openingLow !== null ? `₹${row.openingLow.toFixed(2)}` : '—'}</td>
        <td className={`p-3 text-right font-bold ${row.openingDropPct === null ? 'text-slate-600' : row.signalEligible ? 'text-emerald-300' : 'text-amber-300'}`}>{row.openingDropPct === null ? '—' : `${row.openingDropPct.toFixed(2)}%`}</td>
        <td className="p-3 text-right text-slate-300">{row.candleCount}{row.firstCandleTime && <span className="block text-[9px] text-slate-600">{row.firstCandleTime}–{row.lastCandleTime}</span>}</td>
        <td className="p-3 font-sans">
          <div className="flex items-start gap-2">
            <button type="button" onClick={onToggle} aria-expanded={expanded} aria-label={`${expanded ? 'Collapse' : 'Expand'} ${row.symbol} candles`} className="mt-0.5 text-slate-500 hover:text-white">
              {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </button>
            <div>
              <span className={`font-semibold ${row.signalEligible ? 'text-emerald-300' : 'text-amber-200'}`}>{row.previousClose === null ? 'Cannot verify' : row.signalEligible ? '09:15 equity gates passed' : 'Not qualified'}</span>
              <p className={`mt-1 max-w-[360px] whitespace-normal leading-relaxed ${row.previousClose === null ? 'text-amber-200' : 'text-slate-400'}`}>{row.rejectionReason}</p>
              {row.dataError && <p className="mt-1 max-w-[360px] whitespace-normal text-[9px] text-rose-300">{row.dataError}</p>}
            </div>
          </div>
        </td>
      </tr>
      {expanded && (
        <tr className="bg-slate-950/70">
          <td colSpan={9} className="p-3 md:p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
              <span>{row.symbol} · {row.candleCount} verified 1-minute bars · timestamps shown in provider IST</span>
              {row.openingTime && row.openingDropPct !== null && <span>Opening gate: {row.openingDropPct.toFixed(2)}% {row.signalEligible ? '≥' : '<'} configured {row.signalEligible ? 'pass' : 'check'} threshold</span>}
            </div>
            {row.candles.length > 0 ? (
              <div className="max-h-72 overflow-auto rounded-lg border border-slate-800">
                <table className="w-full min-w-[680px] text-left text-[10px]">
                  <thead className="sticky top-0 bg-slate-900 text-slate-500"><tr><th className="p-2">Time</th><th className="p-2 text-right">Open</th><th className="p-2 text-right">High</th><th className="p-2 text-right">Low</th><th className="p-2 text-right">Close</th><th className="p-2 text-right">Volume</th></tr></thead>
                  <tbody className="divide-y divide-slate-800/70 font-mono text-slate-300">
                    {row.candles.map(candle => <tr key={`${row.symbol}-${candle.time}`} className={candle.time.slice(11, 16) === '09:15' ? 'bg-cyan-500/5 text-cyan-100' : ''}>
                      <td className="p-2">{candle.time.slice(11, 19)}</td><td className="p-2 text-right">{candle.open.toFixed(2)}</td><td className="p-2 text-right">{candle.high.toFixed(2)}</td><td className="p-2 text-right">{candle.low.toFixed(2)}</td><td className="p-2 text-right">{candle.close.toFixed(2)}</td><td className="p-2 text-right">{candle.volume.toLocaleString()}</td>
                    </tr>)}
                  </tbody>
                </table>
              </div>
            ) : <p className="rounded-lg border border-slate-800 p-4 text-center text-xs text-slate-500">No verified one-minute bars were returned for this symbol.</p>}
          </td>
        </tr>
      )}
    </>
  );
}