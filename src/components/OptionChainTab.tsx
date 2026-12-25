import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, LoaderCircle, RefreshCw, Search, TrendingUp } from 'lucide-react';
import { readJsonApiResponse } from '../utils/apiResponse';
import { apiFetch as fetch } from '../utils/apiClient';

interface OptionChainInstrument {
  token: string;
  symbol: string;
  name: string;
  expiry: string;
  strike: number;
  lotSize: number;
  instrumentType: string;
  exchange: string;
}

interface OptionChainExpiry {
  epoch: number;
  date: string;
}

interface OptionChainLeg {
  token: string;
  symbol: string;
  lotSize: number;
  ltp: number | null;
  openInterest: number | null;
  volume: number | null;
}

interface OptionChainRow {
  strike: number;
  call: OptionChainLeg | null;
  put: OptionChainLeg | null;
}

interface OptionChainResult {
  ok: boolean;
  requestedAt?: string;
  underlying?: OptionChainInstrument;
  expiry?: OptionChainExpiry;
  spotPrice?: number;
  strikeWindow?: number;
  providerHttpStatus?: number;
  quoteHttpStatus?: number | null;
  quoteError?: string | null;
  request?: { method: string; path: string };
  rows?: OptionChainRow[];
  error?: string;
}

interface OptionChainTabProps {
  sessionToken: string | null;
}

const panelClass = 'rounded-2xl border border-slate-800 bg-slate-900/80';
const inputClass = 'w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-200 outline-none transition focus:border-cyan-500/60';

function displayNumber(value: number | null | undefined, digits = 2): string {
  return value === null || value === undefined || !Number.isFinite(value)
    ? '—'
    : value.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function displayInteger(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(value)
    ? '—'
    : value.toLocaleString('en-IN', { maximumFractionDigits: 0 });
}

export default function OptionChainTab({ sessionToken }: OptionChainTabProps) {
  const [query, setQuery] = useState('NIFTY');
  const [searchResults, setSearchResults] = useState<OptionChainInstrument[]>([]);
  const [selectedUnderlying, setSelectedUnderlying] = useState<OptionChainInstrument | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [expiryLoading, setExpiryLoading] = useState(false);
  const [chainLoading, setChainLoading] = useState(false);
  const [expiries, setExpiries] = useState<OptionChainExpiry[]>([]);
  const [expiryEpoch, setExpiryEpoch] = useState('');
  const [result, setResult] = useState<OptionChainResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedUnderlying || !sessionToken) {
      setExpiries([]);
      setExpiryEpoch('');
      setExpiryLoading(false);
      return;
    }
    const controller = new AbortController();
    const loadExpiries = async () => {
      setExpiryLoading(true);
      setError(null);
      setExpiries([]);
      setExpiryEpoch('');
      const params = new URLSearchParams({
        token: selectedUnderlying.token,
        symbol: selectedUnderlying.symbol,
        name: selectedUnderlying.name
      });
      try {
        const response = await fetch(`/api/mstock/option-chain/expiries?${params}`, {
          headers: { Authorization: `Bearer ${sessionToken}` },
          signal: controller.signal,
          cache: 'no-store'
        });
        const data = await readJsonApiResponse<{ ok?: boolean; expiries?: OptionChainExpiry[]; error?: string }>(response, 'Option expiry lookup');
        if (!response.ok || !data?.ok) throw new Error(data?.error || `Expiry lookup failed (HTTP ${response.status}).`);
        const available = Array.isArray(data.expiries) ? data.expiries : [];
        setExpiries(available);
        setExpiryEpoch(available[0] ? String(available[0].epoch) : '');
        if (available.length === 0) setError('MStock has no upcoming option expiry for this underlying.');
      } catch (requestError) {
        if (!controller.signal.aborted) {
          setError(requestError instanceof Error ? requestError.message : 'Could not load option expiries.');
        }
      } finally {
        if (!controller.signal.aborted) setExpiryLoading(false);
      }
    };
    void loadExpiries();
    return () => controller.abort();
  }, [selectedUnderlying, sessionToken]);

  const searchInstruments = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setResult(null);
    setSelectedUnderlying(null);
    setSearchResults([]);
    if (!sessionToken) {
      setError('Connect an authenticated MStock Type B session before searching.');
      return;
    }
    const trimmedQuery = query.trim();
    if (trimmedQuery.length < 2) {
      setError('Enter at least two characters to search the NSE instrument master.');
      return;
    }
    setSearchLoading(true);
    try {
      const params = new URLSearchParams({ exchange: 'NSE', query: trimmedQuery });
      const response = await fetch(`/api/mstock/data-downloader/instruments?${params}`, {
        headers: { Authorization: `Bearer ${sessionToken}` },
        cache: 'no-store'
      });
      const data = await readJsonApiResponse<{ ok?: boolean; instruments?: OptionChainInstrument[]; error?: string }>(response, 'NSE instrument search');
      if (!response.ok || !data?.ok) throw new Error(data?.error || `Instrument search failed (HTTP ${response.status}).`);
      setSearchResults(Array.isArray(data.instruments) ? data.instruments : []);
      if (!data.instruments?.length) setError('No matching NSE stocks or indices were found.');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not search the NSE instrument master.');
    } finally {
      setSearchLoading(false);
    }
  };

  const fetchChain = async () => {
    if (!sessionToken || !selectedUnderlying || !expiryEpoch) return;
    setError(null);
    setResult(null);
    setChainLoading(true);
    try {
      const response = await fetch('/api/mstock/option-chain', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'Content-Type': 'application/json'
        },
        cache: 'no-store',
        body: JSON.stringify({ underlying: selectedUnderlying, expiryEpoch: Number(expiryEpoch) })
      });
      const data = await readJsonApiResponse<OptionChainResult>(response, 'MStock option chain');
      if (!response.ok || !data?.ok) throw new Error(data?.error || `Option chain failed (HTTP ${response.status}).`);
      setResult(data);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not fetch the option chain.');
    } finally {
      setChainLoading(false);
    }
  };

  const atmStrike = result?.rows?.reduce<number | null>((nearest, row) => {
    if (nearest === null) return row.strike;
    return Math.abs(row.strike - (result.spotPrice || 0)) < Math.abs(nearest - (result.spotPrice || 0))
      ? row.strike
      : nearest;
  }, null);

  return (
    <div className="space-y-6">
      <div className={`${panelClass} flex flex-col gap-3 p-6 md:flex-row md:items-center md:justify-between`}>
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-white">
            <TrendingUp className="h-5 w-5 text-cyan-400" />
            MStock Option Chain
          </h2>
          <p className="mt-1 text-xs text-slate-400">View live call and put contracts for an NSE stock or index.</p>
        </div>
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          Live snapshot only · no orders or OCI writes
        </div>
      </div>

      <section className={`${panelClass} space-y-4 p-5`}>
        <form onSubmit={searchInstruments} className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto]">
          <label className="space-y-1.5 text-xs text-slate-400">
            <span>Search NSE stock or index</span>
            <input
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="e.g. RELIANCE, NIFTY, BANKNIFTY"
              className={inputClass}
              maxLength={40}
            />
          </label>
          <button
            type="submit"
            disabled={searchLoading || chainLoading || !sessionToken}
            className="mt-auto inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {searchLoading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            Search NSE instruments
          </button>
        </form>

        {!sessionToken && <p role="status" className="text-xs text-amber-300">Connect an authenticated MStock Type B session from the app header to use this page.</p>}

        {searchResults.length > 0 && (
          <div className="max-h-64 space-y-2 overflow-auto rounded-xl border border-slate-800 bg-slate-950/60 p-2">
            {searchResults.map(instrument => (
              <button
                key={`${instrument.exchange}:${instrument.token}`}
                type="button"
                disabled={chainLoading}
                onClick={() => {
                  setSelectedUnderlying(instrument);
                  setResult(null);
                  setError(null);
                }}
                aria-pressed={selectedUnderlying?.token === instrument.token}
                className={`flex w-full flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition ${selectedUnderlying?.token === instrument.token ? 'bg-cyan-500/15 text-cyan-100 ring-1 ring-cyan-500/30' : 'text-slate-300 hover:bg-slate-800'}`}
              >
                <span>
                  <span className="font-semibold">{instrument.symbol}</span>
                  <span className="ml-2 text-xs text-slate-400">{instrument.name}</span>
                </span>
                <span className="text-[10px] uppercase tracking-wide text-slate-500">NSE · {instrument.instrumentType}</span>
              </button>
            ))}
          </div>
        )}

        <div className="grid gap-3 border-t border-slate-800 pt-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
          <label className="space-y-1.5 text-xs text-slate-400">
            <span>Underlying and expiry</span>
            <select
              value={expiryEpoch}
              onChange={event => {
                setExpiryEpoch(event.target.value);
                setResult(null);
              }}
              disabled={!selectedUnderlying || expiryLoading || expiries.length === 0}
              className={inputClass}
            >
              {expiryLoading && <option value="">Loading MStock expiries…</option>}
              {!expiryLoading && expiries.length === 0 && <option value="">Select an instrument first</option>}
              {expiries.map(expiry => <option key={expiry.epoch} value={expiry.epoch}>{expiry.date}</option>)}
            </select>
            {selectedUnderlying && <span className="block text-[11px] text-slate-500">Selected: {selectedUnderlying.symbol} · token {selectedUnderlying.token}</span>}
          </label>
          <button
            type="button"
            onClick={() => void fetchChain()}
            disabled={!sessionToken || !selectedUnderlying || !expiryEpoch || expiryLoading || chainLoading}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {chainLoading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            {chainLoading ? 'Fetching chain…' : 'Fetch option chain'}
          </button>
        </div>
      </section>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <section className={`${panelClass} space-y-4 p-5`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold text-white">{result.underlying?.symbol} option chain · {result.expiry?.date}</h3>
              <p className="mt-1 text-xs text-slate-400">
                Spot LTP ₹{displayNumber(result.spotPrice)} · showing {result.strikeWindow || 0} strikes nearest spot
                {result.requestedAt ? ` · fetched ${new Date(result.requestedAt).toLocaleTimeString()}` : ''}
              </p>
            </div>
            {result.request && <span className="rounded-lg bg-slate-950 px-2.5 py-1.5 font-mono text-[10px] text-slate-500">MStock {result.request.method} {result.request.path}</span>}
          </div>

          {result.quoteError && <p role="status" className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">Option prices/open interest could not be loaded: {result.quoteError}</p>}

          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full min-w-[820px] border-collapse text-right text-xs">
              <thead>
                <tr className="bg-slate-950 text-[10px] uppercase tracking-wide text-slate-500">
                  <th colSpan={3} className="border-b border-slate-800 px-3 py-2 text-center text-emerald-300">Calls</th>
                  <th rowSpan={2} className="border-x border-b border-slate-800 px-3 py-2 text-center text-slate-200">Strike</th>
                  <th colSpan={3} className="border-b border-slate-800 px-3 py-2 text-center text-rose-300">Puts</th>
                </tr>
                <tr className="bg-slate-950 text-[10px] uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-2">LTP</th>
                  <th className="px-3 py-2">OI</th>
                  <th className="px-3 py-2">Volume</th>
                  <th className="px-3 py-2">LTP</th>
                  <th className="px-3 py-2">OI</th>
                  <th className="px-3 py-2">Volume</th>
                </tr>
              </thead>
              <tbody>
                {(result.rows || []).map(row => (
                  <tr key={row.strike} className={row.strike === atmStrike ? 'bg-cyan-500/10 text-cyan-100' : 'border-t border-slate-800/70 text-slate-300'}>
                    <td className="px-3 py-2">{displayNumber(row.call?.ltp)}</td>
                    <td className="px-3 py-2">{displayInteger(row.call?.openInterest)}</td>
                    <td className="px-3 py-2">{displayInteger(row.call?.volume)}</td>
                    <td className={`border-x border-slate-800 px-3 py-2 text-center font-bold ${row.strike === atmStrike ? 'text-cyan-300' : 'text-white'}`}>{displayNumber(row.strike, 2)}</td>
                    <td className="px-3 py-2">{displayNumber(row.put?.ltp)}</td>
                    <td className="px-3 py-2">{displayInteger(row.put?.openInterest)}</td>
                    <td className="px-3 py-2">{displayInteger(row.put?.volume)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="text-[11px] leading-relaxed text-slate-500">
            Data is a current MStock snapshot, not historical option-chain data. Only the 21 available strikes nearest the underlying LTP are shown; blank values mean MStock did not return that quote field. Values are for inspection only and are not an order or trading recommendation.
          </p>
        </section>
      )}
    </div>
  );
}