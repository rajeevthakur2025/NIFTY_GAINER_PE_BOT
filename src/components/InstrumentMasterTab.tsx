import { useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { apiJson } from '../utils/apiClient';

type InstrumentExchange = 'NSE' | 'NFO';

interface MasterInstrument {
  token: string;
  symbol: string;
  name: string;
  expiry: string;
  strike: number;
  lotSize: number;
  instrumentType: string;
  exchange: string;
}

interface InstrumentMasterResponse {
  ok: boolean;
  error?: string;
  instrumentMasterDate?: string | null;
  instrumentMasterFetchedAt?: string | null;
  totalResults?: number;
  page?: number;
  pageSize?: number;
  totalPages?: number;
  instruments?: MasterInstrument[];
  dataNotice?: string;
}

interface InstrumentMasterTabProps {
  sessionToken: string | null;
}

function formatMasterTime(value: string | null | undefined): string {
  if (!value) return 'Not reported';
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return value;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(timestamp);
}

export default function InstrumentMasterTab({ sessionToken }: InstrumentMasterTabProps) {
  const [exchange, setExchange] = useState<InstrumentExchange>('NFO');
  const [query, setQuery] = useState('');
  const [response, setResponse] = useState<InstrumentMasterResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = async (refreshMaster = false, requestedPage = 1) => {
    if (!sessionToken) {
      setError('Connect an authenticated MStock Type B session to search the current instrument master.');
      return;
    }
    if (query.trim().length < 2) {
      setError('Enter at least two characters or search terms.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ exchange, query: query.trim(), page: String(requestedPage) });
      if (refreshMaster) params.set('refresh', 'true');
      const { response: apiResponse, data } = await apiJson<InstrumentMasterResponse>(
        `/api/mstock/instrument-master/search?${params.toString()}`,
        'MStock Instrument Master search',
        { headers: { Authorization: `Bearer ${sessionToken}` } }
      );
      if (!apiResponse.ok || !data?.ok) {
        throw new Error(data?.error || `Could not search the instrument master (HTTP ${apiResponse.status}).`);
      }
      setResponse(data);
    } catch (requestError: any) {
      setResponse(null);
      setError(requestError?.message || 'MStock Instrument Master search failed.');
    } finally {
      setLoading(false);
    }
  };

  const instruments = response?.instruments || [];
  const totalPages = response?.totalPages || 1;

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <header className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-xl font-bold text-white">Instrument Master</h2>
          <p className="mt-1 text-xs text-slate-400">Search current MStock NSE and NFO instruments without the downloader’s expiry or spot-range filters.</p>
        </div>
        <span className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${sessionToken ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300' : 'border-amber-500/25 bg-amber-500/10 text-amber-300'}`}>
          <span className={`h-2 w-2 rounded-full ${sessionToken ? 'bg-emerald-400' : 'bg-amber-400'}`} />
          {sessionToken ? 'MStock connected' : 'Connect MStock to search'}
        </span>
      </header>

      <section className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 md:p-5">
        <form
          className="grid gap-3 md:grid-cols-[150px_minmax(0,1fr)_auto_auto] md:items-end"
          onSubmit={event => { event.preventDefault(); void search(false, 1); }}
        >
          <label className="grid gap-1.5 text-xs font-medium text-slate-300">
            Exchange
            <select
              value={exchange}
              onChange={event => { setExchange(event.target.value as InstrumentExchange); setResponse(null); }}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white"
            >
              <option value="NFO">NFO derivatives</option>
              <option value="NSE">NSE equities</option>
            </select>
          </label>
          <label className="grid gap-1.5 text-xs font-medium text-slate-300">
            Symbol, name, or contract terms
            <input
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="e.g. APOLLO 9200 or APOLLO*JAN*9200"
              maxLength={60}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white placeholder:text-slate-600"
            />
          </label>
          <button
            type="submit"
            disabled={loading || !sessionToken}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-cyan-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Search className="h-4 w-4" /> {loading ? 'Searching…' : 'Search master'}
          </button>
          <button
            type="button"
            onClick={() => void search(true, 1)}
            disabled={loading || !sessionToken}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-700 px-4 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh master
          </button>
        </form>
        <p className="mt-3 text-[11px] text-slate-500">Terms are matched across the symbol, name, expiry, strike, token, and instrument type. Separate terms may be entered with spaces or `*`; all terms must match.</p>
        {error && <p role="alert" className="mt-3 rounded-lg border border-rose-500/25 bg-rose-500/10 p-3 text-xs text-rose-200">{error}</p>}
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/80">
        <div className="flex flex-col gap-2 border-b border-slate-800 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-semibold text-white">Search results</h3>
            {response && <p className="mt-1 text-[11px] text-slate-400">{response.totalResults || 0} matches · master date {response.instrumentMasterDate || 'not reported'} · fetched {formatMasterTime(response.instrumentMasterFetchedAt)}</p>}
          </div>
          {response && <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-[10px] text-slate-400">Current MStock Type B master</span>}
        </div>

        {!response && !loading && !error && (
          <div className="px-4 py-10 text-center">
            <p className="text-sm font-medium text-slate-300">Search the current instrument master</p>
            <p className="mt-1 text-xs text-slate-500">For example, enter `APOLLO 9200` to find all current matching option expiries and strikes.</p>
          </div>
        )}
        {loading && <div role="status" className="px-4 py-10 text-center text-sm text-cyan-300">Loading and searching the current MStock instrument master…</div>}
        {response && instruments.length === 0 && (
          <div className="px-4 py-10 text-center">
            <p className="text-sm font-medium text-slate-300">No matching current-master instruments</p>
            <p className="mt-1 text-xs text-slate-500">Try the underlying symbol alone, or refresh the master. Expired contracts available only in an archived snapshot are not included here.</p>
          </div>
        )}
        {instruments.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead className="bg-slate-950/80 text-[10px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Symbol</th>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Exchange</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Expiry</th>
                  <th className="px-4 py-3 text-right">Strike (master)</th>
                  <th className="px-4 py-3 text-right">Lot size</th>
                  <th className="px-4 py-3">Token</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {instruments.map((instrument, index) => (
                  <tr key={`${instrument.exchange}-${instrument.token}-${index}`} className="hover:bg-slate-800/30">
                    <td className="px-4 py-3 font-mono font-semibold text-cyan-200">{instrument.symbol}</td>
                    <td className="px-4 py-3 text-slate-300">{instrument.name || '—'}</td>
                    <td className="px-4 py-3 text-slate-400">{instrument.exchange}</td>
                    <td className="px-4 py-3 text-slate-400">{instrument.instrumentType || '—'}</td>
                    <td className="px-4 py-3 font-mono text-slate-300">{instrument.expiry || '—'}</td>
                    <td className="px-4 py-3 text-right font-mono text-slate-300">{instrument.strike > 0 ? String(instrument.strike) : '—'}</td>
                    <td className="px-4 py-3 text-right font-mono text-slate-300">{instrument.lotSize > 0 ? instrument.lotSize.toLocaleString('en-IN') : '—'}</td>
                    <td className="px-4 py-3 font-mono text-slate-400">{instrument.token}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {response && totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-slate-800 px-4 py-3">
            <span className="text-xs text-slate-500">Page {response.page || 1} of {totalPages}</span>
            <div className="flex gap-2">
              <button type="button" disabled={loading || (response.page || 1) <= 1} onClick={() => void search(false, (response.page || 1) - 1)} className="rounded-md border border-slate-700 px-3 py-1.5 text-xs text-slate-300 disabled:opacity-40">Previous</button>
              <button type="button" disabled={loading || (response.page || 1) >= totalPages} onClick={() => void search(false, (response.page || 1) + 1)} className="rounded-md border border-slate-700 px-3 py-1.5 text-xs text-slate-300 disabled:opacity-40">Next</button>
            </div>
          </div>
        )}
      </section>

      <p className="rounded-xl border border-amber-500/20 bg-amber-500/5 px-4 py-3 text-[11px] text-amber-200/80">
        This page searches the current provider master, not the archived `RAW_MSTOCK_SCRIP_MASTER` snapshots. Finding an instrument here does not guarantee historical candle availability; the downloader validates selected contracts again before requesting data.
      </p>
    </div>
  );
}