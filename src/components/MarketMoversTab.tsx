import { useMemo, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';
import { apiFetch as fetch } from '../utils/apiClient';
import {
  getMStockMarketMoverIndices,
  type MStockMarketMover,
  type MStockMarketMoversDirection,
  type MStockMarketMoversExchange
} from '../utils/mstockMarketMovers';

interface MarketMoversResponse {
  exchange: MStockMarketMoversExchange;
  securityIdCode: number;
  direction: MStockMarketMoversDirection;
  receivedAt: string;
  results: MStockMarketMover[];
  dataNotice: string;
}

interface MarketMoversTabProps {
  sessionToken: string | null;
  onOpenFnoScanner: () => void;
}

function formatPrice(value: number | null): string {
  return value === null ? '—' : `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatChange(value: number | null): string {
  if (value === null) return '—';
  const formatted = Math.abs(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${value >= 0 ? '+' : '-'}₹${formatted}`;
}

function formatNumber(value: number | null): string {
  return value === null ? '—' : value.toLocaleString('en-IN');
}

function formatTime(value: string): string {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp)
    ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(timestamp)
    : '—';
}

export default function MarketMoversTab({ sessionToken, onOpenFnoScanner }: MarketMoversTabProps) {
  const [exchange, setExchange] = useState<MStockMarketMoversExchange>('NSE');
  const [indexCode, setIndexCode] = useState('8');
  const [direction, setDirection] = useState<MStockMarketMoversDirection>('G');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [response, setResponse] = useState<MarketMoversResponse | null>(null);
  const indices = useMemo(() => getMStockMarketMoverIndices(exchange), [exchange]);
  const selectedIndex = indices.find(index => String(index.code) === indexCode) || indices[0];

  const clearResult = () => {
    setResponse(null);
    setError(null);
  };

  const handleExchangeChange = (nextExchange: MStockMarketMoversExchange) => {
    setExchange(nextExchange);
    setIndexCode(nextExchange === 'NSE' ? '8' : '5');
    clearResult();
  };

  const loadMovers = async () => {
    if (!sessionToken || !selectedIndex) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        exchange,
        securityIdCode: String(selectedIndex.code),
        direction
      });
      const result = await fetch(`/api/mstock/market-movers?${params.toString()}`, {
        headers: { Authorization: `Bearer ${sessionToken}` }
      });
      const data = await result.json();
      if (!result.ok || !data?.ok) throw new Error(data?.error || `Could not load market movers (HTTP ${result.status}).`);
      setResponse({
        exchange: data.exchange,
        securityIdCode: data.securityIdCode,
        direction: data.direction,
        receivedAt: data.receivedAt,
        results: Array.isArray(data.results) ? data.results : [],
        dataNotice: String(data.dataNotice || '')
      });
    } catch (requestError: any) {
      setResponse(null);
      setError(requestError?.message || 'MStock market movers could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  const shownIndex = response
    ? getMStockMarketMoverIndices(response.exchange).find(index => index.code === response.securityIdCode)?.name || 'Selected index'
    : selectedIndex?.name || 'Selected index';
  const shownDirection = response?.direction || direction;

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <header className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-xl font-bold text-white">Top Gainers / Losers</h2>
          <p className="mt-1 text-xs text-slate-400">Provider-ranked movers across the documented NSE and BSE indices.</p>
        </div>
        <div className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${sessionToken ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300' : 'border-amber-500/25 bg-amber-500/10 text-amber-300'}`}>
          <span className={`h-2 w-2 rounded-full ${sessionToken ? 'bg-emerald-400' : 'bg-amber-400'}`} />
          {sessionToken ? 'MStock connected' : 'Connect MStock to load movers'}
        </div>
      </header>

      <section className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 md:p-5 space-y-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(120px,0.7fr)_minmax(220px,1.8fr)_auto_auto] md:items-end">
          <label className="space-y-1.5 text-xs text-slate-400">
            <span className="block font-semibold">Exchange</span>
            <select
              aria-label="Market movers exchange"
              value={exchange}
              onChange={event => handleExchangeChange(event.target.value as MStockMarketMoversExchange)}
              disabled={loading}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-100"
            >
              <option value="NSE">NSE</option>
              <option value="BSE">BSE</option>
            </select>
          </label>

          <label className="space-y-1.5 text-xs text-slate-400">
            <span className="block font-semibold">Index</span>
            <select
              aria-label="Market movers index"
              value={selectedIndex?.code ?? ''}
              onChange={event => {
                setIndexCode(event.target.value);
                clearResult();
              }}
              disabled={loading}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-100"
            >
              {indices.map(index => <option key={index.code} value={index.code}>{index.name}</option>)}
            </select>
          </label>

          <div className="flex rounded-lg border border-slate-700 bg-slate-950 p-1" role="group" aria-label="Movers direction">
            <button
              type="button"
              aria-pressed={direction === 'G'}
              onClick={() => { setDirection('G'); clearResult(); }}
              disabled={loading}
              className={`flex items-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold ${direction === 'G' ? 'bg-emerald-500/15 text-emerald-300' : 'text-slate-400 hover:text-white'}`}
            >
              <TrendingUp className="h-3.5 w-3.5" /> Gainers
            </button>
            <button
              type="button"
              aria-pressed={direction === 'L'}
              onClick={() => { setDirection('L'); clearResult(); }}
              disabled={loading}
              className={`flex items-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold ${direction === 'L' ? 'bg-rose-500/15 text-rose-300' : 'text-slate-400 hover:text-white'}`}
            >
              <TrendingDown className="h-3.5 w-3.5" /> Losers
            </button>
          </div>

          <button
            type="button"
            onClick={loadMovers}
            disabled={!sessionToken || loading || !selectedIndex}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-cyan-500 px-4 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Loading…' : response ? 'Refresh' : 'Load movers'}
          </button>
        </div>

        {error && <p role="alert" className="rounded-lg border border-rose-500/25 bg-rose-500/10 p-3 text-sm text-rose-200">{error}</p>}
        {!response && !error && !sessionToken && <p className="text-xs text-amber-300">Connect an authenticated MStock Type B session from the app header to request provider data.</p>}

        {response && (
          <div className="space-y-3">
            <div className="flex flex-col gap-1 border-t border-slate-800 pt-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                {shownDirection === 'G' ? <ArrowUpRight className="h-4 w-4 text-emerald-400" /> : <ArrowDownRight className="h-4 w-4 text-rose-400" />}
                {response.exchange} · {shownIndex} · {shownDirection === 'G' ? 'Top gainers' : 'Top losers'}
              </div>
              <span className="text-xs text-slate-500">Received {formatTime(response.receivedAt)} IST · {response.results.length} rows</span>
            </div>

            {response.results.length === 0 ? (
              <p className="rounded-lg border border-slate-800 bg-slate-950/60 p-4 text-sm text-slate-400">The provider returned no movers for this selection.</p>
            ) : (
              <div className="max-h-[65vh] overflow-auto rounded-xl border border-slate-800">
                <table className="w-full min-w-[720px] text-left text-xs">
                  <thead className="sticky top-0 bg-slate-950 text-[10px] uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-3 py-3">#</th>
                      <th className="px-3 py-3">Symbol</th>
                      <th className="px-3 py-3">Company</th>
                      <th className="px-3 py-3 text-right">LTP</th>
                      <th className="px-3 py-3 text-right">Change</th>
                      <th className="px-3 py-3 text-right">Change %</th>
                      <th className="px-3 py-3 text-right">Volume</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80 bg-slate-900/60">
                    {response.results.map((mover, index) => {
                      const changeTone = mover.changePct === null ? 'text-slate-400' : mover.changePct >= 0 ? 'text-emerald-300' : 'text-rose-300';
                      return (
                        <tr key={`${mover.exchange}-${mover.securityId}-${mover.symbol}`} className="hover:bg-slate-800/50">
                          <td className="px-3 py-3 font-mono text-slate-500">{index + 1}</td>
                          <td className="px-3 py-3 font-semibold text-white">{mover.symbol}</td>
                          <td className="px-3 py-3 text-slate-400">{mover.companyName || '—'}</td>
                          <td className="px-3 py-3 text-right font-mono text-slate-200">{formatPrice(mover.ltp)}</td>
                          <td className={`px-3 py-3 text-right font-mono ${changeTone}`}>{formatChange(mover.change)}</td>
                          <td className={`px-3 py-3 text-right font-mono font-semibold ${changeTone}`}>{mover.changePct === null ? '—' : `${mover.changePct >= 0 ? '+' : ''}${mover.changePct.toFixed(2)}%`}</td>
                          <td className="px-3 py-3 text-right font-mono text-slate-400">{formatNumber(mover.volume)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <p className="text-[11px] leading-relaxed text-slate-500">{response.dataNotice} Provider-supplied values are informational and are not independently exchange-certified.</p>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3 rounded-2xl border border-amber-500/20 bg-amber-500/5 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-sm font-semibold text-amber-100">F&amp;O stock scan is separate</h3>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-400">
            Use F&amp;O Scanner for the complete eligible F&amp;O-universe comparison. This provider index list does not replace that scan or change automated entry selection.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenFnoScanner}
          className="shrink-0 rounded-lg border border-amber-500/30 px-3 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/10"
        >
          Open F&amp;O Scanner
        </button>
      </section>
    </div>
  );
}