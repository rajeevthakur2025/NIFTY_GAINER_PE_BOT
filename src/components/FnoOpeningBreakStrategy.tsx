import { Activity, AlertCircle, Clock, Lock, Pause, Play, RefreshCw, Shield, TrendingDown } from 'lucide-react';
import { getIstDateString, isFreshMStockCandle } from '../breakout/liveQuote';
import { FNO_LATEST_PAPER_END_TIME, FNO_MARKET_CLOSE_TIME, FNO_SCAN_WINDOW_PRESETS } from '../utils/fnoOpeningBreakStrategy';
import { FNO_PE_DEFAULT_STOP_LOSS_PCT, FNO_PE_PROFIT_TARGET_PCT } from '../utils/livePeExit';
import type { FnoOpeningBreakMonitorState } from '../hooks/useFnoOpeningBreakMonitor';

interface FnoOpeningBreakStrategyProps {
  sessionToken: string | null;
  liveTradingEnabled: boolean;
  liveOrderSupported: boolean;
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

function formatPrice(value: number | null | undefined): string {
  return Number.isFinite(value) && Number(value) > 0 ? `₹${Number(value).toFixed(2)}` : '—';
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

export default function FnoOpeningBreakStrategy({
  sessionToken,
  liveTradingEnabled,
  liveOrderSupported,
  monitor
}: FnoOpeningBreakStrategyProps) {
  const {
    scan,
    setScan,
    scanLoading,
    setScanLoading,
    scanError,
    setScanError,
    backtestEndDate,
    setBacktestEndDate,
    backtestStartDate,
    setBacktestStartDate,
    backtestLoading,
    setBacktestLoading,
    backtestError,
    setBacktestError,
    backtestResult,
    setBacktestResult,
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
    setPaperTrades,
    liveTrades,
    setLiveTrades,
    currentSpot,
    setCurrentSpot,
    openingPrice,
    setOpeningPrice,
    breakConfirmed,
    setBreakConfirmed,
    peContract,
    setPeContract,
    pePrice,
    setPePrice,
    candlesLoading,
    setCandlesLoading,
    updatedAt,
    setUpdatedAt,
    feedError,
    setFeedError,
    now,
    topLoser,
    isLiveEnabled,
    scanMatchesWindow,
    hardExitAtMs,
    unresolvedPaper,
    unresolvedLive,
    loadRanking: runFnoRanking,
    refreshLiveTrades: refreshFnoLiveTrades,
    handleStart: startFnoMonitoring,
    confirmPaperEntry,
    confirmLiveEntry,
    runHistoricalBacktest: runFnoBacktest,
    downloadBacktestCsv: downloadFnoBacktestCsv,
    closePaperTrade: closeFnoPaperTrade,
    clearPaperTrades: clearFnoPaperTrades
  } = monitor;

  const targetExitAt = paperTrades.find(trade => trade.status === 'OPEN_PAPER')?.exitAtMs;
  const liveGate = liveTradingEnabled && liveOrderSupported;
  const currentTime = getIstTime();
  const beforeScanStart = currentTime < scanStartTime;
  const scanStartMissed = !scanLoading && currentTime > scanStartTime && !scanMatchesWindow;
  const scanWindowClosed = currentTime >= scanEndTime;
  const pendingIsFresh = Boolean(pendingEntry && isFreshMStockCandle(pendingEntry.marketDate, pendingEntry.priceAsOfMs, now) && monitoring && currentTime < liveEntryEndTime);
  const comparedStocks = scan?.compared || scan?.ranked.map(stock => ({
    symbol: stock.symbol,
    open: stock.open,
    scanPrice: stock.scanPrice,
    changePct: stock.changePct,
    loserRank: stock.rank
  })) || [];
  const fnoScanStatus = !sessionToken
    ? 'Connect MStock before requesting the NSE losers list.'
    : beforeScanStart
    ? `Waiting for ${scanStartTime} IST; the provider losers list is captured once at scan start.`
    : scanLoading
    ? 'Requesting MStock NSE All-stocks losers and matching returned symbols to active F&O instruments.'
    : scanStartMissed && !scanWindowClosed
    ? `The ${scanStartTime} snapshot minute was missed; no later ranking will be substituted.`
    : scanWindowClosed && !scanMatchesWindow
    ? `The ${scanStartTime} scan start was missed; no later price snapshot will be substituted.`
    : scanError
    ? 'The scan-start comparison did not complete; resolve the message below.'
    : scan?.rankingReady
    ? `Captured at ${scan.scanCapturedAt.slice(11, 16)} IST: ${scan.providerResultCount} provider results; ${scan.matchedFnoCount} matched active F&O stocks; ${scan.ranked.length} returned losers ranked.`
    : scan
    ? 'Missing active-F&O instrument mappings or invalid provider data block entries.'
    : windowMode === 'CUSTOM'
    ? `No snapshot yet. Schedule monitoring to capture the ranking at ${scanStartTime}; paper ends at ${scanEndTime} IST.`
    : `No snapshot yet. Start monitoring before ${scanStartTime} IST to capture the ranking automatically.`;
  const fnoRankStatus = !scan
    ? 'Waiting for the provider’s NSE losers response.'
    : !scan.rankingReady
    ? 'Missing active-F&O mappings or invalid provider data block automatic entries.'
    : topLoser
    ? `Captured #1 returned F&O loser: ${topLoser.symbol} (${topLoser.changePct.toFixed(2)}% at ${scan.scanStartTime} IST).`
    : `No active F&O stock matched a negative mover in the returned list at ${scan.scanStartTime} IST.`;
  const fnoBreakStatus = !topLoser
    ? 'A top loser must be available before a price-break check can run.'
    : !scan?.rankingReady
    ? 'Waiting for a usable provider ranking; trigger checks are blocked until then.'
    : !monitoring
    ? `Start monitoring to check closes from ${scanStartTime} onward against the selected stock’s 09:15 open.`
    : candlesLoading
    ? `Refreshing ${topLoser.symbol} spot and ATM PE candles.`
    : openingPrice === null
    ? `Monitoring ${topLoser.symbol}; waiting for fresh today-only spot and option candles.`
    : breakConfirmed
    ? `Break confirmed: a completed one-minute close is below ${topLoser.symbol}’s 09:15 open (${formatPrice(openingPrice)}).`
    : `Waiting for a completed one-minute candle to close below ${topLoser.symbol}’s 09:15 open (${formatPrice(openingPrice)}); latest spot ${formatPrice(currentSpot)}.`;
  const openFnoPaperTrade = paperTrades.find(trade => trade.status === 'OPEN_PAPER');
  const openFnoLiveTrade = liveTrades.find(trade => !['CLOSED', 'ENTRY_REJECTED', 'ENTRY_CANCELLED'].includes(trade.status));
  const fnoOptionStatus = openFnoPaperTrade
    ? `Paper position open in ${openFnoPaperTrade.peSymbol}; exit on +${FNO_PE_PROFIT_TARGET_PCT}% target, −${stopLossPct}% stop or at ${scanEndTime} IST.`
    : openFnoLiveTrade
    ? `Live position ${openFnoLiveTrade.status} in ${openFnoLiveTrade.peSymbol}; server manages the +${FNO_PE_PROFIT_TARGET_PCT}% target, stop-loss or ${liveEntryEndTime} IST hard exit.`
    : peContract
    ? `ATM PE ${peContract.symbol} is selected; latest validated premium ${formatPrice(pePrice)}. Entry still depends on the break, monitoring, entry modes, and live safeguards.`
    : breakConfirmed
    ? 'Break confirmed; waiting for a fresh ATM PE contract and current-session option candle.'
    : 'The ATM PE contract and current-session premium are validated during monitoring; no entry is allowed before the break.';

  return (
    <section className="space-y-3 rounded-2xl border border-rose-500/25 bg-slate-900/80 p-3 shadow-lg">
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
        <div>
          <h3 className="flex items-center gap-2 text-base font-bold text-white">
            <TrendingDown className="h-4 w-4 text-rose-300" />
            F&amp;O Scan-Start Loser → ATM PE
          </h3>
          <p className="mt-1 text-[11px] leading-snug text-slate-400">
            Capture MStock’s returned NSE losers once at the configured scan start, filter to active F&amp;O stocks, and monitor the most negative match for a completed close below its 09:15 open. The provider may omit eligible F&amp;O stocks.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => runFnoRanking()}
            disabled={!sessionToken || windowMode === 'CUSTOM' || beforeScanStart || scanStartMissed || scanWindowClosed || scanLoading || monitoring || scanMatchesWindow}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${scanLoading ? 'animate-spin' : ''}`} />
            {scanLoading ? 'Capturing F&O…' : windowMode === 'CUSTOM' ? 'Custom · scheduled start' : beforeScanStart ? `Available at ${scanStartTime}` : scanWindowClosed ? 'Window closed' : scanMatchesWindow ? 'Ranking captured' : 'Capture ranking'}
          </button>
          <button
            type="button"
            onClick={monitoring ? () => {
              setMonitoring(false);
              setAutoLiveTrade(false);
            } : startFnoMonitoring}
            disabled={!sessionToken || scanLoading || (!monitoring && (scanWindowClosed || (scanStartMissed && !scanMatchesWindow)))}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-50 ${monitoring ? 'bg-rose-500/20 text-rose-200 hover:bg-rose-500/30' : 'bg-emerald-500 text-white hover:bg-emerald-400'}`}
          >
            {monitoring ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {monitoring ? 'Pause monitor' : windowMode === 'CUSTOM' ? beforeScanStart ? `Schedule for ${scanStartTime}` : scanMatchesWindow ? 'Resume custom scan' : 'Start custom scan' : beforeScanStart ? `Start at ${scanStartTime}` : 'Start monitoring'}
          </button>
        </div>
      </div>

      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-6">
        <div className="rounded-xl border border-slate-800 bg-slate-950 p-2 text-[11px] text-slate-300">
          <span className="mb-2 flex items-center justify-between">Scan window <Clock className="h-3.5 w-3.5 text-cyan-300" /></span>
          <div className="flex gap-1">
            {FNO_SCAN_WINDOW_PRESETS.map(preset => <button key={preset.mode} type="button" aria-pressed={windowMode === preset.mode} disabled={unresolvedPaper || unresolvedLive || monitoring || backtestLoading || scanLoading || Boolean(scanMatchesWindow)} onClick={() => selectWindowMode(preset.mode)} className={`rounded px-2 py-1.5 text-[10px] font-semibold disabled:opacity-45 ${windowMode === preset.mode ? 'bg-cyan-500 text-slate-950' : 'bg-slate-800 text-slate-300'}`}>{preset.label}</button>)}
            <button type="button" aria-pressed={windowMode === 'CUSTOM'} disabled={unresolvedPaper || unresolvedLive || monitoring || backtestLoading || scanLoading || Boolean(scanMatchesWindow)} onClick={() => selectWindowMode('CUSTOM')} className={`rounded px-2 py-1.5 text-[10px] font-semibold disabled:opacity-45 ${windowMode === 'CUSTOM' ? 'bg-cyan-500 text-slate-950' : 'bg-slate-800 text-slate-300'}`}>Custom</button>
          </div>
        </div>
        <label className="rounded-xl border border-slate-800 bg-slate-950 p-2 text-[11px] text-slate-300">
          <span className="mb-1 flex items-center justify-between">Scan start · IST <Clock className="h-3.5 w-3.5 text-cyan-300" /></span>
          {windowMode === 'CUSTOM' ? <input type="time" min="09:15" max="15:29" value={scanStartTime} disabled={unresolvedPaper || unresolvedLive || monitoring || backtestLoading || scanLoading || Boolean(scanMatchesWindow)} onChange={event => updateScanStartTime(event.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-slate-100" /> : <strong className="block rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-slate-100">{scanStartTime} IST</strong>}
        </label>
        <label className="rounded-xl border border-slate-800 bg-slate-950 p-2 text-[11px] text-slate-300">
          <span className="mb-1 flex items-center justify-between">Paper end / scan cutoff <Clock className="h-3.5 w-3.5 text-cyan-300" /></span>
          {windowMode === 'CUSTOM' ? <input type="time" min={nextMinute(scanStartTime)} max={FNO_LATEST_PAPER_END_TIME} value={scanEndTime} disabled={unresolvedPaper || unresolvedLive || monitoring || backtestLoading || scanLoading || Boolean(scanMatchesWindow)} onChange={event => updateScanEndTime(event.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-slate-100" /> : <strong className="block rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-slate-100">{scanEndTime} IST</strong>}
          <span className="mt-1 block text-[9px] text-slate-500">Live cutoff / hard exit: {liveEntryEndTime} IST</span>
        </label>
        <label className="rounded-xl border border-slate-800 bg-slate-950 p-2 text-[11px] text-slate-300">
          <span className="mb-1 block">PE stop-loss (%)</span>
          <input type="number" min="1" max="99" step="1" value={stopLossPct} disabled={unresolvedPaper || unresolvedLive || monitoring || backtestLoading || Boolean(scanMatchesWindow)} onChange={event => updateStopLossPct(Number(event.target.value))} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-slate-100" />
          <span className="mt-1 block text-[9px] text-slate-500">Default {FNO_PE_DEFAULT_STOP_LOSS_PCT}%</span>
        </label>
        <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-800 bg-slate-950 p-2 text-[11px] text-slate-300">
          <input
            type="checkbox"
            checked={autoPaperTrade}
            onChange={event => setAutoPaperTrade(event.target.checked)}
            className="accent-emerald-500"
          />
          <span><strong className="block text-slate-100">Paper entries</strong>{windowMode === 'CUSTOM' ? 'Confirm each simulated trade' : 'Automatic simulation only'}</span>
        </label>
        <label className={`flex items-center gap-2 rounded-xl border p-2 text-[11px] ${liveGate ? 'cursor-pointer border-amber-500/30 bg-amber-500/5 text-amber-100' : 'border-slate-800 bg-slate-950 text-slate-500'}`}>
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
          <span className="flex items-center gap-1"><Lock className="h-3.5 w-3.5" /><strong>Live orders</strong> · {windowMode === 'CUSTOM' ? 'confirm each' : 'armed'}</span>
        </label>
      </div>

      {scanEndTime > FNO_MARKET_CLOSE_TIME && (
        <p role="note" className="rounded-xl border border-cyan-500/25 bg-cyan-500/5 p-2 text-[10px] text-cyan-100">
          Paper positions ending after market close use the last valid regular-session PE candle, with its time shown. Live entries and positions always stop at {FNO_MARKET_CLOSE_TIME} IST.
        </p>
      )}

      {pendingEntry && (
        <div role="status" aria-live="polite" className="rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 text-xs text-amber-50">
          <strong>Confirm custom-window entry · {pendingEntry.symbol} ATM PE</strong>
          <p className="mt-1">Premium {formatPrice(pendingEntry.entryPrice)} · +{FNO_PE_PROFIT_TARGET_PCT}% target · −{stopLossPct}% stop · paper {scanEndTime} IST / live {liveEntryEndTime} IST cutoff.</p>
          {!pendingIsFresh && <p role="alert" className="mt-1 text-rose-200">The quote is stale or the scan has stopped; wait for a fresh signal.</p>}
          <div className="mt-2 flex flex-wrap gap-2">
            {autoPaperTrade && !pendingEntry.paperConfirmed && <button type="button" disabled={!pendingIsFresh} onClick={confirmPaperEntry} className="rounded-lg bg-emerald-400 px-3 py-1.5 font-bold text-slate-950 disabled:opacity-45">Confirm paper entry</button>}
            {pendingEntry.paperConfirmed && <span className="rounded-lg border border-emerald-500/30 px-3 py-1.5 text-emerald-200">Paper confirmed</span>}
            {autoLiveTrade && liveGate && !pendingEntry.liveConfirmed && <button type="button" disabled={!pendingIsFresh} onClick={() => void confirmLiveEntry()} className="rounded-lg bg-amber-300 px-3 py-1.5 font-bold text-slate-950 disabled:opacity-45">Confirm real order</button>}
            {pendingEntry.liveConfirmed && <span className="rounded-lg border border-amber-400/30 px-3 py-1.5 text-amber-100">Live confirmed/submitted</span>}
          </div>
        </div>
      )}

      <div aria-label="F&O strategy progress" className="rounded-xl border border-rose-500/25 bg-rose-950/10 p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-white">F&amp;O strategy progress</h4>
            <p className="mt-1 text-[10px] text-slate-400">Missing or stale data blocks entry; no stale substitute is used.</p>
          </div>
          <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${monitoring ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-800 text-slate-300'}`}>
            {monitoring ? 'MONITORING' : 'NOT MONITORING'}
          </span>
        </div>
        <ol className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
          {[
            { title: '1 · Capture provider losers', detail: fnoScanStatus, done: Boolean(scan?.rankingReady && scanMatchesWindow), active: scanLoading || (!scan && !beforeScanStart && !scanWindowClosed && Boolean(sessionToken)), blocked: Boolean(scanError || (scan && !scan.rankingReady)) },
            { title: '2 · Select the top returned loser', detail: fnoRankStatus, done: Boolean(scan?.rankingReady && scanMatchesWindow), active: Boolean(scan?.rankingReady && topLoser), blocked: Boolean(scan && !scan.rankingReady) },
            { title: '3 · Wait for close below open', detail: fnoBreakStatus, done: breakConfirmed, active: Boolean(topLoser && monitoring && !breakConfirmed), blocked: Boolean(topLoser && !scan?.rankingReady) },
            { title: '4 · Verify ATM PE and manage exit', detail: fnoOptionStatus, done: Boolean(openFnoPaperTrade || openFnoLiveTrade), active: Boolean(peContract && !openFnoPaperTrade && !openFnoLiveTrade), blocked: Boolean(scan && !scan.rankingReady) }
          ].map(step => (
            <li key={step.title} className={`rounded-lg border p-2 ${step.blocked ? 'border-rose-500/30 bg-rose-500/5' : step.done ? 'border-emerald-500/30 bg-emerald-500/5' : step.active ? 'border-amber-500/30 bg-amber-500/5' : 'border-slate-800 bg-slate-950/70'}`}>
              <strong className={`block text-[11px] ${step.blocked ? 'text-rose-200' : step.done ? 'text-emerald-200' : step.active ? 'text-amber-200' : 'text-slate-300'}`}>
                {step.blocked ? 'BLOCKED · ' : step.done ? 'DONE · ' : step.active ? 'ACTIVE · ' : 'WAITING · '}{step.title}
              </strong>
              <p className="mt-1 text-[10px] leading-snug text-slate-300">{step.detail}</p>
            </li>
          ))}
        </ol>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs text-slate-300">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <span>Provider results: <strong>{scan?.providerResultCount ?? '—'}</strong></span>
            <span>F&amp;O matches: <strong>{scan?.matchedFnoCount ?? '—'}</strong> / {scan?.universeTotal ?? '—'}</span>
            <span>Ranked losers: <strong className="text-rose-300">{scan?.ranked.length ?? '—'}</strong></span>
            <span>Top loser: <strong className="text-white">{topLoser?.symbol || '—'}</strong>{topLoser ? ` (${topLoser.changePct.toFixed(2)}% at scan)` : ''}</span>
            <span>Scan price: <strong>{formatPrice(topLoser?.scanPrice)}</strong></span>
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
        {!sessionToken && <p className="mt-2 text-amber-200">Connect an authenticated MStock Type B session to request provider losers and load market candles.</p>}
        {scan && !scan.rankingReady && scan.omitted.length > 0 && (
          <details className="mt-2 text-[11px] text-amber-200">
            <summary className="cursor-pointer">Ranking blockers ({scan.omittedCount} symbols)</summary>
            <ul className="mt-1 list-inside list-disc">{scan.omitted.slice(0, 12).map(item => <li key={item}>{item}</li>)}</ul>
          </details>
        )}
        {targetExitAt && <p className="mt-2 text-[11px] text-slate-500">Paper exit deadline: {new Date(targetExitAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })} IST, +{FNO_PE_PROFIT_TARGET_PCT}% target, or −{stopLossPct}% stop-loss.</p>}
      </div>

      {scan && comparedStocks.length > 0 ? (
        <div className="overflow-hidden rounded-xl border border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-950 px-3 py-2.5">
            <div>
              <h4 className="text-xs font-bold text-white">F&amp;O snapshot at {scan.scanStartTime} IST</h4>
              <p className="mt-0.5 text-[10px] text-slate-400">MStock’s returned NSE losers matched to active F&amp;O contracts; provider coverage may omit eligible stocks.</p>
            </div>
            <span className="text-[10px] text-slate-400">{comparedStocks.length} returned losers · {scan.omittedCount} blockers</span>
          </div>
          <div className="max-h-64 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-950 text-slate-400">
              <tr><th className="sticky top-0 p-2.5">Loser rank</th><th className="sticky top-0 p-2.5">F&amp;O stock</th><th className="sticky top-0 p-2.5 text-right">09:15 open</th><th className="sticky top-0 p-2.5 text-right">Provider LTP</th><th className="sticky top-0 p-2.5 text-right">Provider change</th><th className="sticky top-0 p-2.5">Result</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-800 bg-slate-900/50 font-mono">
              {comparedStocks.map(stock => (
                <tr key={stock.symbol} className={stock.loserRank === 1 ? 'bg-rose-500/10 text-white' : 'text-slate-300'}>
                  <td className="p-2.5">{stock.loserRank ? `#${stock.loserRank}` : '—'}</td><td className="p-2.5 font-sans font-semibold">{stock.symbol}</td>
                  <td className="p-2.5 text-right">{formatPrice(stock.open)}</td>
                  <td className="p-2.5 text-right">{formatPrice(stock.scanPrice)}</td>
                  <td className="p-2.5 text-right text-rose-300">{stock.changePct.toFixed(2)}%</td>
                  <td className="p-2.5">Returned loser #{stock.loserRank}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      ) : scan?.rankingReady ? (
        <p className="rounded-xl border border-slate-800 bg-slate-950 p-4 text-xs text-slate-400">MStock returned {scan.providerResultCount} NSE losers, but none matched a negative mover to active F&amp;O instruments.</p>
      ) : null}

      {(paperTrades.length > 0 || liveTrades.length > 0) && (
        <details open={unresolvedPaper || unresolvedLive} className="rounded-xl border border-slate-800 bg-slate-950/60 p-2">
          <summary className="cursor-pointer text-xs font-semibold text-slate-200">F&amp;O positions · {paperTrades.length} paper / {liveTrades.length} live</summary>
        <div className="mt-2 overflow-x-auto rounded-xl border border-slate-800">
          <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950 px-3 py-2">
            <h4 className="flex items-center gap-1.5 text-xs font-bold text-slate-200"><Shield className="h-3.5 w-3.5 text-cyan-300" />F&amp;O strategy trades</h4>
            <button type="button" onClick={clearFnoPaperTrades} className="text-[11px] text-slate-400 hover:text-white">Clear closed paper log</button>
          </div>
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-950/80 text-slate-500"><tr><th className="p-2.5">Mode / Date</th><th className="p-2.5">Stock / PE</th><th className="p-2.5 text-right">Entry</th><th className="p-2.5 text-right">Latest / Exit</th><th className="p-2.5">Status</th><th className="p-2.5 text-right">P&amp;L</th><th className="p-2.5">Action</th></tr></thead>
            <tbody className="divide-y divide-slate-800 bg-slate-900/40 font-mono">
              {paperTrades.map(trade => {
                const fresh = isFreshMStockCandle(trade.date, trade.priceAsOfMs, now);
                const exitPriceTime = formatIstTimeAt(trade.exitPriceAsOfMs);
                const afterCloseExit = trade.exitReason === 'TIME_LIMIT_LAST_MARKET_CANDLE';
                return (
                  <tr key={trade.id}>
                    <td className="p-2.5 text-slate-400">Paper · {trade.date}</td><td className="p-2.5 font-sans text-slate-200">{trade.symbol} · {trade.peSymbol}</td>
                    <td className="p-2.5 text-right">{trade.status === 'CLOSED_PAPER' ? <>{formatPrice(trade.exitPrice)}{afterCloseExit && <span className="block text-[9px] text-slate-500">PE candle {exitPriceTime || 'time unavailable'} IST</span>}</> : fresh ? formatPrice(trade.currentPrice) : 'Stale'}</td>
                    <td className="p-2.5">{trade.status === 'OPEN_PAPER' ? 'Open paper' : afterCloseExit ? `Paper end ${trade.exitAt} IST · last regular-session candle ${exitPriceTime || 'time unavailable'} IST` : `${trade.exitReason === 'TIME_LIMIT' ? 'Scan-end hard exit' : trade.exitReason === 'STOP_LOSS' ? `Stop-loss −${trade.stopLossPct ?? FNO_PE_DEFAULT_STOP_LOSS_PCT}%` : trade.exitReason === 'PROFIT_TARGET' ? `Target +${trade.targetProfitPct ?? FNO_PE_PROFIT_TARGET_PCT}%` : trade.exitReason || 'Closed'} · ${trade.exitAt || ''}`}</td>
                    <td className={`p-2.5 text-right ${trade.pnl >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{fresh || trade.status === 'CLOSED_PAPER' ? `₹${trade.pnl.toFixed(2)}` : '—'}</td>
                    <td className="p-2.5">{trade.status === 'OPEN_PAPER' ? <button type="button" disabled={!fresh} onClick={() => closeFnoPaperTrade(trade)} className="text-rose-300 disabled:opacity-40">Square off paper</button> : '—'}</td>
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

      <details className="rounded-xl border border-cyan-500/20 bg-slate-950/70 p-4">
        <summary className="cursor-pointer text-sm font-bold text-white">Historical stock-direction test</summary>
      <div className="mt-3 space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h4 className="text-sm font-bold text-white">Backtest settings and results</h4>
            <p className="mt-1 max-w-3xl text-[11px] text-slate-400">
              Replays the archived F&amp;O universe using stock candles only. It tests whether the top loser closes lower 15 minutes after the first completed close below the 09:15 open; it does not simulate PE premiums or P&amp;L.
            </p>
          </div>
          {backtestResult?.results.length ? (
            <button type="button" onClick={downloadFnoBacktestCsv} className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800">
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
            onClick={runFnoBacktest}
            disabled={!sessionToken || backtestLoading || !backtestStartDate || !backtestEndDate}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-cyan-600 px-4 py-2 text-xs font-bold text-white hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${backtestLoading ? 'animate-spin' : ''}`} />
            {backtestLoading ? 'Running replay…' : 'Run backtest'}
          </button>
        </div>
        <p className="text-[10px] text-slate-500">
          Uses the configured {scanStartTime}–{liveEntryEndTime} IST regular-session window. The 15-minute outcome may extend beyond it. Maximum range: 31 calendar days.
        </p>
        {backtestLoading && <p role="status" className="text-xs text-cyan-200">Reading archived F&amp;O snapshots, previous closes, and stock candles for each session. This can take a little while.</p>}
        {backtestError && <p role="alert" className="flex items-start gap-1.5 text-xs text-rose-300"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{backtestError}</p>}

        {backtestResult && (
          <div className="space-y-3 border-t border-slate-800 pt-3">
            <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-lg bg-slate-900 p-2"><div className="text-[10px] text-slate-500">Sessions</div><strong className="text-sm text-white">{backtestResult.summary.sessionsRequested}</strong></div>
              <div className="rounded-lg bg-slate-900 p-2"><div className="text-[10px] text-slate-500">Signals tested</div><strong className="text-sm text-white">{backtestResult.summary.signals}</strong></div>
              <div className="rounded-lg bg-slate-900 p-2"><div className="text-[10px] text-slate-500">Closed lower at +15m</div><strong className="text-sm text-white">{backtestResult.summary.followedThrough}</strong></div>
              <div className="rounded-lg bg-slate-900 p-2"><div className="text-[10px] text-slate-500">Did not close lower</div><strong className="text-sm text-white">{backtestResult.summary.didNotFollowThrough}</strong></div>
              <div className="rounded-lg bg-slate-900 p-2"><div className="text-[10px] text-slate-500">Downside follow-through</div><strong className="text-sm text-white">{backtestResult.summary.followThroughRatePct.toFixed(2)}%</strong></div>
              <div className="rounded-lg bg-slate-900 p-2"><div className="text-[10px] text-slate-500">Untestable sessions</div><strong className="text-sm text-amber-200">{backtestResult.summary.untestableSessions} / {backtestResult.summary.sessionsRequested}</strong></div>
            </div>

            <p className="text-[10px] text-slate-400">{backtestResult.dataNotice}</p>
            {backtestResult.results.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-slate-800">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-900 text-slate-500"><tr><th className="p-2">Date</th><th className="p-2">Top loser</th><th className="p-2">Scan change</th><th className="p-2">Below-open signal</th><th className="p-2">Close +15m</th><th className="p-2 text-right">Stock move</th><th className="p-2">Result</th></tr></thead>
                  <tbody className="divide-y divide-slate-800 font-mono">
                    {backtestResult.results.map(result => (
                      <tr key={`${result.date}-${result.symbol}`}>
                        <td className="p-2 text-slate-400">{result.date}</td>
                        <td className="p-2 font-sans text-slate-200">#{result.rank} {result.symbol}</td>
                        <td className="p-2">{result.changePct.toFixed(2)}%</td>
                        <td className="p-2">{result.signalTime} · {formatPrice(result.signalClose)}</td>
                        <td className="p-2">{result.outcomeTime} · {formatPrice(result.outcomeClose)}</td>
                        <td className={`p-2 text-right ${result.followThroughPct < 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{result.followThroughPct.toFixed(2)}%</td>
                        <td className="p-2">{result.followThroughPct < 0 ? 'Lower' : 'Not lower'}</td>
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
                    <strong className={day.status === 'UNTESTABLE' ? 'text-amber-200' : day.status === 'FOLLOW_THROUGH' ? 'text-emerald-300' : 'text-slate-200'}>{day.date} · {day.status}</strong>
                    <span className="ml-2 text-slate-400">{day.reason}</span>
                    {day.omittedSymbols?.length ? <div className="mt-1 text-slate-500">{day.omittedSymbols.slice(0, 8).join(' · ')}{day.omittedSymbols.length > 8 ? ` · +${day.omittedSymbols.length - 8} more` : ''}</div> : null}
                  </div>
                ))}
              </div>
            </details>
          </div>
        )}
      </div>
      </details>

      <p className="text-[10px] text-slate-500">
        Exit rule: PE premium +{FNO_PE_PROFIT_TARGET_PCT}% target, −{stopLossPct}% stop-loss, or {scanEndTime} IST scan-end hard exit. Scan end also blocks new entries. Live orders are off by default and require explicit arming plus the existing server-side validation gates.
      </p>
    </section>
  );
}