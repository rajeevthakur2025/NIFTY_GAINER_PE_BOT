import { Activity, AlertCircle, ArrowDownRight, Clock, Lock, Pause, Play, RefreshCw, Shield } from 'lucide-react';
import { getIstDateString, isFreshMStockCandle } from '../breakout/liveQuote';
import { FNO_LATEST_PAPER_END_TIME, FNO_MARKET_CLOSE_TIME, FNO_SCAN_WINDOW_PRESETS } from '../utils/fnoOpeningBreakStrategy';
import { FNO_PE_DEFAULT_STOP_LOSS_PCT, FNO_PE_PROFIT_TARGET_PCT } from '../utils/livePeExit';
import { getFnoScanProgressView } from '../utils/fnoScanProgress';
import { getFnoScannerWorkflowSteps, type FnoScannerStepState } from '../utils/fnoScannerStatus';
import type { FnoOpeningBreakMonitorState } from '../hooks/useFnoOpeningBreakMonitor';

interface FnoScannerTabProps {
  sessionToken: string | null;
  hasUnresolvedPositions: boolean;
  monitor: FnoOpeningBreakMonitorState;
}

function getIstTime(): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(new Date());
}

function addIsoDateDays(date: string, days: number): string {
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(timestamp) ? new Date(timestamp + days * 86_400_000).toISOString().slice(0, 10) : date;
}

function nextMinute(value: string): string {
  const [hours, minutes] = value.split(':').map(Number);
  const total = hours * 60 + minutes + 1;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function formatIstTimeAt(timestamp: number | undefined): string | null {
  if (!Number.isFinite(timestamp)) return null;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false
  }).format(new Date(Number(timestamp)));
}

function formatPrice(value: number | null | undefined): string {
  return Number.isFinite(value) && Number(value) > 0 ? `₹${Number(value).toFixed(2)}` : '—';
}

function formatPnl(value: number): string {
  return `${value < 0 ? '-' : ''}₹${Math.abs(value).toFixed(2)}`;
}

function getStepClass(state: FnoScannerStepState): string {
  if (state === 'BLOCKED') return 'border-rose-500/35 bg-rose-500/10 text-rose-100';
  if (state === 'DONE') return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100';
  if (state === 'ACTIVE') return 'border-amber-500/35 bg-amber-500/10 text-amber-100';
  return 'border-slate-800 bg-slate-950/70 text-slate-300';
}

export default function FnoScannerTab({
  sessionToken,
  hasUnresolvedPositions,
  monitor
}: FnoScannerTabProps) {
  const {
    scan,
    scanLoading,
    scanProgress,
    scanError,
    backtestEndDate,
    setBacktestEndDate,
    backtestStartDate,
    setBacktestStartDate,
    backtestLoading,
    backtestError,
    backtestResult,
    monitoring,
    setMonitoring,
    autoPaperTrade,
    setAutoPaperTrade,
    autoLiveTrade,
    setAutoLiveTrade,
    scanStartTime,
    scanEndTime,
    liveEntryEndTime,
    windowMode,
    stopLossPct,
    pendingEntry,
    updateScanStartTime,
    updateScanEndTime,
    updateStopLossPct,
    selectWindowMode,
    paperTrades,
    liveTrades,
    currentSpot,
    openingPrice,
    breakConfirmed,
    peContract,
    pePrice,
    candlesLoading,
    updatedAt,
    feedError,
    now,
    topLoser,
    isLiveEnabled,
    unresolvedPaper,
    unresolvedLive,
    scanMatchesWindow,
    handleStart,
    confirmPaperEntry,
    confirmLiveEntry,
    runHistoricalBacktest,
    downloadBacktestCsv,
    closePaperTrade,
    clearPaperTrades
  } = monitor;
  const currentTime = getIstTime();
  const scanWindowClosed = currentTime >= scanEndTime;
  const scanStartMissed = !scanLoading && currentTime > scanStartTime && !scanMatchesWindow;
  const canEditWindow = !unresolvedPaper && !unresolvedLive && !monitoring && !scanLoading && !backtestLoading && !scanMatchesWindow;
  const pendingIsFresh = Boolean(pendingEntry && isFreshMStockCandle(pendingEntry.marketDate, pendingEntry.priceAsOfMs, now) && monitoring && currentTime < liveEntryEndTime);
  const comparedStocks = scan?.compared || scan?.ranked.map(stock => ({
    symbol: stock.symbol,
    open: stock.open,
    scanPrice: stock.scanPrice,
    changePct: stock.changePct,
    loserRank: stock.rank
  })) || [];
  const openPaperTrade = paperTrades.find(trade => trade.status === 'OPEN_PAPER');
  const openLiveTrade = liveTrades.find(trade => !['CLOSED', 'ENTRY_REJECTED', 'ENTRY_CANCELLED'].includes(trade.status));
  const hasOpenPosition = Boolean(openPaperTrade || openLiveTrade);
  const workflowSteps = getFnoScannerWorkflowSteps({
    connected: Boolean(sessionToken),
    currentTime,
    scanStartTime,
    scanEndTime,
    liveEntryEndTime,
    scanLoading,
    scanError: Boolean(scanError),
    feedError: Boolean(feedError),
    hasScan: Boolean(scan),
    rankingReady: Boolean(scan?.rankingReady),
    scanMatchesWindow,
    hasCandidate: Boolean(topLoser),
    monitoring,
    candlesLoading,
    hasOpeningPrice: openingPrice !== null,
    breakConfirmed,
    hasPeContract: Boolean(peContract),
    hasOpenPosition,
    hasOpenPaperPosition: Boolean(openPaperTrade),
    hasOpenLivePosition: Boolean(openLiveTrade),
    stopLossPct
  });
  const nextStep = workflowSteps.find(step => step.state !== 'DONE');
  const scanProgressView = scanProgress ? getFnoScanProgressView(scanProgress, now) : null;
  const scanProgressTime = scanProgress
    ? new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
      }).format(new Date(scanProgress.updatedAt))
    : null;

  return (
    <main aria-labelledby="fno-scanner-title" className="mx-auto w-full max-w-6xl space-y-4 p-4 md:p-6">
      <header className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 shadow-xl md:p-5">
        <h1 id="fno-scanner-title" className="text-2xl font-bold tracking-tight text-white md:text-3xl">F&amp;O Scanner</h1>
        <section aria-label="Scanner status" role="status" className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] leading-5">
          <span className={sessionToken ? 'font-semibold text-emerald-300' : 'font-semibold text-amber-200'}>
            {sessionToken ? 'MStock connected' : 'MStock disconnected'}
          </span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className="text-slate-300">
            {`Window ${scanStartTime}–${scanEndTime} IST`}
            {scanEndTime > FNO_MARKET_CLOSE_TIME ? ` · live cutoff ${FNO_MARKET_CLOSE_TIME}` : ''}
          </span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className={candlesLoading ? 'text-cyan-200' : updatedAt ? 'text-emerald-300' : 'text-slate-400'}>
            {candlesLoading ? 'Data checking' : updatedAt ? `Data checked ${updatedAt} IST` : 'Data not checked'}
          </span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className={isLiveEnabled ? 'text-amber-200' : 'text-emerald-300'}>
            {isLiveEnabled ? 'Live gate available · opt-in needed' : 'Paper only'}
          </span>
        </section>
        <p className="mt-1 text-[10px] leading-relaxed text-amber-100/80">Ranking uses MStock NSE All-stocks losers; the provider may omit eligible F&amp;O stocks, so #1 is not guaranteed to be the worst loser across the full F&amp;O universe.</p>
      </header>

      {!sessionToken && (
        <div role="alert" className="flex gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-100">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div><strong>MStock session required.</strong> Connect using the app header before capturing a ranking or monitoring. This screen will not use stale or offline prices.</div>
        </div>
      )}

      <section aria-label="F&O scanner controls" className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-white">Operating controls</h2>
            <p className="mt-0.5 text-[10px] text-slate-500">Choose a preset or schedule a custom start and paper end. Ranking is captured once at the selected start.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-pressed={monitoring}
              onClick={() => monitoring ? (setMonitoring(false), setAutoLiveTrade(false)) : void handleStart()}
              disabled={!sessionToken || scanLoading || (!monitoring && (scanWindowClosed || (scanStartMissed && !scanMatchesWindow)))}
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-45 ${monitoring ? 'bg-rose-500/20 text-rose-100 hover:bg-rose-500/30' : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'}`}
            >
              {monitoring ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {monitoring ? 'Pause scan' : windowMode === 'CUSTOM' ? currentTime < scanStartTime ? `Schedule for ${scanStartTime}` : scanMatchesWindow ? 'Resume custom scan' : 'Start custom scan' : currentTime < scanStartTime ? `Start at ${scanStartTime}` : 'Start scan'}
            </button>
          </div>
        </div>

        <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-6">
          <div className="rounded-xl border border-slate-800 bg-slate-950 p-2.5 text-[11px] text-slate-300">
            <span className="mb-2 flex items-center justify-between">Scan window <Clock className="h-3.5 w-3.5 text-cyan-300" /></span>
            <div className="flex gap-1.5">
              {FNO_SCAN_WINDOW_PRESETS.map(preset => (
                <button key={preset.mode} type="button" aria-pressed={windowMode === preset.mode} disabled={!canEditWindow} onClick={() => selectWindowMode(preset.mode)} className={`rounded-md px-2 py-1.5 text-[10px] font-semibold disabled:opacity-45 ${windowMode === preset.mode ? 'bg-cyan-500 text-slate-950' : 'bg-slate-800 text-slate-300'}`}>
                  {preset.label}
                </button>
              ))}
              <button type="button" aria-pressed={windowMode === 'CUSTOM'} disabled={!canEditWindow} onClick={() => selectWindowMode('CUSTOM')} className={`rounded-md px-2 py-1.5 text-[10px] font-semibold disabled:opacity-45 ${windowMode === 'CUSTOM' ? 'bg-cyan-500 text-slate-950' : 'bg-slate-800 text-slate-300'}`}>Custom</button>
            </div>
          </div>
          <label className="rounded-xl border border-slate-800 bg-slate-950 p-2.5 text-[11px] text-slate-300">
            <span className="mb-1 flex items-center justify-between">Scan start · IST <Clock className="h-3.5 w-3.5 text-cyan-300" /></span>
            {windowMode === 'CUSTOM'
              ? <input type="time" min="09:15" max="15:29" value={scanStartTime} disabled={!canEditWindow} onChange={event => updateScanStartTime(event.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-slate-100" />
              : <strong className="block rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-slate-100">{scanStartTime} IST</strong>}
          </label>
          <label className="rounded-xl border border-slate-800 bg-slate-950 p-2.5 text-[11px] text-slate-300">
            <span className="mb-1 flex items-center justify-between">Paper end / scan cutoff <Clock className="h-3.5 w-3.5 text-cyan-300" /></span>
            {windowMode === 'CUSTOM'
              ? <input type="time" min={nextMinute(scanStartTime)} max={FNO_LATEST_PAPER_END_TIME} value={scanEndTime} disabled={!canEditWindow} onChange={event => updateScanEndTime(event.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-slate-100" />
              : <strong className="block rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-slate-100">{scanEndTime} IST</strong>}
            <span className="mt-1 block text-[9px] text-slate-500">Live entry cutoff and hard exit: {liveEntryEndTime} IST</span>
          </label>
          <label className="rounded-xl border border-slate-800 bg-slate-950 p-2.5 text-[11px] text-slate-300">
            <span className="mb-1 block">PE stop-loss (%)</span>
            <input type="number" min="1" max="99" step="1" value={stopLossPct} disabled={!canEditWindow} onChange={event => updateStopLossPct(Number(event.target.value))} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-slate-100" />
            <span className="mt-1 block text-[9px] text-slate-500">Default {FNO_PE_DEFAULT_STOP_LOSS_PCT}%</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-2.5 text-[11px] text-emerald-100">
            <input type="checkbox" checked={autoPaperTrade} onChange={event => setAutoPaperTrade(event.target.checked)} className="accent-emerald-500" />
            <span><strong className="block text-slate-100">Paper entries</strong>{windowMode === 'CUSTOM' ? 'Confirm each simulated trade' : 'Automatic simulation · no broker order'}</span>
          </label>
          <label className={`flex items-center gap-2 rounded-xl border p-2.5 text-[11px] ${isLiveEnabled && sessionToken ? 'cursor-pointer border-amber-500/35 bg-amber-500/5 text-amber-100' : 'border-slate-800 bg-slate-950 text-slate-500'}`}>
            <input
              type="checkbox"
              checked={autoLiveTrade}
              disabled={!isLiveEnabled || !sessionToken}
              onChange={event => {
                if (event.target.checked && !window.confirm('Enable guarded live F&O PE orders? Orders use real funds and still require a complete ranking, break signal, fresh quote, valid option depth, and server-side validation.')) return;
                setAutoLiveTrade(event.target.checked);
              }}
              className="accent-amber-500"
            />
            <span><strong className="flex items-center gap-1 text-slate-100"><Lock className="h-3.5 w-3.5" />Live orders</strong>{windowMode === 'CUSTOM' ? 'Confirm each real order' : 'Real funds · explicit opt-in'}</span>
          </label>
        </div>
      </section>

      {scanEndTime > FNO_MARKET_CLOSE_TIME && (
        <div role="note" className="rounded-xl border border-cyan-500/25 bg-cyan-500/5 px-4 py-3 text-xs text-cyan-100">
          Paper positions may end at {scanEndTime} IST and use the last valid PE candle from the regular session, with its candle time shown. Live entries and positions always stop at {FNO_MARKET_CLOSE_TIME} IST.
        </div>
      )}

      {autoLiveTrade && (
        <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
          <strong>Live orders are armed.</strong> Orders use real funds. The server still enforces the authenticated Type B session, complete scan, entry signal, current quote, depth, spread, and order gates.
        </div>
      )}
      {hasUnresolvedPositions && (
        <div role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
          An unresolved position exists in a strategy. Keep the app server running and the MStock session connected; confirm any handoff before disconnecting.
        </div>
      )}
      {scanError && <p role="alert" className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{scanError}</p>}
      {feedError && <p role="alert" className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-100"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{feedError}</p>}
      {pendingEntry && (
        <section aria-label="Confirm custom-window F&O entry" aria-live="polite" className="rounded-xl border border-amber-400/40 bg-amber-500/10 p-4 text-xs text-amber-50">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-bold">Confirmation required · {pendingEntry.symbol} ATM PE</h2>
              <p className="mt-1 text-amber-100/80">Fresh PE price {formatPrice(pendingEntry.entryPrice)} · target +{FNO_PE_PROFIT_TARGET_PCT}% · stop-loss −{stopLossPct}% · hard exit {scanEndTime} IST.</p>
              <p className="mt-1 text-[10px] text-amber-100/70">This custom-window signal will not create a paper trade or send a broker order until you confirm it.</p>
              {!pendingIsFresh && <p role="alert" className="mt-2 text-rose-200">The quote is stale or the scan has stopped; wait for a fresh signal before confirming.</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              {autoPaperTrade && !pendingEntry.paperConfirmed && (
                <button type="button" disabled={!pendingIsFresh} onClick={confirmPaperEntry} className="rounded-lg bg-emerald-400 px-3 py-2 font-bold text-slate-950 disabled:cursor-not-allowed disabled:opacity-45">Confirm paper entry</button>
              )}
              {pendingEntry.paperConfirmed && <span className="rounded-lg border border-emerald-500/30 px-3 py-2 text-emerald-200">Paper confirmed</span>}
              {autoLiveTrade && isLiveEnabled && !pendingEntry.liveConfirmed && (
                <button type="button" disabled={!pendingIsFresh} onClick={() => void confirmLiveEntry()} className="rounded-lg bg-amber-300 px-3 py-2 font-bold text-slate-950 disabled:cursor-not-allowed disabled:opacity-45">Confirm real order</button>
              )}
              {pendingEntry.liveConfirmed && <span className="rounded-lg border border-amber-400/30 px-3 py-2 text-amber-100">Live confirmed/submitted</span>}
            </div>
          </div>
          {!autoPaperTrade && !autoLiveTrade && <p className="mt-3 text-[10px] text-amber-100/70">Enable paper entries or separately arm live orders to choose an execution mode.</p>}
        </section>
      )}

      <section className="grid gap-3 lg:grid-cols-[1.35fr_0.85fr]">
        <article className="overflow-hidden rounded-2xl border border-rose-500/25 bg-gradient-to-br from-rose-950/40 via-slate-900 to-slate-900 p-4 md:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-rose-300">Fixed session candidate · rank #1</p>
              <h2 className="mt-2 text-3xl font-bold tracking-tight text-white">{topLoser?.symbol || 'Awaiting snapshot'}</h2>
            </div>
            {topLoser ? (
              <div className="rounded-xl border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-right">
                <span className="block text-[10px] uppercase tracking-wide text-rose-200/70">Change at scan</span>
                <strong className="mt-0.5 block font-mono text-2xl text-rose-200">{topLoser.changePct.toFixed(2)}%</strong>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-right">
                <span className="block text-[10px] uppercase tracking-wide text-slate-500">Candidate</span>
                <strong className="mt-0.5 block text-sm text-slate-300">Not selected</strong>
              </div>
            )}
          </div>
          <p className="mt-3 max-w-2xl text-xs leading-relaxed text-slate-300">
            {topLoser
              ? `Selected once from ${scan?.matchedFnoCount ?? 'the'} returned losers matched to active F&O instruments. The strategy will not switch to another stock during this session.`
              : scan?.rankingReady
              ? 'No active F&O stock matched a negative mover in MStock’s returned NSE losers list.'
              : 'The selected stock appears after a valid MStock losers response is matched to active F&O instruments.'}
          </p>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              ['09:15 open', formatPrice(openingPrice ?? topLoser?.open)],
              ['Provider LTP', formatPrice(topLoser?.scanPrice)],
              ['Provider change', topLoser ? `${topLoser.changePct.toFixed(2)}%` : '—'],
              ['Latest spot', formatPrice(currentSpot)]
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-white/5 bg-slate-950/60 p-2">
                <span className="block text-[9px] uppercase tracking-wide text-slate-500">{label}</span>
                <strong className="mt-1 block truncate font-mono text-xs text-slate-100">{value}</strong>
              </div>
            ))}
          </div>
          {topLoser && scan && <p className="mt-3 text-[10px] text-slate-500">Captured {scan.scanCapturedAt.slice(11, 16)} IST · {scan.providerResultCount} provider results · {scan.matchedFnoCount} matched active F&amp;O instruments · fixed for this session.</p>}
        </article>

        <article className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 md:p-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-cyan-300">Next action</p>
              <h2 className="mt-1 text-base font-bold text-white">
                {scanLoading
                  ? scanProgressView?.title || 'Starting F&O scan'
                  : hasOpenPosition ? 'Manage open position' : breakConfirmed ? 'Validate ATM PE' : topLoser ? 'Watch the selected loser' : 'Prepare the scan'}
              </h2>
            </div>
            {scanLoading
              ? <Activity className="h-5 w-5 animate-pulse text-cyan-300" />
              : hasOpenPosition ? <Shield className="h-5 w-5 text-cyan-300" /> : <ArrowDownRight className="h-5 w-5 text-rose-300" />}
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-300" aria-live={scanLoading ? 'polite' : undefined}>
            {scanLoading
              ? scanProgressView?.detail || 'Waiting for the server to report scan progress.'
              : nextStep?.detail || 'All workflow stages are complete.'}
          </p>
          {scanLoading && scanProgressView && scanProgress && (
            <div className="mt-3 rounded-lg border border-cyan-500/20 bg-slate-950/60 p-2.5">
              <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                <span>{scanProgressView.elapsedSeconds}s elapsed</span>
                {scanProgressTime && <span>Last update {scanProgressTime} IST</span>}
              </div>
              <div
                className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800"
                role="progressbar"
                aria-label="F&O scan progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={scanProgressView.percentage ?? undefined}
                aria-valuetext={scanProgressView.percentage === null ? scanProgressView.title : `${scanProgressView.percentage}% · ${scanProgressView.title}`}
              >
                <div
                  className={`h-full rounded-full bg-cyan-400 transition-all duration-500 ${scanProgressView.percentage === null ? 'w-1/3 animate-pulse' : ''}`}
                  style={scanProgressView.percentage === null ? undefined : { width: `${scanProgressView.percentage}%` }}
                />
              </div>
            </div>
          )}
          <div className="mt-4 space-y-2 border-t border-slate-800 pt-3 text-[11px]">
            <div className="flex justify-between gap-3"><span className="text-slate-500">Break signal</span><strong className={breakConfirmed ? 'text-emerald-300' : 'text-slate-200'}>{breakConfirmed ? 'Confirmed · completed close below open' : 'Waiting for completed close below open'}</strong></div>
            <div className="flex justify-between gap-3"><span className="text-slate-500">ATM PE</span><strong className="max-w-[65%] truncate text-right text-slate-200">{peContract?.symbol || 'Not validated'}{peContract && ` · ${formatPrice(pePrice)}`}</strong></div>
            <div className="flex justify-between gap-3"><span className="text-slate-500">Exit rule</span><strong className="text-right text-slate-200">+{FNO_PE_PROFIT_TARGET_PCT}% / −{stopLossPct}% · paper {scanEndTime} · live {liveEntryEndTime} IST</strong></div>
            <div className="flex justify-between gap-3"><span className="text-slate-500">Freshness</span><strong className="text-right text-slate-200">{updatedAt ? `Verified ${updatedAt} IST` : 'Not yet verified'}</strong></div>
          </div>
        </article>
      </section>

      <section aria-label="F&O strategy workflow" className="rounded-2xl border border-slate-800 bg-slate-900/65 p-4">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div><h2 className="text-sm font-bold text-white">Strategy progress</h2><p className="mt-0.5 text-[10px] text-slate-500">Missing, stale, or incomplete data blocks entries; no older value is substituted.</p></div>
          <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${monitoring ? 'bg-emerald-500/15 text-emerald-200' : 'bg-slate-800 text-slate-400'}`}>{monitoring ? 'MONITORING' : 'PAUSED'}</span>
        </div>
        <ol className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {workflowSteps.map((step, index) => (
            <li key={step.id} className={`rounded-xl border p-3 ${getStepClass(step.state)}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[9px] font-bold uppercase tracking-[0.16em] opacity-70">Step {index + 1}</span>
                <span className="text-[9px] font-bold tracking-wide">{step.state}</span>
              </div>
              <h3 className="mt-1 text-xs font-bold">{step.title}</h3>
              <p className="mt-1.5 text-[10px] leading-relaxed opacity-85">{step.detail}</p>
            </li>
          ))}
        </ol>
      </section>

      <p role="note" className="rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5 text-[10px] leading-relaxed text-slate-400">
        <strong className="text-cyan-300">Data source:</strong> Live ranking uses MStock NSE All-stocks losers and its provider percentage change; the returned list may omit eligible F&amp;O stocks, so it does not guarantee the true worst loser across the full universe. Entry validation uses today’s IST one-minute candles, with the latest candle no more than 120 seconds old. Provider timestamps are not independently certified by the exchange; expired values are cleared.
        {scan?.dataNotice ? <span className="block pt-1">{scan.dataNotice}</span> : null}
      </p>

      <details open={Boolean(scan && !scan.rankingReady)} className="rounded-2xl border border-slate-800 bg-slate-900/65 p-3">
        <summary className="cursor-pointer list-none text-xs font-bold text-slate-100 marker:hidden">
          <span className="flex items-center justify-between gap-3">Provider loser snapshot <span className="text-[10px] font-normal text-slate-500">{scan ? `${scan.providerResultCount} results · ${scan.matchedFnoCount} F&O matches · ${scan.omittedCount} blockers` : 'No snapshot saved'}</span></span>
        </summary>
        <div className="mt-3">
          {scan && comparedStocks.length > 0 ? (
            <div className="overflow-hidden rounded-xl border border-slate-800">
              <div className="border-b border-slate-800 bg-slate-950 px-3 py-2 text-[10px] text-slate-400">Snapshot {scan.marketDate} at {scan.scanStartTime} IST · {scan.rankingReady ? 'provider response usable' : 'ranking blockers — entries blocked'} · fixed for this session</div>
              <div className="max-h-72 overflow-auto">
                <table className="w-full min-w-[600px] text-left text-[11px]">
                  <thead className="sticky top-0 bg-slate-950 text-slate-500"><tr><th className="p-2.5">Loser rank</th><th className="p-2.5">F&amp;O stock</th><th className="p-2.5 text-right">09:15 open</th><th className="p-2.5 text-right">Provider LTP</th><th className="p-2.5 text-right">Provider change</th><th className="p-2.5">Result</th></tr></thead>
                  <tbody className="divide-y divide-slate-800 bg-slate-900/50 font-mono">
                    {comparedStocks.map(stock => (
                      <tr key={stock.symbol} className={stock.loserRank === 1 ? 'bg-rose-500/10 text-white' : 'text-slate-300'}>
                        <td className="p-2.5">{stock.loserRank ? `#${stock.loserRank}` : '—'}</td>
                        <td className="p-2.5 font-sans font-semibold">{stock.symbol}</td>
                        <td className="p-2.5 text-right">{formatPrice(stock.open)}</td>
                        <td className="p-2.5 text-right">{formatPrice(stock.scanPrice)}</td>
                        <td className={`p-2.5 text-right ${stock.changePct < 0 ? 'text-rose-300' : stock.changePct > 0 ? 'text-emerald-300' : 'text-slate-300'}`}>{stock.changePct > 0 ? '+' : ''}{stock.changePct.toFixed(2)}%</td>
                        <td className="p-2.5">{stock.loserRank ? `Returned loser #${stock.loserRank}` : 'Provider result'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {scan.omitted.length > 0 && <p className="border-t border-slate-800 px-3 py-2 text-[10px] text-amber-200">Ranking blockers: {scan.omitted.slice(0, 12).join(' · ')}{scan.omitted.length > 12 ? ` · +${scan.omitted.length - 12} more` : ''}</p>}
            </div>
          ) : scan?.rankingReady ? <p className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-[11px] text-slate-400">MStock returned {scan.providerResultCount} NSE losers, but none matched a negative mover to the active F&amp;O instruments in the current master.</p> : <p className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-[11px] text-slate-400">No provider loser snapshot is available for the current IST session.</p>}
        </div>
      </details>

      {(paperTrades.length > 0 || liveTrades.length > 0) && (
        <details open={unresolvedPaper || unresolvedLive} className="rounded-2xl border border-slate-800 bg-slate-900/65 p-3">
          <summary className="cursor-pointer text-xs font-bold text-slate-100">F&amp;O trade history <span className="ml-2 font-normal text-slate-500">{paperTrades.length} paper · {liveTrades.length} live</span></summary>
          <div className="mt-3 overflow-x-auto rounded-xl border border-slate-800">
            <div className="flex items-center justify-between gap-3 border-b border-slate-800 bg-slate-950 px-3 py-2">
              <h3 className="flex items-center gap-1.5 text-[11px] font-bold text-slate-200"><Shield className="h-3.5 w-3.5 text-cyan-300" />Paper simulations and broker-managed trades</h3>
              <button type="button" onClick={clearPaperTrades} className="text-[10px] text-slate-400 hover:text-white">Clear closed paper log</button>
            </div>
            <table className="w-full min-w-[740px] text-left text-[11px]">
              <thead className="bg-slate-950/80 text-slate-500"><tr><th className="p-2.5">Mode / Date</th><th className="p-2.5">Stock / PE</th><th className="p-2.5 text-right">Entry</th><th className="p-2.5 text-right">Latest / Exit</th><th className="p-2.5">Status</th><th className="p-2.5 text-right">P&amp;L</th><th className="p-2.5">Action / note</th></tr></thead>
              <tbody className="divide-y divide-slate-800 bg-slate-900/40 font-mono">
                {paperTrades.map(trade => {
                  const fresh = isFreshMStockCandle(trade.date, trade.priceAsOfMs, now);
                  const exitPriceTime = formatIstTimeAt(trade.exitPriceAsOfMs);
                  const afterCloseExit = trade.exitReason === 'TIME_LIMIT_LAST_MARKET_CANDLE';
                  return (
                    <tr key={trade.id}>
                      <td className="p-2.5 text-emerald-200">Paper · {trade.date}</td><td className="p-2.5 font-sans text-slate-200">{trade.symbol} · {trade.peSymbol}</td>
                      <td className="p-2.5 text-right">{trade.status === 'CLOSED_PAPER' ? <>{formatPrice(trade.exitPrice)}{afterCloseExit && <span className="block text-[9px] text-slate-500">PE candle {exitPriceTime || 'time unavailable'} IST</span>}</> : fresh ? formatPrice(trade.currentPrice) : 'Stale'}</td>
                      <td className="p-2.5">{trade.status === 'OPEN_PAPER' ? 'Open paper' : afterCloseExit ? `Paper end ${trade.exitAt} IST · last regular-session candle ${exitPriceTime || 'time unavailable'} IST` : `${trade.exitReason === 'TIME_LIMIT' ? 'Scan-end hard exit' : trade.exitReason === 'STOP_LOSS' ? `Stop-loss −${trade.stopLossPct ?? FNO_PE_DEFAULT_STOP_LOSS_PCT}%` : trade.exitReason === 'PROFIT_TARGET' ? `Target +${trade.targetProfitPct ?? FNO_PE_PROFIT_TARGET_PCT}%` : trade.exitReason || 'Closed'} · ${trade.exitAt || ''}`}</td>
                      <td className={`p-2.5 text-right ${trade.pnl >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{fresh || trade.status === 'CLOSED_PAPER' ? formatPnl(trade.pnl) : '—'}</td>
                      <td className="p-2.5">{trade.status === 'OPEN_PAPER' ? <button type="button" disabled={!fresh} onClick={() => closePaperTrade(trade)} className="text-rose-300 disabled:opacity-40">Square off paper</button> : '—'}</td>
                    </tr>
                  );
                })}
                {liveTrades.map(trade => (
                  <tr key={trade.id}>
                    <td className="p-2.5 text-amber-200">Live · {trade.tradeDate}</td><td className="p-2.5 font-sans text-slate-200">{trade.underlyingSymbol} · {trade.peSymbol}</td>
                    <td className="p-2.5 text-right">{formatPrice(trade.entryAveragePrice)}</td><td className="p-2.5 text-right">{formatPrice(trade.currentPrice)}</td>
                    <td className="p-2.5">{trade.status}{trade.exitReason ? ` · ${trade.exitReason === 'TIME_LIMIT' ? 'Scan-end hard exit' : trade.exitReason}` : ''}</td><td className="p-2.5 text-right">Broker managed</td><td className="p-2.5 text-amber-300">{trade.error || 'Server exits active'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      <details className="rounded-2xl border border-cyan-500/20 bg-slate-900/65 p-3">
        <summary className="cursor-pointer text-xs font-bold text-slate-100">Historical stock-direction test</summary>
        <div className="mt-3 space-y-3">
          <p className="text-[10px] leading-relaxed text-slate-400">Uses archived F&amp;O snapshots, exact previous closes, and NSE stock candles only. It tests whether the top loser closes lower 15 minutes after its first completed close below the 09:15 open; it does not simulate PE premiums or P&amp;L.</p>
          <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <label className="text-[10px] text-slate-400">From date<input type="date" value={backtestStartDate} max={addIsoDateDays(getIstDateString(), -1)} disabled={backtestLoading} onChange={event => setBacktestStartDate(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100" /></label>
            <label className="text-[10px] text-slate-400">To date<input type="date" value={backtestEndDate} max={addIsoDateDays(getIstDateString(), -1)} disabled={backtestLoading} onChange={event => setBacktestEndDate(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100" /></label>
            <button type="button" onClick={() => void runHistoricalBacktest()} disabled={!sessionToken || backtestLoading || !backtestStartDate || !backtestEndDate} className="inline-flex items-center justify-center gap-2 rounded-lg bg-cyan-600 px-4 py-2 text-xs font-bold text-white hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-45">
              <RefreshCw className={`h-3.5 w-3.5 ${backtestLoading ? 'animate-spin' : ''}`} />{backtestLoading ? 'Running…' : 'Run backtest'}
            </button>
          </div>
          <p className="text-[10px] text-slate-500">Configured {scanStartTime}–{scanEndTime} IST · historical signal window ends at {liveEntryEndTime} IST · the 15-minute outcome may extend beyond it · max 31 calendar days.</p>
          {backtestLoading && <p role="status" className="text-xs text-cyan-200">Reading archived F&amp;O snapshots, previous closes, and stock candles for each session.</p>}
          {backtestError && <p role="alert" className="flex items-start gap-1.5 text-xs text-rose-300"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{backtestError}</p>}
          {backtestResult && (
            <div className="space-y-3 border-t border-slate-800 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[10px] text-slate-400">{backtestResult.dataNotice}</p>
                {backtestResult.results.length > 0 && <button type="button" onClick={downloadBacktestCsv} className="rounded-lg border border-slate-700 px-3 py-1.5 text-[10px] text-slate-200 hover:bg-slate-800">Download CSV</button>}
              </div>
              <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  ['Sessions', String(backtestResult.summary.sessionsRequested)],
                  ['Signals tested', String(backtestResult.summary.signals)],
                  ['Closed lower at +15m', String(backtestResult.summary.followedThrough)],
                  ['Did not close lower', String(backtestResult.summary.didNotFollowThrough)],
                  ['Downside follow-through', `${backtestResult.summary.followThroughRatePct.toFixed(2)}%`],
                  ['Untestable sessions', `${backtestResult.summary.untestableSessions} / ${backtestResult.summary.sessionsRequested}`]
                ].map(([label, value]) => <div key={label} className="rounded-lg border border-slate-800 bg-slate-950/70 p-2"><span className="block text-[9px] text-slate-500">{label}</span><strong className="mt-1 block text-xs text-slate-100">{value}</strong></div>)}
              </div>
              {backtestResult.results.length > 0 && <div className="overflow-x-auto rounded-lg border border-slate-800"><table className="w-full min-w-[760px] text-left text-[10px]"><thead className="bg-slate-950 text-slate-500"><tr><th className="p-2">Date</th><th className="p-2">Top loser</th><th className="p-2">Scan change</th><th className="p-2">Below-open signal</th><th className="p-2">Close +15m</th><th className="p-2 text-right">Stock move</th><th className="p-2">Result</th></tr></thead><tbody className="divide-y divide-slate-800 font-mono">{backtestResult.results.map(result => <tr key={`${result.date}-${result.symbol}`}><td className="p-2">{result.date}</td><td className="p-2 font-sans">#{result.rank} {result.symbol}</td><td className="p-2">{result.changePct.toFixed(2)}%</td><td className="p-2">{result.signalTime} · {formatPrice(result.signalClose)}</td><td className="p-2">{result.outcomeTime} · {formatPrice(result.outcomeClose)}</td><td className={`p-2 text-right ${result.followThroughPct < 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{result.followThroughPct.toFixed(2)}%</td><td className="p-2">{result.followThroughPct < 0 ? 'Lower' : 'Not lower'}</td></tr>)}</tbody></table></div>}
              <details className="rounded-lg border border-slate-800 bg-slate-950/60 p-2 text-[10px] text-slate-300"><summary className="cursor-pointer">Session diagnostics ({backtestResult.days.length})</summary><div className="mt-2 max-h-64 overflow-auto">{backtestResult.days.map(day => <div key={day.date} className="border-t border-slate-800 py-2 first:border-0"><strong className={day.status === 'UNTESTABLE' ? 'text-amber-200' : day.status === 'FOLLOW_THROUGH' ? 'text-emerald-300' : 'text-slate-200'}>{day.date} · {day.status}</strong><span className="ml-2 text-slate-400">{day.reason}</span>{day.omittedSymbols?.length ? <div className="mt-1 text-slate-500">{day.omittedSymbols.slice(0, 8).join(' · ')}{day.omittedSymbols.length > 8 ? ` · +${day.omittedSymbols.length - 8} more` : ''}</div> : null}</div>)}</div></details>
            </div>
          )}
        </div>
      </details>

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3 text-[10px] text-slate-500">
        <span><Activity className="mr-1 inline h-3 w-3" />F&amp;O strategy only · independent of NIFTY 50</span>
        <span>Paper exits at +{FNO_PE_PROFIT_TARGET_PCT}% target, −{stopLossPct}% stop, or {scanEndTime} IST · live cutoff {liveEntryEndTime} IST</span>
      </footer>
    </main>
  );
}