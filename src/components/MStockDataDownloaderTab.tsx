import { useState } from 'react';
import { AlertCircle, CheckCircle2, Database, Download, Layers, Search, Send, Shield, Table } from 'lucide-react';
import { getIstDateString, getMStockCandleIstDate } from '../breakout/liveQuote';
import {
  MSTOCK_DOWNLOADER_INTERVALS,
  MSTOCK_INDEX_BASKETS
} from '../utils/mstockDataDownloader';
import { readJsonApiResponse } from '../utils/apiResponse';
import type {
  MStockDataDownloadExchange,
  MStockDataDownloadOperation,
  MStockDataDownloadQuoteMode,
  MStockIndexBasketKey
} from '../utils/mstockDataDownloader';

interface MStockInstrument {
  token: string;
  symbol: string;
  name: string;
  expiry: string;
  strike: number;
  lotSize: number;
  instrumentType: string;
  exchange: MStockDataDownloadExchange;
}

interface MStockDownloadResult {
  ok: boolean;
  operation?: MStockDataDownloadOperation;
  source?: string;
  requestedAt?: string;
  instrument?: MStockInstrument;
  request?: { method: string; path: string; parameters: Record<string, unknown> };
  previousCloseLookup?: {
    source: string;
    requestedAt?: string;
    request?: { method: string; path: string; parameters: Record<string, unknown> };
    providerHttpStatus?: number | null;
    error?: string | null;
    byCandleDate?: Record<string, { date: string; close: number } | null>;
  };
  providerHttpStatus?: number;
  response?: any;
  providerResponse?: any;
  error?: string;
}

interface MStockDataDownloaderTabProps {
  sessionToken: string | null;
  onGoToConfig: () => void;
}

interface BulkStockCandleResult {
  symbol: string;
  scripSymbol: string | null;
  name: string | null;
  token: string | null;
  exchange: 'NSE';
  status: 'ok' | 'missing_token' | 'no_candles' | 'error';
  error: string | null;
  candleCount: number;
  firstTimestamp: string | null;
  lastTimestamp: string | null;
  candles: unknown[];
}

interface MStockBulkIndexResult {
  ok: boolean;
  indexKey?: MStockIndexBasketKey;
  indexLabel?: string;
  operation?: 'intraday' | 'historical';
  interval?: 'ONE_MINUTE';
  fromDate?: string;
  toDate?: string;
  source?: string;
  requestedAt?: string;
  instrumentMasterDate?: string | null;
  symbolsRequested?: number;
  symbolsSucceeded?: number;
  symbolsFailed?: number;
  totalCandles?: number;
  stocks?: BulkStockCandleResult[];
  error?: string;
}

function getProviderRows(result: MStockDownloadResult | null): { kind: 'candles' | 'quotes' | null; rows: any[] } {
  const data = result?.response?.data;
  if (Array.isArray(data?.candles)) return { kind: 'candles', rows: data.candles };
  if (Array.isArray(data) && data.every(Array.isArray)) return { kind: 'candles', rows: data };
  if (Array.isArray(data?.fetched)) return { kind: 'quotes', rows: data.fetched };
  return { kind: null, rows: [] };
}

function csvCell(value: unknown): string {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

function getPreviousClose(result: MStockDownloadResult, candleRow: unknown): { date: string; close: number } | null {
  const timestamp = Array.isArray(candleRow) ? candleRow[0] : null;
  const candleDate = getMStockCandleIstDate(timestamp);
  return candleDate ? result.previousCloseLookup?.byCandleDate?.[candleDate] || null : null;
}

function downloadText(filename: string, content: string, mimeType: string): void {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export default function MStockDataDownloaderTab({ sessionToken, onGoToConfig }: MStockDataDownloaderTabProps) {
  const today = getIstDateString();
  const [downloadMode, setDownloadMode] = useState<'single' | 'bulk'>('single');
  const [operation, setOperation] = useState<MStockDataDownloadOperation>('intraday');
  const [exchange, setExchange] = useState<MStockDataDownloadExchange>('NSE');
  const [instrumentQuery, setInstrumentQuery] = useState('');
  const [instruments, setInstruments] = useState<MStockInstrument[]>([]);
  const [selectedInstrument, setSelectedInstrument] = useState<MStockInstrument | null>(null);
  const [instrumentMasterDate, setInstrumentMasterDate] = useState<string | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [interval, setInterval] = useState('ONE_MINUTE');
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);
  const [quoteMode, setQuoteMode] = useState<MStockDataDownloadQuoteMode>('OHLC');
  const [requestLoading, setRequestLoading] = useState(false);
  const [result, setResult] = useState<MStockDownloadResult | null>(null);

  const [bulkIndexKey, setBulkIndexKey] = useState<MStockIndexBasketKey>('NIFTY50');
  const [bulkOperation, setBulkOperation] = useState<'intraday' | 'historical'>('intraday');
  const [bulkFromDate, setBulkFromDate] = useState(today);
  const [bulkToDate, setBulkToDate] = useState(today);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkResult, setBulkResult] = useState<MStockBulkIndexResult | null>(null);
  const [inspectedBulkSymbol, setInspectedBulkSymbol] = useState<string | null>(null);
  const [persistLoading, setPersistLoading] = useState(false);
  const [persistResult, setPersistResult] = useState<{
    ok: boolean;
    targetTable?: string;
    symbolsStored?: number;
    candlesWritten?: number;
    rowsWritten?: number;
    batchId?: string;
    error?: string;
  } | null>(null);
  const [autoPersistOci, setAutoPersistOci] = useState(false);

  const persistBulkToOci = async (targetBulk: MStockBulkIndexResult | null = bulkResult) => {
    if (!sessionToken || !targetBulk?.stocks) return;
    setPersistLoading(true);
    setPersistResult(null);
    try {
      const resp = await fetch('/api/mstock/data-downloader/persist', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`
        },
        body: JSON.stringify({
          indexKey: targetBulk.indexKey || bulkIndexKey,
          operation: targetBulk.operation || bulkOperation,
          stocks: targetBulk.stocks,
          source: targetBulk.source || 'MSTOCK_BULK_DOWNLOADER'
        })
      });
      const data = await readJsonApiResponse<any>(resp, 'OCI Raw Tables Persistence');
      setPersistResult(data);
    } catch (err: any) {
      setPersistResult({ ok: false, error: err?.message || 'OCI Raw Tables persistence failed.' });
    } finally {
      setPersistLoading(false);
    }
  };

  const persistSingleToOci = async (targetResult: MStockDownloadResult | null = result) => {
    if (!sessionToken || !targetResult?.ok || !targetResult.instrument) return;
    setPersistLoading(true);
    setPersistResult(null);
    try {
      const resp = await fetch('/api/mstock/data-downloader/persist-single', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`
        },
        body: JSON.stringify({
          operation: targetResult.operation || operation,
          instrument: targetResult.instrument,
          interval,
          response: targetResult.response,
          source: targetResult.source || 'MSTOCK_SINGLE_DOWNLOADER'
        })
      });
      const data = await readJsonApiResponse<any>(resp, 'OCI Raw Tables Persistence');
      setPersistResult(data);
    } catch (err: any) {
      setPersistResult({ ok: false, error: err?.message || 'Single-instrument OCI persistence failed.' });
    } finally {
      setPersistLoading(false);
    }
  };

  const searchInstruments = async () => {
    if (!sessionToken || instrumentQuery.trim().length < 2) return;
    setSearchLoading(true);
    setSearchError(null);
    setInstruments([]);
    setSelectedInstrument(null);
    setResult(null);
    try {
      const params = new URLSearchParams({ exchange, query: instrumentQuery.trim() });
      const response = await fetch(`/api/mstock/data-downloader/instruments?${params.toString()}`, {
        headers: { Authorization: `Bearer ${sessionToken}` }
      });
      const data = await readJsonApiResponse<{
        ok?: boolean;
        error?: string;
        instruments?: MStockInstrument[];
        instrumentMasterDate?: string | null;
      }>(response, 'Instrument search');
      if (!response.ok || !data?.ok) throw new Error(data?.error || `Instrument search failed (HTTP ${response.status}).`);
      setInstruments(Array.isArray(data.instruments) ? data.instruments : []);
      setInstrumentMasterDate(data.instrumentMasterDate || null);
    } catch (error: any) {
      setSearchError(error?.message || 'Could not search the MStock instrument master.');
    } finally {
      setSearchLoading(false);
    }
  };

  const sendRequest = async () => {
    if (!sessionToken || !selectedInstrument) return;
    setRequestLoading(true);
    setResult(null);
    setPersistResult(null);
    try {
      const response = await fetch('/api/mstock/data-downloader/request', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`
        },
        body: JSON.stringify({
          operation,
          exchange: selectedInstrument.exchange,
          instrumentToken: selectedInstrument.token,
          interval,
          fromDate,
          toDate,
          quoteMode,
          symbol: selectedInstrument.symbol,
          name: selectedInstrument.name
        })
      });
      const data = await readJsonApiResponse<MStockDownloadResult>(response, 'MStock data request');
      setResult(data as MStockDownloadResult);
      if (autoPersistOci && data?.ok) {
        await persistSingleToOci(data as MStockDownloadResult);
      }
    } catch (error: any) {
      setResult({ ok: false, error: error?.message || 'The MStock data request could not be completed.' });
    } finally {
      setRequestLoading(false);
    }
  };

  const sendBulkIndexRequest = async () => {
    if (!sessionToken) return;
    setBulkLoading(true);
    setBulkResult(null);
    setPersistResult(null);
    setInspectedBulkSymbol(null);
    try {
      const response = await fetch('/api/mstock/data-downloader/bulk-index', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`
        },
        body: JSON.stringify({
          indexKey: bulkIndexKey,
          operation: bulkOperation,
          fromDate: bulkFromDate,
          toDate: bulkToDate
        })
      });
      const data = await readJsonApiResponse<MStockBulkIndexResult>(response, 'Bulk index 1-minute candle download');
      setBulkResult(data as MStockBulkIndexResult);
      const firstOk = Array.isArray(data?.stocks) ? data.stocks.find(s => s.status === 'ok') : null;
      if (firstOk) setInspectedBulkSymbol(firstOk.symbol);
      if (autoPersistOci && data?.ok && (data.totalCandles || 0) > 0) {
        await persistBulkToOci(data as MStockBulkIndexResult);
      }
    } catch (error: any) {
      setBulkResult({
        ok: false,
        indexKey: bulkIndexKey,
        error: error?.message || 'The bulk index 1-minute candle download could not be completed.'
      });
    } finally {
      setBulkLoading(false);
    }
  };

  const providerRows = getProviderRows(result);
  const candleSessionDates = providerRows.kind === 'candles'
    ? Array.from(new Set(providerRows.rows.map(row => getMStockCandleIstDate(Array.isArray(row) ? row[0] : null)).filter((date): date is string => Boolean(date))))
    : [];
  const previousCloseDatesAvailable = candleSessionDates.filter(date => result?.previousCloseLookup?.byCandleDate?.[date]);
  const exportJson = () => {
    if (!result) return;
    const symbol = selectedInstrument?.symbol || 'mstock';
    downloadText(`${symbol}_${operation}_${new Date().toISOString().replace(/[:.]/g, '-')}.json`, JSON.stringify(result, null, 2), 'application/json');
  };

  const exportCsv = () => {
    if (!result || providerRows.rows.length === 0) return;
    const rows = providerRows.kind === 'candles'
      ? [
          ['Timestamp', 'Open', 'High', 'Low', 'Close', 'Volume', 'Previous close date', 'Previous close'],
          ...providerRows.rows.map(row => {
            const values = Array.isArray(row) ? row : [];
            const previousClose = getPreviousClose(result, values);
            return [
              ...[0, 1, 2, 3, 4, 5].map(column => values[column] ?? ''),
              previousClose?.date || '',
              previousClose?.close ?? ''
            ];
          })
        ]
      : (() => {
          const headers = Array.from(new Set(providerRows.rows.flatMap(row => Object.keys(row || {}))));
          return [headers, ...providerRows.rows.map(row => headers.map(header => row?.[header]))];
        })();
    const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n');
    const symbol = selectedInstrument?.symbol || 'mstock';
    downloadText(`${symbol}_${operation}_${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv;charset=utf-8');
  };

  const exportBulkJson = () => {
    if (!bulkResult) return;
    const key = bulkResult.indexKey || bulkIndexKey;
    downloadText(`${key}_1m_${bulkOperation}_${new Date().toISOString().replace(/[:.]/g, '-')}.json`, JSON.stringify(bulkResult, null, 2), 'application/json');
  };

  const exportBulkCsv = () => {
    if (!bulkResult?.stocks?.length) return;
    const rows: unknown[][] = [
      ['Index', 'Symbol', 'ScripSymbol', 'Token', 'Timestamp', 'Open', 'High', 'Low', 'Close', 'Volume']
    ];
    for (const stock of bulkResult.stocks) {
      if (stock.status !== 'ok' || !Array.isArray(stock.candles)) continue;
      for (const candle of stock.candles) {
        const vals = Array.isArray(candle) ? candle : [];
        rows.push([
          bulkResult.indexKey || bulkIndexKey,
          stock.symbol,
          stock.scripSymbol || '',
          stock.token || '',
          vals[0] ?? '',
          vals[1] ?? '',
          vals[2] ?? '',
          vals[3] ?? '',
          vals[4] ?? '',
          vals[5] ?? ''
        ]);
      }
    }
    if (rows.length <= 1) return;
    const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n');
    const key = bulkResult.indexKey || bulkIndexKey;
    downloadText(`${key}_1m_${bulkOperation}_${bulkResult.fromDate || today}_to_${bulkResult.toDate || today}.csv`, csv, 'text/csv;charset=utf-8');
  };

  const exportSingleBulkStockCsv = (stock: BulkStockCandleResult) => {
    if (!Array.isArray(stock.candles) || stock.candles.length === 0) return;
    const rows: unknown[][] = [
      ['Symbol', 'Token', 'Timestamp', 'Open', 'High', 'Low', 'Close', 'Volume'],
      ...stock.candles.map(candle => {
        const vals = Array.isArray(candle) ? candle : [];
        return [stock.symbol, stock.token || '', vals[0] ?? '', vals[1] ?? '', vals[2] ?? '', vals[3] ?? '', vals[4] ?? '', vals[5] ?? ''];
      })
    ];
    const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n');
    downloadText(`${stock.symbol}_1m_${bulkResult?.fromDate || today}.csv`, csv, 'text/csv;charset=utf-8');
  };

  const inspectedStock = bulkResult?.stocks?.find(s => s.symbol === inspectedBulkSymbol) || null;

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 p-4 sm:p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-cyan-300">
            <Download className="h-5 w-5" />
            <span className="text-[11px] font-bold uppercase tracking-[0.18em]">MStock Type B · Read only</span>
          </div>
          <h2 className="mt-2 text-2xl font-bold text-white">Market Data Downloader</h2>
          <p className="mt-1 max-w-3xl text-sm text-slate-400">
            Select an MStock instrument, choose an existing market-data endpoint, and inspect or export the provider response.
          </p>
        </div>
        {!sessionToken && <button type="button" onClick={onGoToConfig} className="rounded-lg bg-cyan-600 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-500">Connect MStock</button>}
      </header>

      <div role="note" className="flex gap-2 rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs leading-relaxed text-amber-100/80">
        <Shield className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
        <p>Requests go through the authenticated server proxy using your Type B session. Only read-only candle and quote endpoints are available; order, account, and arbitrary URL requests are not. MStock timestamps are provider supplied and are not independently certified by the exchange. No cached or synthetic prices are added to the response.</p>
      </div>

      {!sessionToken ? (
        <div role="status" className="rounded-2xl border border-slate-800 bg-slate-900/80 p-8 text-center">
          <p className="text-sm font-semibold text-white">Connect an MStock Type B session to download market data.</p>
          <p className="mt-2 text-xs text-slate-400">The session token stays in application memory and is sent only to this app's server.</p>
        </div>
      ) : (
        <div className="grid gap-5 xl:grid-cols-[minmax(19rem,0.85fr)_minmax(0,1.5fr)]">
          <section aria-labelledby="downloader-request-title" className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 sm:p-5">
            <div>
              <h3 id="downloader-request-title" className="text-sm font-bold text-white">Request setup</h3>
              <p className="mt-1 text-xs text-slate-400">Choose single-instrument query or bulk 1-minute download for all stocks in NIFTY50, BANKNIFTY, or SENSEX.</p>
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-800 bg-slate-950 p-1">
              <button
                type="button"
                onClick={() => { setDownloadMode('single'); setPersistResult(null); }}
                className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${downloadMode === 'single' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-slate-200'}`}
              >
                Single Instrument
              </button>
              <button
                type="button"
                onClick={() => { setDownloadMode('bulk'); setPersistResult(null); }}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${downloadMode === 'bulk' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-slate-200'}`}
              >
                <Layers className="h-3.5 w-3.5" /> Index Basket (1m)
              </button>
            </div>

            <label className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-200 cursor-pointer">
              <span className="flex items-center gap-2">
                <Database className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                <span>Auto-persist downloads to OCI Raw Tables</span>
              </span>
              <input
                type="checkbox"
                checked={autoPersistOci}
                onChange={e => setAutoPersistOci(e.target.checked)}
                className="h-4 w-4 rounded border-slate-700 bg-slate-950 accent-emerald-500"
              />
            </label>

            {downloadMode === 'bulk' ? (
              <div className="space-y-4">
                <div className="space-y-2">
                  <span className="block text-xs font-medium text-slate-300">Select index constituent basket</span>
                  <div className="grid gap-2">
                    {(Object.values(MSTOCK_INDEX_BASKETS) as Array<typeof MSTOCK_INDEX_BASKETS[MStockIndexBasketKey]>).map(basket => {
                      const active = bulkIndexKey === basket.key;
                      return (
                        <button
                          key={basket.key}
                          type="button"
                          onClick={() => { setBulkIndexKey(basket.key); setBulkResult(null); setInspectedBulkSymbol(null); }}
                          className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-left transition-colors ${active ? 'border-cyan-500/40 bg-cyan-500/10 text-white' : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700'}`}
                        >
                          <div>
                            <div className="text-xs font-bold">{basket.label}</div>
                            <div className="text-[11px] text-slate-400">{basket.description}</div>
                          </div>
                          <span className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-bold text-cyan-300">
                            {basket.symbols.length} stocks
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <label className="grid gap-1.5 text-xs font-medium text-slate-300">
                  1-Minute candle source
                  <select
                    value={bulkOperation}
                    onChange={event => { setBulkOperation(event.target.value as 'intraday' | 'historical'); setBulkResult(null); }}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white"
                  >
                    <option value="intraday">Intraday · Today full session (09:15 IST onward)</option>
                    <option value="historical">Historical · Date range (1-min, up to 31 days)</option>
                  </select>
                </label>

                {bulkOperation === 'historical' && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="grid gap-1.5 text-xs font-medium text-slate-300">
                      From date (IST)
                      <input type="date" value={bulkFromDate} max={today} onChange={event => setBulkFromDate(event.target.value)} className="min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-2 py-2.5 text-xs text-white" />
                    </label>
                    <label className="grid gap-1.5 text-xs font-medium text-slate-300">
                      To date (IST)
                      <input type="date" value={bulkToDate} max={today} onChange={event => setBulkToDate(event.target.value)} className="min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-2 py-2.5 text-xs text-white" />
                    </label>
                    <p className="col-span-2 text-[10px] leading-relaxed text-slate-500">Fetches 1-minute NSE equity candles (09:15–15:30 IST) for every {MSTOCK_INDEX_BASKETS[bulkIndexKey].label} constituent. Max 31 calendar days per batch.</p>
                  </div>
                )}

                <button
                  type="button"
                  onClick={sendBulkIndexRequest}
                  disabled={bulkLoading || (bulkOperation === 'historical' && (!bulkFromDate || !bulkToDate))}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-600 px-3 py-2.5 text-sm font-bold text-white hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Download className="h-4 w-4" />
                  {bulkLoading
                    ? `Downloading ${MSTOCK_INDEX_BASKETS[bulkIndexKey].symbols.length} stocks…`
                    : `Download all ${MSTOCK_INDEX_BASKETS[bulkIndexKey].symbols.length} ${MSTOCK_INDEX_BASKETS[bulkIndexKey].label} stocks (1m)`}
                </button>
                <p className="text-center text-[10px] text-slate-500">Downloads verified MStock 1-minute candles per constituent; missing symbols remain explicitly marked.</p>
              </div>
            ) : (
              <>

            <label className="grid gap-1.5 text-xs font-medium text-slate-300">
              MStock data endpoint
              <select
                value={operation}
                onChange={event => {
                  const next = event.target.value as MStockDataDownloadOperation;
                  setOperation(next);
                  setInterval('ONE_MINUTE');
                  setResult(null);
                }}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white"
              >
                <option value="intraday">Intraday candles · current date</option>
                <option value="historical">Historical candles · date range</option>
                <option value="quote">Market quote · LTP / OHLC</option>
              </select>
            </label>

            <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-2">
              <label className="grid gap-1.5 text-xs font-medium text-slate-300">
                Exchange
                <select
                  value={exchange}
                  onChange={event => {
                    setExchange(event.target.value as MStockDataDownloadExchange);
                    setInstruments([]);
                    setSelectedInstrument(null);
                    setResult(null);
                  }}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white"
                >
                  <option value="NSE">NSE</option>
                  <option value="NFO">NFO</option>
                </select>
              </label>
              <label className="grid min-w-0 gap-1.5 text-xs font-medium text-slate-300">
                Stock or contract symbol
                <input
                  value={instrumentQuery}
                  onChange={event => {
                    setInstrumentQuery(event.target.value);
                    setInstruments([]);
                    setSelectedInstrument(null);
                    setResult(null);
                  }}
                  onKeyDown={event => { if (event.key === 'Enter') void searchInstruments(); }}
                  placeholder={exchange === 'NSE' ? 'e.g. HDFCBANK' : 'e.g. exact NFO contract'}
                  maxLength={40}
                  className="min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white placeholder:text-slate-600"
                />
              </label>
            </div>
            <button
              type="button"
              onClick={searchInstruments}
              disabled={instrumentQuery.trim().length < 2 || searchLoading}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Search className="h-3.5 w-3.5" /> {searchLoading ? 'Searching MStock instruments…' : 'Search instrument master'}
            </button>
            {instrumentMasterDate && <p className="text-[10px] text-slate-500">Instrument master date: {instrumentMasterDate} · provider metadata</p>}
            {searchError && <p role="alert" className="rounded-lg border border-rose-500/25 bg-rose-500/10 p-2.5 text-xs text-rose-200">{searchError}</p>}

            {instruments.length > 0 && (
              <div className="max-h-52 space-y-1 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/60 p-1.5" aria-label="Instrument search results">
                {instruments.map(instrument => {
                  const isSelected = selectedInstrument?.token === instrument.token && selectedInstrument.exchange === instrument.exchange;
                  return (
                    <button
                      key={`${instrument.exchange}-${instrument.token}`}
                      type="button"
                      onClick={() => { setSelectedInstrument(instrument); setResult(null); }}
                      className={`flex w-full items-start justify-between gap-3 rounded-md px-2.5 py-2 text-left ${isSelected ? 'bg-cyan-500/10 ring-1 ring-cyan-500/30' : 'hover:bg-slate-800'}`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-semibold text-white">{instrument.name || instrument.symbol}</span>
                        <span className="block truncate font-mono text-[10px] text-slate-400">{instrument.symbol} · token {instrument.token} · {instrument.exchange}</span>
                      </span>
                      {isSelected && <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-cyan-300" />}
                    </button>
                  );
                })}
              </div>
            )}
            {!searchLoading && !searchError && instrumentQuery.trim().length >= 2 && instruments.length === 0 && !selectedInstrument && (
              <p className="text-xs text-slate-500">No matching instrument results yet. Search the MStock instrument master.</p>
            )}
            {selectedInstrument && (
              <div className="rounded-lg border border-cyan-500/20 bg-cyan-500/5 px-3 py-2 text-xs text-cyan-100">
                Selected: <strong>{selectedInstrument.symbol}</strong> · {selectedInstrument.exchange} token {selectedInstrument.token}
              </div>
            )}

            {operation !== 'quote' && (
              <label className="grid gap-1.5 text-xs font-medium text-slate-300">
                Candle interval
                <select
                  value={interval}
                  onChange={event => setInterval(event.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white"
                >
                  {(operation === 'intraday' ? MSTOCK_DOWNLOADER_INTERVALS.intraday : MSTOCK_DOWNLOADER_INTERVALS.historical).map(item => (
                    <option key={item.value} value={item.value}>{item.label}</option>
                  ))}
                </select>
              </label>
            )}
            {operation === 'historical' && (
              <div className="grid grid-cols-2 gap-2">
                <label className="grid gap-1.5 text-xs font-medium text-slate-300">
                  From date (IST)
                  <input type="date" value={fromDate} max={today} onChange={event => setFromDate(event.target.value)} className="min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-2 py-2.5 text-xs text-white" />
                </label>
                <label className="grid gap-1.5 text-xs font-medium text-slate-300">
                  To date (IST)
                  <input type="date" value={toDate} max={today} onChange={event => setToDate(event.target.value)} className="min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-2 py-2.5 text-xs text-white" />
                </label>
                <p className="col-span-2 text-[10px] leading-relaxed text-slate-500">Historical requests cover 09:15–15:30 IST each selected date. Limits: 31 days for minute candles or 366 days for daily candles.</p>
              </div>
            )}
            {operation === 'intraday' && <p className="text-[10px] text-slate-500">MStock intraday endpoint returns current-date data only.</p>}
            {operation === 'quote' && (
              <label className="grid gap-1.5 text-xs font-medium text-slate-300">
                Quote mode
                <select value={quoteMode} onChange={event => setQuoteMode(event.target.value as MStockDataDownloadQuoteMode)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white">
                  <option value="LTP">LTP</option>
                  <option value="OHLC">OHLC</option>
                </select>
              </label>
            )}

            <button
              type="button"
              onClick={sendRequest}
              disabled={!selectedInstrument || requestLoading || (operation === 'historical' && (!fromDate || !toDate))}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-600 px-3 py-2.5 text-sm font-bold text-white hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Send className="h-4 w-4" /> {requestLoading ? 'Requesting MStock…' : 'Send request to MStock'}
            </button>
            <p className="text-center text-[10px] text-slate-500">This downloads data only; it cannot place or modify a broker order.</p>
              </>
            )}
          </section>

          <section aria-labelledby="downloader-response-title" className="min-w-0 space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 sm:p-5">
            {downloadMode === 'bulk' ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 id="downloader-response-title" className="text-sm font-bold text-white">Bulk Index 1-Minute Candles</h3>
                    <p className="mt-1 text-xs text-slate-400">All constituent NSE 1-minute OHLCV candles exported together as one CSV or JSON bundle.</p>
                  </div>
                  {bulkResult?.ok && (bulkResult.totalCandles || 0) > 0 && (
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => persistBulkToOci()} disabled={persistLoading} className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-600/20 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-600/30 disabled:opacity-50">
                        <Database className="h-3.5 w-3.5" /> {persistLoading ? 'Persisting to OCI…' : 'Persist to OCI Raw Tables'}
                      </button>
                      <button type="button" onClick={exportBulkCsv} className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-600/20 px-3 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-600/30"><Table className="h-3.5 w-3.5" /> Export All CSV</button>
                      <button type="button" onClick={exportBulkJson} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700"><Download className="h-3.5 w-3.5" /> JSON</button>
                    </div>
                  )}
                </div>

                {persistResult && (
                  <div role={persistResult.ok ? 'status' : 'alert'} className={`flex items-center gap-2 rounded-lg border p-3 text-xs ${persistResult.ok ? 'border-emerald-500/20 bg-emerald-500/5 text-emerald-100' : 'border-rose-500/25 bg-rose-500/10 text-rose-100'}`}>
                    {persistResult.ok ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" /> : <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />}
                    <span>
                      {persistResult.ok
                        ? `Persisted ${persistResult.symbolsStored} symbols (${(persistResult.candlesWritten ?? persistResult.rowsWritten ?? 0).toLocaleString()} rows) into OCI ${persistResult.targetTable || 'RAW_MSTOCK_CANDLES'}${persistResult.batchId ? ` · batch ${persistResult.batchId}` : ''}`
                        : persistResult.error}
                    </span>
                  </div>
                )}

                {bulkLoading && (
                  <div role="status" className="rounded-lg border border-cyan-500/20 bg-cyan-500/5 p-3 text-xs text-cyan-100">
                    Fetching MStock 1-minute candles for {MSTOCK_INDEX_BASKETS[bulkIndexKey].symbols.length} {MSTOCK_INDEX_BASKETS[bulkIndexKey].label} underlying stocks…
                  </div>
                )}

                {bulkResult && (
                  <>
                    <div role={bulkResult.ok ? 'status' : 'alert'} className={`flex items-start gap-2 rounded-lg border p-3 text-xs ${bulkResult.ok ? 'border-emerald-500/20 bg-emerald-500/5 text-emerald-100' : 'border-rose-500/25 bg-rose-500/10 text-rose-100'}`}>
                      {bulkResult.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}
                      <div className="min-w-0">
                        <strong>{bulkResult.ok ? `${bulkResult.indexLabel} download complete` : `${bulkResult.indexLabel || bulkIndexKey} bulk download failed`}</strong>
                        <p className="mt-1 break-words">
                          {bulkResult.error ||
                            `${bulkResult.symbolsSucceeded ?? 0} of ${bulkResult.symbolsRequested ?? 0} stocks succeeded · ${(bulkResult.totalCandles ?? 0).toLocaleString()} total 1-minute candles · ${bulkResult.fromDate} to ${bulkResult.toDate}`}
                        </p>
                      </div>
                    </div>

                    {Array.isArray(bulkResult.stocks) && bulkResult.stocks.length > 0 && (
                      <div className="max-h-72 overflow-auto rounded-xl border border-slate-800">
                        <table className="w-full border-collapse text-left text-xs">
                          <thead className="sticky top-0 bg-slate-950 text-slate-400">
                            <tr>
                              <th className="border-b border-slate-800 px-3 py-2">Symbol</th>
                              <th className="border-b border-slate-800 px-3 py-2">Token</th>
                              <th className="border-b border-slate-800 px-3 py-2">Status</th>
                              <th className="border-b border-slate-800 px-3 py-2 text-right">Candles</th>
                              <th className="border-b border-slate-800 px-3 py-2">Range</th>
                              <th className="border-b border-slate-800 px-3 py-2 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/70 text-slate-200">
                            {bulkResult.stocks.map(stock => (
                              <tr key={stock.symbol} className={inspectedBulkSymbol === stock.symbol ? 'bg-cyan-500/10' : 'hover:bg-slate-800/40'}>
                                <td className="px-3 py-2 font-semibold text-white">{stock.symbol}</td>
                                <td className="px-3 py-2 font-mono text-[11px] text-slate-400">{stock.token || '—'}</td>
                                <td className="px-3 py-2">
                                  {stock.status === 'ok' ? (
                                    <span className="text-emerald-300">OK</span>
                                  ) : (
                                    <span className="text-rose-300" title={stock.error || undefined}>{stock.error || stock.status}</span>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums">{stock.candleCount.toLocaleString()}</td>
                                <td className="px-3 py-2 font-mono text-[11px] text-slate-400">
                                  {stock.firstTimestamp && stock.lastTimestamp ? `${stock.firstTimestamp} → ${stock.lastTimestamp}` : '—'}
                                </td>
                                <td className="px-3 py-2 text-right">
                                  {stock.status === 'ok' && (
                                    <div className="inline-flex gap-1.5">
                                      <button type="button" onClick={() => setInspectedBulkSymbol(stock.symbol)} className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700">Preview</button>
                                      <button type="button" onClick={() => exportSingleBulkStockCsv(stock)} className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] font-medium text-cyan-200 hover:bg-slate-700">CSV</button>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {inspectedStock && inspectedStock.candles.length > 0 && (
                      <div>
                        <p className="mb-2 text-xs text-slate-300">
                          Previewing <strong>{inspectedStock.symbol}</strong> ({inspectedStock.candleCount.toLocaleString()} 1-minute candles)
                        </p>
                        <div className="max-h-72 overflow-auto rounded-xl border border-slate-800">
                          <table className="min-w-[680px] w-full border-collapse text-left text-xs">
                            <thead className="sticky top-0 bg-slate-950 text-slate-400">
                              <tr>{['Timestamp', 'Open', 'High', 'Low', 'Close', 'Volume'].map(h => <th key={h} className="border-b border-slate-800 px-3 py-2">{h}</th>)}</tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums text-slate-200">
                              {inspectedStock.candles.slice(0, 500).map((row, idx) => (
                                <tr key={`${inspectedStock.symbol}-${idx}`}>
                                  {[0, 1, 2, 3, 4, 5].map(col => <td key={col} className="whitespace-nowrap px-3 py-1.5">{Array.isArray(row) ? String(row[col] ?? '—') : '—'}</td>)}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </>
                )}

                {!bulkResult && !bulkLoading && (
                  <div className="flex min-h-64 flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 p-6 text-center">
                    <Layers className="h-8 w-8 text-slate-600" />
                    <p className="mt-3 text-sm font-semibold text-slate-300">Select NIFTY50, BANKNIFTY, or SENSEX</p>
                    <p className="mt-1 max-w-sm text-xs text-slate-500">Download 1-minute OHLCV candles for every underlying constituent stock at once and export them in one CSV or JSON file.</p>
                  </div>
                )}
              </>
            ) : (
              <>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 id="downloader-response-title" className="text-sm font-bold text-white">Provider response</h3>
                <p className="mt-1 text-xs text-slate-400">Request parameters and the original response are shown for troubleshooting.</p>
              </div>
              {result?.ok && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => persistSingleToOci()}
                    disabled={persistLoading || (result.operation !== 'quote' && providerRows.rows.length === 0)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-600/20 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-600/30 disabled:opacity-50"
                  >
                    <Database className="h-3.5 w-3.5" /> {persistLoading ? 'Persisting to OCI…' : 'Persist to OCI Raw Tables'}
                  </button>
                  {providerRows.rows.length > 0 && <button type="button" onClick={exportCsv} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700"><Table className="h-3.5 w-3.5" /> CSV</button>}
                  <button type="button" onClick={exportJson} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700"><Download className="h-3.5 w-3.5" /> JSON</button>
                </div>
              )}
            </div>

            {persistResult && (
              <div role={persistResult.ok ? 'status' : 'alert'} className={`flex items-center gap-2 rounded-lg border p-3 text-xs ${persistResult.ok ? 'border-emerald-500/20 bg-emerald-500/5 text-emerald-100' : 'border-rose-500/25 bg-rose-500/10 text-rose-100'}`}>
                {persistResult.ok ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" /> : <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />}
                <span>
                  {persistResult.ok
                    ? `Persisted ${(persistResult.rowsWritten ?? 0).toLocaleString()} row(s) into OCI ${persistResult.targetTable || 'RAW_MSTOCK_CANDLES'}.`
                    : persistResult.error}
                </span>
              </div>
            )}

            {requestLoading && <div role="status" className="rounded-lg border border-cyan-500/20 bg-cyan-500/5 p-3 text-xs text-cyan-100">Waiting for the MStock Type B response…</div>}
            {result && (
              <>
                <div role={result.ok ? 'status' : 'alert'} className={`flex items-start gap-2 rounded-lg border p-3 text-xs ${result.ok ? 'border-emerald-500/20 bg-emerald-500/5 text-emerald-100' : 'border-rose-500/25 bg-rose-500/10 text-rose-100'}`}>
                  {result.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}
                  <div className="min-w-0">
                    <strong>{result.ok ? 'MStock response received' : 'MStock request failed'}</strong>
                    <p className="mt-1 break-words">{result.error || `HTTP ${result.providerHttpStatus ?? '—'} · ${result.source || 'MStock Type B REST'} · ${result.requestedAt || ''}`}</p>
                  </div>
                </div>

                {result.request && (
                  <div className="grid gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Upstream endpoint</span>
                      <p className="mt-1 break-all font-mono text-xs text-cyan-200">{result.request.method} https://api.mstock.trade{result.request.path}</p>
                    </div>
                    <div className="sm:col-span-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Parameters (credentials omitted)</span>
                      <pre className="mt-1 max-h-36 overflow-auto whitespace-pre-wrap break-words text-[11px] text-slate-300">{JSON.stringify(result.request.parameters, null, 2)}</pre>
                    </div>
                    {result.providerHttpStatus !== undefined && <p className="text-[11px] text-slate-400">MStock HTTP status: <strong className="text-white">{result.providerHttpStatus}</strong></p>}
                    {result.requestedAt && <p className="text-[11px] text-slate-400">Response received: <strong className="text-white">{result.requestedAt}</strong></p>}
                  </div>
                )}

                {providerRows.kind === 'candles' && result.previousCloseLookup && (
                  <div role="note" className="rounded-lg border border-cyan-500/20 bg-cyan-500/5 p-3 text-xs text-cyan-100/90">
                    <p>
                      Previous-session close source: <strong>{result.previousCloseLookup.source}</strong> · {previousCloseDatesAvailable.length} of {candleSessionDates.length} candle dates matched to an earlier daily close. The date shown is the actual prior daily candle date, so weekends and market holidays are skipped.
                    </p>
                    {result.previousCloseLookup.error && <p className="mt-1 break-words text-amber-200">Lookup status: {result.previousCloseLookup.error}</p>}
                    {result.previousCloseLookup.request && (
                      <details className="mt-2">
                        <summary className="cursor-pointer font-semibold">Previous-close history request</summary>
                        <p className="mt-1 break-all font-mono text-[10px]">{result.previousCloseLookup.request.method} https://api.mstock.trade{result.previousCloseLookup.request.path}</p>
                        <pre className="mt-1 whitespace-pre-wrap break-words font-mono text-[10px]">{JSON.stringify(result.previousCloseLookup.request.parameters, null, 2)}</pre>
                        <p className="mt-1 text-[10px] text-slate-400">HTTP {result.previousCloseLookup.providerHttpStatus ?? '—'} · received {result.previousCloseLookup.requestedAt || '—'}</p>
                      </details>
                    )}
                  </div>
                )}

                {providerRows.rows.length > 0 && (
                  <div>
                    <p className="mb-2 text-xs text-slate-300">{providerRows.rows.length.toLocaleString()} {providerRows.kind === 'candles' ? 'candle rows' : 'quote rows'} returned</p>
                    <div className="max-h-[28rem] overflow-auto rounded-xl border border-slate-800">
                      {providerRows.kind === 'candles' ? (
                        <table className="min-w-[850px] w-full border-collapse text-left text-xs">
                          <thead className="sticky top-0 bg-slate-950 text-slate-400"><tr>{['Timestamp', 'Open', 'High', 'Low', 'Close', 'Volume', 'Previous close date', 'Previous close'].map(header => <th key={header} className="border-b border-slate-800 px-3 py-2">{header}</th>)}</tr></thead>
                          <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums text-slate-200">
                            {providerRows.rows.slice(0, 500).map((row, index) => {
                              const previousClose = result.previousCloseLookup ? getPreviousClose(result, row) : null;
                              return (
                                <tr key={`${String(row?.[0] ?? 'row')}-${index}`}>
                                  {[0, 1, 2, 3, 4, 5].map(column => <td key={column} className="whitespace-nowrap px-3 py-2">{Array.isArray(row) ? String(row[column] ?? '—') : '—'}</td>)}
                                  <td className="whitespace-nowrap px-3 py-2">{previousClose?.date || '—'}</td>
                                  <td className="whitespace-nowrap px-3 py-2">{previousClose ? String(previousClose.close) : '—'}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      ) : (
                        <pre className="max-h-[28rem] overflow-auto p-3 text-[11px] text-slate-200">{JSON.stringify(providerRows.rows, null, 2)}</pre>
                      )}
                    </div>
                    {providerRows.kind === 'candles' && providerRows.rows.length > 500 && <p className="mt-2 text-[10px] text-slate-500">Showing the first 500 rows in the table; CSV and JSON downloads include the complete response.</p>}
                  </div>
                )}

                <details className="rounded-xl border border-slate-800 bg-slate-950/50">
                  <summary className="cursor-pointer px-3 py-2.5 text-xs font-semibold text-slate-300">Raw MStock response</summary>
                  <pre className="max-h-96 overflow-auto border-t border-slate-800 p-3 text-[10px] leading-relaxed text-slate-300">{JSON.stringify(result.response || result.providerResponse || { error: result.error }, null, 2)}</pre>
                </details>
              </>
            )}
            {!result && !requestLoading && (
              <div className="flex min-h-64 flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 p-6 text-center">
                <Download className="h-8 w-8 text-slate-600" />
                <p className="mt-3 text-sm font-semibold text-slate-300">No request sent yet</p>
                <p className="mt-1 max-w-sm text-xs text-slate-500">Search and select an instrument, choose an endpoint and parameters, then send a read-only request to MStock.</p>
              </div>
            )}
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}