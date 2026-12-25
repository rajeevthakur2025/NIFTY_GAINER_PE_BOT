import { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, LoaderCircle, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';
import {
  usePocFnoScanner,
  type DirectionResults,
  type POCFnoMode,
  type POCFnoMover,
  type POCFnoResponse
} from '../hooks/usePocFnoScanner';
import { canOfferPocFnoPaperEntry, isPocFnoEntryReady, isValidPocFnoScanWindow, POC_FNO_MAX_LOSS_RUPEES, POC_FNO_PROFIT_TARGET_RUPEES, POC_FNO_SCAN_WINDOW_PRESETS } from '../utils/pocFnoScanner';
import { getPocFnoCandidateRowDiagnosticStatus, logPocFnoPaperDiagnostic } from '../utils/pocFnoDiagnostics';
import {
  clearPocFnoPaperReplay,
  createPocFnoPaperReplay,
  readPocFnoPaperReplay,
  savePocFnoPaperReplay,
  type PocFnoPaperReplayState
} from '../utils/pocFnoPaperReplay';

interface POCFnoTabProps {
  sessionToken: string | null;
  onUnresolvedPositionsChange?: (hasUnresolvedPositions: boolean) => void;
}

function formatPrice(value: number | null | undefined): string {
  return value === null || value === undefined
    ? '—'
    : `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatPriceChange(value: number): string {
  const amount = Math.abs(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${value < 0 ? '−' : '+'}₹${amount}`;
}

function formatPercent(value: number): string {
  return `${value > 0 ? '+' : ''}${value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}%`;
}

function formatTime(value: string): string {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp)
    ? new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'medium',
        timeStyle: 'medium'
      }).format(timestamp)
    : '—';
}

function MoversTable({
  title,
  data,
  kind,
  mode
}: {
  title: string;
  data: DirectionResults | null;
  kind: 'gainer' | 'loser';
  mode: POCFnoMode;
}) {
  const isGainer = kind === 'gainer';
  const isDbMode = mode === 'DB OHLC + MStock LTP';
  const Icon = isGainer ? TrendingUp : TrendingDown;
  const accent = isGainer ? 'text-emerald-300' : 'text-rose-300';
  const matchedCount = data?.matchedFnoCount ?? 0;
  const notRankedCount = Math.max(0, matchedCount - (data?.ranked.length ?? 0));
  const countSummary = !data
    ? 'Not loaded'
    : isDbMode
      ? `${data.ranked.length} ranked`
      : [
          `${data.providerResultCount ?? 0} returned`,
          `${matchedCount} F&O matches`,
          `${data.ranked.length} ranked`,
          ...(notRankedCount > 0 ? [`${notRankedCount} not ranked`] : [])
        ].join(' · ');
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-950/70">
      <header className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <h3 className={`flex items-center gap-2 text-sm font-semibold ${accent}`}>
          <Icon className="h-4 w-4" /> {title}
        </h3>
        <span className="text-right text-xs text-slate-500">{countSummary}</span>
      </header>
      {!data ? (
        <p className="px-4 py-8 text-center text-sm text-slate-500">
          {isDbMode ? 'Calculate from exact Bhavcopy closes and MStock LTPs to see F&O stocks.' : 'Load MStock results to see matching F&O stocks.'}
        </p>
      ) : data.ranked.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-slate-500">
          {isDbMode ? 'No positive or negative movers were available from the stocks with both inputs.' : 'No matching F&O stocks were returned by the provider.'}
        </p>
      ) : (
        <div className="max-h-[28rem] overflow-auto">
          <table className="w-full min-w-[34rem] text-left text-xs">
            <thead className="sticky top-0 bg-slate-900 text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-medium">Rank</th>
                <th className="px-4 py-2.5 font-medium">Stock</th>
                {isDbMode && <th className="px-4 py-2.5 text-right font-medium">Prev close</th>}
                <th className="px-4 py-2.5 text-right font-medium">LTP</th>
                {isDbMode && <th className="px-4 py-2.5 text-right font-medium">Change</th>}
                <th className="px-4 py-2.5 text-right font-medium">{isDbMode ? '% change' : 'Change'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {data.ranked.map(row => (
                <tr key={`${row.symbol}-${row.instrumentToken}`} className="hover:bg-slate-900/70">
                  <td className="px-4 py-3 font-mono text-slate-500">{row.rank}</td>
                  <td className="px-4 py-3">
                    <span className="font-semibold text-slate-100">{row.symbol}</span>
                    {'companyName' in row && <span className="mt-0.5 block text-[11px] text-slate-500">{row.companyName}</span>}
                  </td>
                  {isDbMode && <td className="px-4 py-3 text-right font-mono text-slate-300">{'previousClose' in row ? formatPrice(row.previousClose) : '—'}</td>}
                  <td className="px-4 py-3 text-right font-mono text-slate-300">{formatPrice(row.ltp)}</td>
                  {isDbMode && <td className="px-4 py-3 text-right font-mono text-slate-300">{'change' in row ? formatPriceChange(row.change) : '—'}</td>}
                  <td className={`px-4 py-3 text-right font-mono font-semibold ${accent}`}>{formatPercent(row.changePct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default function POCFnoTab({ sessionToken, onUnresolvedPositionsChange }: POCFnoTabProps) {
  const scanner = usePocFnoScanner(sessionToken);
  const {
    mode,
    setMode,
    scanStartTime,
    setScanStartTime,
    scanEndTime,
    setScanEndTime,
    result,
    scan,
    scanDate,
    scanState,
    recoveryNotice,
    entriesStopped,
    stopNewEntries,
    cancelScheduledScan,
    paperTrades,
    paperTradingEnabled,
    enablePaperTrading,
    disablePaperTrading,
    liveTrades,
    liveTradingEnabled,
    watch,
    loading,
    watchLoading,
    actionSymbol,
    error,
    watchError,
    canChangeMode,
    hasOpenPositions,
    loadMovers,
    startScan,
    confirmPaperEntry,
    confirmLiveEntry
  } = scanner;
  const [pendingEntry, setPendingEntry] = useState<{ symbol: string; type: 'paper' | 'live' } | null>(null);
  const [initialReplayState] = useState(() => {
    const replay = readPocFnoPaperReplay();
    return { replay, saved: replay !== null };
  });
  const [paperReplay, setPaperReplay] = useState<PocFnoPaperReplayState | null>(initialReplayState.replay);
  const [replaySaved, setReplaySaved] = useState(initialReplayState.saved);
  const rowDiagnosticRef = useRef<{ scanId: string; states: Map<string, string> } | null>(null);
  const invalidProviderValues = result?.mode === 'MStock Provided'
    ? [
        ...(result.gainers.invalidEligibleSymbols || []).map(symbol => ({ direction: 'Gainers', symbol })),
        ...(result.losers.invalidEligibleSymbols || []).map(symbol => ({ direction: 'Losers', symbol }))
      ]
    : [];

  useEffect(() => {
    onUnresolvedPositionsChange?.(hasOpenPositions);
  }, [hasOpenPositions, onUnresolvedPositionsChange]);

  useEffect(() => {
    if (!scan) {
      rowDiagnosticRef.current = null;
      return;
    }
    if (rowDiagnosticRef.current?.scanId !== scan.scanId) {
      rowDiagnosticRef.current = { scanId: scan.scanId, states: new Map() };
    }
    for (const candidate of scan.topLosers) {
      const paperTrade = paperTrades.find(item => item.scanId === scan.scanId && item.symbol === candidate.symbol);
      const liveTrade = liveTrades.find(item => item.underlyingSymbol === candidate.symbol);
      const paperTradeStatus = paperTrade?.status || 'NONE';
      const rowStatus = getPocFnoCandidateRowDiagnosticStatus(paperTrade?.status || null, Boolean(liveTrade));
      const signature = `${rowStatus.rowStatus}:${paperTradeStatus}`;
      if (rowDiagnosticRef.current.states.get(candidate.symbol) === signature) continue;
      rowDiagnosticRef.current.states.set(candidate.symbol, signature);
      logPocFnoPaperDiagnostic('POC_FNO_CANDIDATE_ROW_STATUS_RENDERED', {
        scanId: scan.scanId,
        marketDate: scanDate,
        symbol: candidate.symbol,
        eventAtMs: Date.now()
      }, {
        paperTradePresent: Boolean(paperTrade),
        paperTradeStatus,
        ...rowStatus
      });
    }
  }, [scan, scanDate, paperTrades, liveTrades]);

  const openPaperEntryReview = (symbol: string) => {
    if (!paperTradingEnabled) return;
    const now = Date.now();
    const candidate = watch?.candidates.find(item => item.symbol === symbol) || null;
    logPocFnoPaperDiagnostic('POC_FNO_PAPER_ENTRY_REVIEW_OPENED', {
      scanId: scan?.scanId,
      marketDate: scanDate || watch?.marketDate,
      symbol,
      eventAtMs: now
    }, {
      mode: scan?.mode,
      rank: candidate?.rank,
      quoteAgeMs: candidate?.peLtpTimestamp ? now - candidate.peLtpTimestamp : null,
      signalEligible: Boolean(candidate?.signal),
      entryEligible: Boolean(candidate && isPocFnoEntryReady(candidate, watch?.marketDate || '', scanDate || '', now)),
      hasPeContract: Boolean(candidate?.peContract),
      hasPePrice: typeof candidate?.peLtp === 'number' && candidate.peLtp > 0,
      hasPeTimestamp: typeof candidate?.peLtpTimestamp === 'number'
    });
    setPendingEntry({ symbol, type: 'paper' });
  };

  const cancelEntryReview = () => {
    if (pendingEntry?.type === 'paper') {
      logPocFnoPaperDiagnostic('POC_FNO_PAPER_ENTRY_REVIEW_CANCELLED', {
        scanId: scan?.scanId,
        marketDate: scanDate || watch?.marketDate,
        symbol: pendingEntry.symbol,
        eventAtMs: Date.now()
      }, { reasonCode: 'USER_CANCELLED' });
    }
    setPendingEntry(null);
  };

  const runPaperReplay = () => {
    const nextReplay = createPocFnoPaperReplay();
    setPaperReplay(nextReplay);
    setReplaySaved(savePocFnoPaperReplay(nextReplay));
  };

  const clearPaperReplay = () => {
    setPaperReplay(null);
    setReplaySaved(clearPocFnoPaperReplay());
  };

  const togglePaperTrading = () => {
    if (paperTradingEnabled) {
      disablePaperTrading();
      if (pendingEntry?.type === 'paper') setPendingEntry(null);
      return;
    }
    enablePaperTrading();
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-bold text-white">POC_F&amp;O</h2>
          <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-cyan-200">Paper opt-in + guarded live</span>
        </div>
        <span className={`inline-flex items-center gap-2 text-xs ${sessionToken ? 'text-emerald-300' : 'text-amber-300'}`}>
          <span className={`h-2 w-2 rounded-full ${sessionToken ? 'bg-emerald-400' : 'bg-amber-400'}`} />
          {sessionToken ? 'MStock connected' : 'Connect MStock in the app header'}
        </span>
      </header>

      <section className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/80 p-3 sm:flex-row sm:items-center sm:justify-between">
        <div role="group" aria-label="Ranking source" className="flex flex-wrap items-center gap-2.5">
          <span className="text-xs font-semibold text-slate-400">Ranking source</span>
          {(['MStock Provided', 'DB OHLC + MStock LTP'] as const).map(source => (
            <button
              key={source}
              type="button"
              aria-pressed={mode === source}
              onClick={() => setMode(source)}
              disabled={loading || !canChangeMode}
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${mode === source
                ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200'
                : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'}`}
            >
              {mode === source && <span className="h-1.5 w-1.5 rounded-full bg-cyan-300" />}
              {source}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={loadMovers}
          disabled={!sessionToken || loading || !canChangeMode}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          {loading ? 'Loading gainers and losers…' : mode === 'MStock Provided' ? 'Load F&O movers' : 'Calculate F&O movers'}
        </button>
      </section>

      <section aria-label="POC F&O scan controls" className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">Scan window · IST</h3>
            <p className="mt-1 text-xs text-slate-400">Fix the five most negative eligible F&amp;O stocks at start, then watch their fresh LTP against the 09:15 open.</p>
          </div>
          <span className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${liveTradingEnabled
            ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
            : 'border-slate-700 bg-slate-950 text-slate-400'}`}>
            {liveTradingEnabled ? 'Live gate enabled · confirmation required' : 'Live orders disabled'}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3 py-3">
          <div>
            <p role="status" aria-live="polite" className={`text-xs font-semibold ${paperTradingEnabled ? 'text-emerald-200' : 'text-slate-300'}`}>
              {paperTradingEnabled ? 'Paper mode enabled · entry confirmation still required' : 'Paper mode disabled · paper entries blocked'}
            </p>
            <p className="mt-1 text-[11px] text-slate-400">Enable explicitly for this page session. Turning it off blocks new paper entries; open paper positions remain monitored. It resets to off after a reload.</p>
          </div>
          <button
            type="button"
            onClick={togglePaperTrading}
            aria-pressed={paperTradingEnabled}
            className={`rounded-lg px-3 py-2 text-xs font-bold transition ${paperTradingEnabled
              ? 'border border-amber-500/30 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
              : 'bg-emerald-300 text-slate-950 hover:bg-emerald-200'}`}
          >
            {paperTradingEnabled ? 'Disable paper trading' : 'Enable paper trading'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Scan window presets">
          {POC_FNO_SCAN_WINDOW_PRESETS.map(preset => (
            <button
              key={preset.label}
              type="button"
              onClick={() => { setScanStartTime(preset.start); setScanEndTime(preset.end); }}
              disabled={!canChangeMode}
              aria-pressed={scanStartTime === preset.start && scanEndTime === preset.end}
              className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-300 hover:border-cyan-500/50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {preset.label}
            </button>
          ))}
          <label className="ml-auto flex items-center gap-2 text-xs text-slate-400">
            Start
            <input
              aria-label="Scan start time IST"
              type="time"
              min="09:15"
              max="15:29"
              value={scanStartTime}
              onChange={event => setScanStartTime(event.target.value)}
              disabled={!canChangeMode}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-slate-100 disabled:opacity-50"
            />
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-400">
            End
            <input
              aria-label="Scan end time IST"
              type="time"
              min={scanStartTime}
              max="15:30"
              value={scanEndTime}
              onChange={event => setScanEndTime(event.target.value)}
              disabled={!canChangeMode}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-slate-100 disabled:opacity-50"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-400" role="status" aria-live="polite">
            {scanState === 'SCHEDULED'
              ? `Scheduled for ${scanDate} at ${scanStartTime} IST.`
              : scanState === 'CAPTURING'
                ? `Fetching ${mode} and fixing the top-five snapshot…`
                : scanState === 'ACTIVE'
                  ? entriesStopped
                    ? 'New entries stopped · existing positions remain monitored.'
                    : `Watching ${scan?.topLosers.length || 0} fixed candidates · checks about every 15 seconds.`
                  : scanState === 'ENDED'
                    ? `Scan window ended at ${scan?.scanEndTime || scanEndTime} IST · no new entries.`
                    : scanState === 'FAILED'
                      ? 'Scan unavailable; review the message below and schedule a future start.'
                      : 'Schedule before the selected start; ranking will be captured only at that time.'}
            {hasOpenPositions && <span className="ml-2 text-emerald-300">Open positions continue to be monitored.</span>}
          </div>
          <div className="flex flex-wrap gap-2">
            {scanState === 'SCHEDULED' && (
              <button type="button" onClick={cancelScheduledScan} className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-300">Cancel schedule</button>
            )}
            {scanState === 'ACTIVE' && !entriesStopped && (
              <button type="button" onClick={stopNewEntries} className="rounded-lg border border-amber-500/30 px-3 py-2 text-xs font-semibold text-amber-200">Stop new entries</button>
            )}
            <button
              type="button"
              onClick={() => void startScan()}
              disabled={!sessionToken || loading || !canChangeMode || !isValidPocFnoScanWindow(scanStartTime, scanEndTime)}
              className="inline-flex items-center gap-2 rounded-lg bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {scanState === 'CAPTURING' ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : null}
              {scanState === 'SCHEDULED' ? 'Scan scheduled' : scanState === 'CAPTURING' ? 'Capturing ranking…' : 'Start scan'}
            </button>
          </div>
        </div>

        {recoveryNotice && (
          <p role="status" className="rounded-lg border border-sky-500/25 bg-sky-500/5 px-3 py-2 text-xs leading-relaxed text-sky-100">
            {recoveryNotice}
          </p>
        )}

        <p className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-[11px] leading-relaxed text-amber-100/80">
          The selected end applies to paper and live positions and cannot be later than 15:30 IST. Each PE position exits at its own ₹{POC_FNO_MAX_LOSS_RUPEES.toLocaleString('en-IN')} loss, ₹{POC_FNO_PROFIT_TARGET_RUPEES.toLocaleString('en-IN')} profit, or the selected end. These thresholds are per position and before charges; live exits use the existing server-side order safety checks.
        </p>
      </section>

      <section aria-label="Off-market paper test replay" className="space-y-3 rounded-2xl border border-sky-500/25 bg-slate-950/60 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">Off-market paper visibility test</h3>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-400">
              Runs a bundled past-date dummy fixture locally to check that simulated paper rows appear and survive refresh. It does not call MStock or OCI, test real strategy performance, or place broker orders.
            </p>
          </div>
          <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-200">FIXTURE · PAPER ONLY</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={runPaperReplay} className="rounded-lg bg-sky-300 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-sky-200">
            Run paper visibility test
          </button>
          {paperReplay && (
            <button type="button" onClick={clearPaperReplay} className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-300 hover:border-slate-500">
              Clear test results
            </button>
          )}
          {paperReplay && <span role="status" className="text-xs text-slate-400">{replaySaved ? 'Test result saved in this browser' : 'Test ran, but browser storage is unavailable'}</span>}
        </div>
        {paperReplay && (
          <div className="space-y-3" aria-live="polite">
            <p className="rounded-lg border border-sky-500/20 bg-sky-500/5 px-3 py-2 text-xs text-sky-100">
              Fixture date {paperReplay.marketDate} · {paperReplay.scanStartTime}–{paperReplay.scanEndTime} IST · {paperReplay.fixtureId}. {paperReplay.dataNotice}
            </p>
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full min-w-[42rem] text-left text-xs">
                <thead className="bg-slate-900 text-slate-400">
                  <tr>
                    <th className="px-3 py-2">Rank / fixture stock</th>
                    <th className="px-3 py-2 text-right">09:15 open / test LTP</th>
                    <th className="px-3 py-2">Fixture PE</th>
                    <th className="px-3 py-2">Simulated paper status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {paperReplay.candidates.map(candidate => {
                    const trade = candidate.trade;
                    const progress = trade
                      ? `Paper ${trade.status} · ${formatPriceChange(trade.pnl)}`
                      : candidate.signal ? 'Break confirmed · no entry in fixture' : 'Waiting for break';
                    return (
                      <tr key={candidate.symbol}>
                        <td className="px-3 py-3 font-mono text-slate-200">#{candidate.rank} · {candidate.symbol}</td>
                        <td className="px-3 py-3 text-right font-mono text-slate-300">{formatPrice(candidate.openingPrice)} / {formatPrice(candidate.lastSpotLtp)}</td>
                        <td className="px-3 py-3 font-mono text-slate-300">{trade?.peSymbol || 'No fixture entry'}</td>
                        <td className="px-3 py-3 text-slate-200">
                          {progress}
                          {trade && <span className="mt-1 block text-[10px] text-slate-500">Entry {formatPrice(trade.entryPrice)} · latest {formatPrice(trade.currentPrice)} · {formatTime(trade.currentAt)}</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {scan && (
        <section aria-label="POC F&O candidate progress" className="space-y-3 rounded-2xl border border-slate-800 bg-slate-950/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">Top losers · signal and PE check</h3>
              <p className="mt-1 text-xs text-slate-500">Fixed at {scan.scanStartTime} IST · {scan.mode || result?.mode} · scan {scan.scanId.slice(0, 8)}</p>
            </div>
            <span className="text-xs text-slate-400">{watchLoading ? 'Refreshing market data…' : watch?.receivedAt ? `Updated ${formatTime(watch.receivedAt)} IST` : 'Waiting for first market-data check'}</span>
          </div>
          {watchError && <p role="alert" className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-200">{watchError}</p>}
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full min-w-[58rem] text-left text-xs">
              <thead className="bg-slate-900 text-slate-400">
                <tr>
                  <th className="px-3 py-2">Rank</th><th className="px-3 py-2">Stock</th><th className="px-3 py-2 text-right">Move</th>
                  <th className="px-3 py-2 text-right">09:15 open</th><th className="px-3 py-2 text-right">LTP</th>
                  <th className="px-3 py-2">Progress / position</th><th className="px-3 py-2">ATM PE</th><th className="px-3 py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {scan.topLosers.map(candidate => {
                  const live = watch?.candidates.find(item => item.symbol === candidate.symbol);
                  const paperTrade = paperTrades.find(item => item.scanId === scan.scanId && item.symbol === candidate.symbol);
                  const liveTrade = liveTrades.find(item => item.underlyingSymbol === candidate.symbol);
                  const livePnl = liveTrade?.currentPrice !== null && liveTrade?.currentPrice !== undefined && liveTrade.entryAveragePrice !== null
                    ? (liveTrade.currentPrice - liveTrade.entryAveragePrice) * liveTrade.quantity
                    : null;
                  const progress = liveTrade
                    ? `Live ${liveTrade.status}${livePnl === null ? '' : ` · ${formatPriceChange(livePnl)}`}`
                    : paperTrade
                      ? `Paper ${paperTrade.status}${paperTrade.pnl === null ? '' : ` · ${formatPriceChange(paperTrade.status === 'OPEN' && paperTrade.currentPrice !== null ? (paperTrade.currentPrice - paperTrade.entryPrice) * paperTrade.quantity : paperTrade.pnl)}`}`
                      : !live && watchError
                        ? 'Blocked · latest data refresh failed'
                      : live?.error
                        ? `Blocked · ${live.error}`
                        : live?.signal
                          ? paperTradingEnabled ? 'Break confirmed · awaiting entry confirmation' : 'Break confirmed · paper mode is off'
                          : live?.openingPrice
                            ? 'Waiting for LTP below 09:15 open'
                            : 'Waiting for the 09:15 candle';
                  const entryAllowed = Boolean(
                    isPocFnoEntryReady(live, watch?.marketDate || '', scanDate || '', Date.now()) &&
                    !entriesStopped && scanState === 'ACTIVE'
                  );
                  return (
                    <tr key={candidate.symbol}>
                      <td className="px-3 py-3 font-mono text-slate-400">#{candidate.rank}</td>
                      <td className="px-3 py-3 font-mono font-semibold text-white">{candidate.symbol}</td>
                      <td className="px-3 py-3 text-right font-mono text-rose-300">{formatPercent(candidate.changePct)}</td>
                      <td className="px-3 py-3 text-right font-mono text-slate-300">{formatPrice(live?.openingPrice)}</td>
                      <td className="px-3 py-3 text-right font-mono text-slate-300">
                        {formatPrice(live?.spotLtp)}
                        {live?.stockCandleAsOfMs && <span className="mt-1 block text-[10px] text-slate-500">Candle {formatTime(new Date(live.stockCandleAsOfMs).toISOString())}</span>}
                      </td>
                      <td className="max-w-[18rem] px-3 py-3 text-slate-300">{progress}</td>
                      <td className="px-3 py-3 font-mono text-slate-300">
                        {live?.peContract ? `${live.peContract.symbol} · ${formatPrice(live.peLtp)}` : '—'}
                        {live?.peLtpTimestamp && <span className="mt-1 block text-[10px] text-slate-500">PE candle {formatTime(new Date(live.peLtpTimestamp).toISOString())}</span>}
                      </td>
                      <td className="px-3 py-3">
                        {canOfferPocFnoPaperEntry(paperTradingEnabled, entryAllowed, Boolean(paperTrade)) && (
                          <button type="button" onClick={() => openPaperEntryReview(candidate.symbol)} className="mr-1 rounded-md bg-emerald-400/15 px-2 py-1.5 font-semibold text-emerald-200 hover:bg-emerald-400/25">Review paper</button>
                        )}
                        {entryAllowed && !liveTrade && (
                          <button type="button" onClick={() => setPendingEntry({ symbol: candidate.symbol, type: 'live' })} disabled={!liveTradingEnabled || !sessionToken} className="rounded-md bg-amber-400/15 px-2 py-1.5 font-semibold text-amber-200 hover:bg-amber-400/25 disabled:cursor-not-allowed disabled:opacity-40">Review live</button>
                        )}
                        {!entryAllowed && !paperTrade && !liveTrade && <span className="text-slate-600">—</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {pendingEntry && (
        <div role="dialog" aria-modal="true" aria-label={`Confirm ${pendingEntry.type} PE entry`} className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-lg space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl">
            <div>
              <h3 className="text-base font-bold text-white">Confirm {pendingEntry.type === 'live' ? 'live' : 'paper'} PE entry · {pendingEntry.symbol}</h3>
              <p className="mt-2 text-sm text-slate-300">{watch?.candidates.find(item => item.symbol === pendingEntry.symbol)?.peContract?.symbol || 'ATM PE'} · one lot · current premium {formatPrice(watch?.candidates.find(item => item.symbol === pendingEntry.symbol)?.peLtp)}</p>
              <p className="mt-2 text-xs leading-relaxed text-amber-200">Per-position exits: -₹{POC_FNO_MAX_LOSS_RUPEES.toLocaleString('en-IN')} / +₹{POC_FNO_PROFIT_TARGET_RUPEES.toLocaleString('en-IN')} / {scan?.scanEndTime} IST. MStock quotes can move before fill; live market-order fills are not guaranteed.</p>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={cancelEntryReview} className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-300">Cancel</button>
              <button
                type="button"
                disabled={actionSymbol === pendingEntry.symbol}
                onClick={() => {
                  const action = pendingEntry.type === 'live' ? confirmLiveEntry : confirmPaperEntry;
                  void action(pendingEntry.symbol);
                  setPendingEntry(null);
                }}
                className={`rounded-lg px-4 py-2 text-sm font-bold text-slate-950 disabled:opacity-50 ${pendingEntry.type === 'live' ? 'bg-amber-300' : 'bg-emerald-300'}`}
              >
                {actionSymbol === pendingEntry.symbol ? 'Checking latest data…' : `Confirm ${pendingEntry.type} entry`}
              </button>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="flex items-start gap-3 rounded-xl border border-rose-500/25 bg-rose-500/10 p-4 text-sm text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-4 py-3 text-xs text-slate-300">
            <span className="inline-flex items-center gap-1.5 text-emerald-300"><CheckCircle2 className="h-4 w-4" />{result.mode === 'MStock Provided' ? 'Snapshot loaded' : 'Results calculated'}</span>
            <span>Source <strong className="font-mono text-slate-100">{result.mode}</strong></span>
            <span>Market date <strong className="font-mono text-slate-100">{result.marketDate}</strong></span>
            {result.previousCloseDate && <span>Exact close date <strong className="font-mono text-slate-100">{result.previousCloseDate}</strong></span>}
            <span>Active F&amp;O stocks <strong className="font-mono text-slate-100">{result.eligibleFnoCount}</strong></span>
            {result.availableCount !== undefined && <span>Rankable <strong className="font-mono text-slate-100">{result.availableCount}</strong></span>}
            {result.missingCloseCount !== undefined && <span>Missing closes <strong className="font-mono text-slate-100">{result.missingCloseCount}</strong></span>}
            {result.missingQuoteCount !== undefined && <span>Missing LTPs <strong className="font-mono text-slate-100">{result.missingQuoteCount}</strong></span>}
            <span>Fetched <strong className="font-mono text-slate-100">{formatTime(result.receivedAt)} IST</strong></span>
          </div>

          <div role="note" className={`rounded-xl p-4 text-xs leading-relaxed ${result.mode === 'MStock Provided'
            ? 'border border-amber-500/25 bg-amber-500/10 text-amber-100'
            : 'border border-cyan-500/20 bg-cyan-500/5 text-cyan-100'}`}>
            <strong>{result.mode === 'MStock Provided' ? 'Provider coverage:' : 'Calculation and coverage:'}</strong> {result.dataNotice}
            {result.mode === 'MStock Provided' && ' Percentages in this POC are displayed after dividing the provider value by 10 (for example, `33` → `3.3%`).'}
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <MoversTable
              title={result.mode === 'MStock Provided' ? 'Top F&O gainers · provider matches' : 'Top F&O gainers · local calculation'}
              data={result.gainers}
              kind="gainer"
              mode={result.mode}
            />
            <MoversTable
              title={result.mode === 'MStock Provided' ? 'Top F&O losers · provider matches' : 'Top F&O losers · local calculation'}
              data={result.losers}
              kind="loser"
              mode={result.mode}
            />
          </div>

          {invalidProviderValues.length > 0 && (
            <details className="rounded-xl border border-amber-500/20 bg-amber-500/5 px-4 py-3">
              <summary className="cursor-pointer text-xs font-semibold text-amber-200">
                Provider percentages unavailable · {invalidProviderValues.length} direction records
              </summary>
              <div className="mt-3 max-h-48 space-y-2 overflow-auto">
                {invalidProviderValues.map(({ direction, symbol }) => (
                  <div key={`${direction}-${symbol}`} className="flex gap-3 border-t border-amber-500/10 pt-2 text-xs">
                    <span className="min-w-20 text-slate-400">{direction}</span>
                    <span className="font-mono font-semibold text-slate-200">{symbol}</span>
                    <span className="text-amber-100/80">The provider result did not include a usable percentage, so it was excluded from this ranking.</span>
                  </div>
                ))}
              </div>
            </details>
          )}

          {result.unavailable && result.unavailable.length > 0 && (
            <details className="rounded-xl border border-amber-500/20 bg-amber-500/5 px-4 py-3">
              <summary className="cursor-pointer text-xs font-semibold text-amber-200">
                Unavailable F&amp;O inputs · {result.unavailable.length} stocks
              </summary>
              <div className="mt-3 max-h-64 space-y-2 overflow-auto">
                {result.unavailable.map(item => (
                  <div key={item.symbol} className="flex flex-col gap-1 border-t border-amber-500/10 pt-2 text-xs sm:flex-row sm:items-start sm:gap-3">
                    <span className="min-w-24 font-mono font-semibold text-slate-200">{item.symbol}</span>
                    <span className="text-amber-100/80">{item.reason}</span>
                  </div>
                ))}
              </div>
            </details>
          )}

          <details className="rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3">
            <summary className="cursor-pointer text-xs font-semibold text-slate-300">Active F&amp;O universe from Security Master · {result.universe.length} stocks</summary>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {result.universe.map(symbol => <span key={symbol} className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-300">{symbol}</span>)}
            </div>
          </details>
        </>
      )}

      {!result && !error && (
        <div role="status" aria-live="polite" className="flex min-h-24 items-center justify-center gap-2 rounded-xl border border-dashed border-slate-800 bg-slate-950/40 px-4 py-6 text-center">
          {loading && <LoaderCircle className="h-4 w-4 animate-spin text-cyan-300" />}
          <div>
            <p className="text-sm font-medium text-slate-300">{loading ? 'Loading MStock movers…' : 'No snapshot loaded'}</p>
            <p className="mt-1 text-xs text-slate-500">
              {loading ? 'Waiting for gainers and losers.' : 'Connect MStock, then select Load F&O movers.'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}