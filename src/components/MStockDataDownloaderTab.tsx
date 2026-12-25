import { useEffect, useState } from 'react';
import { AlertCircle, Archive, CheckCircle2, Database, Download, Layers, RefreshCw, Search, Send, Shield, Table, X } from 'lucide-react';
import { getIstDateString, getMStockCandleIstDate } from '../breakout/liveQuote';
import {
  getMStockBulkPersistenceTable,
  normalizeMStockBulkPersistenceResponse,
  MAX_MSTOCK_MULTI_HISTORICAL_CONTRACTS,
  MSTOCK_DOWNLOADER_INTERVALS,
  MSTOCK_INDEX_BASKETS,
  MSTOCK_INDEX_INSTRUMENTS,
  toggleMStockInstrumentSelection
} from '../utils/mstockDataDownloader';
import { readJsonApiResponse } from '../utils/apiResponse';
import { apiFetch as fetch } from '../utils/apiClient';
import {
  getWeekendBhavcopyDates,
  MAX_BHAVCOPY_MEMBERS_PER_IMPORT,
  type BhavcopyMemberSelection
} from '../utils/bhavcopyImport';
import {
  getBhavcopyMemberProgressLabel,
  type BhavcopyJobPhase,
  type BhavcopyJobState,
  type BhavcopyMemberStage,
  type BhavcopyMemberStatus
} from '../utils/bhavcopyJobs';
import type {
  MStockDataDownloadExchange,
  MStockDataDownloadOperation,
  MStockDataDownloadQuoteMode,
  MStockIndexInstrumentKey,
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

interface MStockInstrumentSearchFilter {
  underlyingSymbol: string;
  spotPrice: number;
  expiryDate: string | null;
  minStrike: number;
  maxStrike: number;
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

interface MStockMultiDownloadItem {
  instrument: MStockInstrument;
  result: MStockDownloadResult;
  persistence?: { ok: boolean; rowsWritten?: number; targetTable?: string; batchId?: string; error?: string };
}

interface MStockDataDownloaderTabProps {
  sessionToken: string | null;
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
  interval?: 'ONE_MINUTE' | 'ONE_DAY';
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

interface BhavcopyArchive {
  fileName: string;
  sizeBytes: number;
  modifiedAt: string;
  members: BhavcopyArchiveMember[];
  errors?: string[];
}

interface BhavcopyArchiveMember {
  archive: string;
  member: string;
  tradeDate: string;
  dataset: 'NSE' | 'NSEFO' | 'BSE';
}

interface BhavcopyJobMember extends BhavcopyArchiveMember {
  stage: BhavcopyMemberStage;
  status: BhavcopyMemberStatus;
  rowsParsed?: number;
  rowsWritten?: number;
  skippedRows?: number;
  failedRows?: number;
  stagedFile?: string;
  error?: string;
}

interface BhavcopyJobSnapshot {
  ok?: boolean;
  jobId: string;
  state: BhavcopyJobState;
  phase: BhavcopyJobPhase;
  apply: boolean;
  targetTable: string;
  totalCount: number;
  completedCount: number;
  failedCount: number;
  startedAt?: string;
  finishedAt?: string;
  members: BhavcopyJobMember[];
  output?: string;
  error?: string;
}

interface BhavcopyImportResult {
  ok: boolean;
  apply?: boolean;
  jobId?: string;
  state?: BhavcopyJobState;
  targetTable?: string;
  archives?: string[];
  members?: BhavcopyMemberSelection[];
  totalCount?: number;
  completedCount?: number;
  failedCount?: number;
  startedAt?: string;
  finishedAt?: string;
  output?: string;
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

function bhavcopyMemberKey(selection: BhavcopyMemberSelection): string {
  return `${selection.archive}\0${selection.member}`;
}

const BHAVCOPY_JOB_ID_STORAGE_KEY = 'bhavcopy.activeJobId';
const BHAVCOPY_JOB_APPLY_STORAGE_KEY = 'bhavcopy.activeJobApply';

function getStoredBhavcopyJobId(): string | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage.getItem(BHAVCOPY_JOB_ID_STORAGE_KEY);
  } catch {
    return null;
  }
}

function getStoredBhavcopyApplyMode(): boolean | null {
  try {
    const stored = typeof window === 'undefined' ? null : window.sessionStorage.getItem(BHAVCOPY_JOB_APPLY_STORAGE_KEY);
    return stored === 'true' ? true : stored === 'false' ? false : null;
  } catch {
    return null;
  }
}

function storeBhavcopyJob(jobId: string, apply: boolean): void {
  try {
    window.sessionStorage.setItem(BHAVCOPY_JOB_ID_STORAGE_KEY, jobId);
    window.sessionStorage.setItem(BHAVCOPY_JOB_APPLY_STORAGE_KEY, String(apply));
  } catch {
    // Polling continues for this page even if session storage is unavailable.
  }
}

function clearStoredBhavcopyJob(): void {
  try {
    window.sessionStorage.removeItem(BHAVCOPY_JOB_ID_STORAGE_KEY);
    window.sessionStorage.removeItem(BHAVCOPY_JOB_APPLY_STORAGE_KEY);
  } catch {
    // The in-memory tracking state is still cleared by the caller.
  }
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

export default function MStockDataDownloaderTab({ sessionToken }: MStockDataDownloaderTabProps) {
  const today = getIstDateString();
  const [downloadMode, setDownloadMode] = useState<'single' | 'bulk' | 'index' | 'bhavcopy'>(sessionToken ? 'single' : 'bhavcopy');
  const [operation, setOperation] = useState<MStockDataDownloadOperation>('intraday');
  const [exchange, setExchange] = useState<MStockDataDownloadExchange>('NSE');
  const [instrumentQuery, setInstrumentQuery] = useState('');
  const [instruments, setInstruments] = useState<MStockInstrument[]>([]);
  const [selectedInstrument, setSelectedInstrument] = useState<MStockInstrument | null>(null);
  const [selectedInstruments, setSelectedInstruments] = useState<MStockInstrument[]>([]);
  const [instrumentMasterDate, setInstrumentMasterDate] = useState<string | null>(null);
  const [instrumentPage, setInstrumentPage] = useState(1);
  const [instrumentTotalPages, setInstrumentTotalPages] = useState(0);
  const [instrumentTotalResults, setInstrumentTotalResults] = useState(0);
  const [instrumentOptionFilter, setInstrumentOptionFilter] = useState<MStockInstrumentSearchFilter | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [interval, setInterval] = useState('ONE_MINUTE');
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);
  const [quoteMode, setQuoteMode] = useState<MStockDataDownloadQuoteMode>('OHLC');
  const [requestLoading, setRequestLoading] = useState(false);
  const [result, setResult] = useState<MStockDownloadResult | null>(null);
  const [multiDownloadResults, setMultiDownloadResults] = useState<MStockMultiDownloadItem[]>([]);
  const [multiDownloadProgress, setMultiDownloadProgress] = useState<{ completed: number; total: number; currentSymbol: string } | null>(null);
  const [indexInstrumentKey, setIndexInstrumentKey] = useState<MStockIndexInstrumentKey>('NIFTY50');
  const [indexLoading, setIndexLoading] = useState(false);

  const [bulkIndexKey, setBulkIndexKey] = useState<MStockIndexBasketKey>('NIFTY50');
  const [bulkOperation, setBulkOperation] = useState<'intraday' | 'historical'>('historical');
  const [bulkInterval, setBulkInterval] = useState<'ONE_MINUTE' | 'ONE_DAY'>('ONE_DAY');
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
    rowsAffected?: number;
    candlesWritten?: number;
    rowsWritten?: number;
    schemaName?: string | null;
    batchId?: string;
    errors?: string[];
    auditError?: string;
    error?: string;
  } | null>(null);
  const [autoPersistOci, setAutoPersistOci] = useState(false);
  const [bhavcopyArchives, setBhavcopyArchives] = useState<BhavcopyArchive[]>([]);
  const [selectedBhavcopyMembers, setSelectedBhavcopyMembers] = useState<BhavcopyMemberSelection[]>([]);
  const [bhavcopyDirectoryFound, setBhavcopyDirectoryFound] = useState<boolean | null>(null);
  const [bhavcopyListLoading, setBhavcopyListLoading] = useState(false);
  const [bhavcopyActionLoading, setBhavcopyActionLoading] = useState(false);
  const [bhavcopyActionApply, setBhavcopyActionApply] = useState<boolean | null>(() => getStoredBhavcopyApplyMode());
  const [bhavcopyListError, setBhavcopyListError] = useState<string | null>(null);
  const [bhavcopyResult, setBhavcopyResult] = useState<BhavcopyImportResult | null>(null);
  const [bhavcopyJobId, setBhavcopyJobId] = useState<string | null>(() => getStoredBhavcopyJobId());
  const [bhavcopyJob, setBhavcopyJob] = useState<BhavcopyJobSnapshot | null>(null);
  const [bhavcopyPollError, setBhavcopyPollError] = useState<string | null>(null);

  useEffect(() => {
    if (!sessionToken) setDownloadMode('bhavcopy');
  }, [sessionToken]);

  const refreshBhavcopyArchives = async () => {
    setBhavcopyListLoading(true);
    setBhavcopyListError(null);
    try {
      const response = await fetch('/api/mstock/data-downloader/bhavcopy/archives');
      const data = await readJsonApiResponse<{
        ok?: boolean;
        error?: string;
        directoryFound?: boolean;
        archives?: BhavcopyArchive[];
      }>(response, 'Bhavcopy archive list');
      if (!response.ok || !data?.ok) throw new Error(data?.error || `Archive list failed (HTTP ${response.status}).`);
      const archives = Array.isArray(data.archives) ? data.archives : [];
      setBhavcopyArchives(archives);
      setBhavcopyDirectoryFound(Boolean(data.directoryFound));
      const available = new Set(archives.flatMap(archive => archive.members.map(bhavcopyMemberKey)));
      setSelectedBhavcopyMembers(current => current.filter(member => available.has(bhavcopyMemberKey(member))));
    } catch (error: any) {
      setBhavcopyListError(error?.message || 'Could not load local bhavcopy ZIP files.');
    } finally {
      setBhavcopyListLoading(false);
    }
  };

  const runBhavcopyAction = async (
    apply: boolean,
    members = selectedBhavcopyMembers,
    reuseExtracted = false
  ) => {
    if (members.length === 0 || bhavcopyActionLoading) return;
    const weekendDates = getWeekendBhavcopyDates(members);
    let confirmWeekendMembers = false;
    if (apply && weekendDates.length > 0) {
      const dates = weekendDates.join(', ');
      if (!window.confirm(`Weekend-dated Bhavcopy files detected: ${dates}. These dates are normally non-trading days. Continue only if they are official special-session files and you intend to load them into OCI.`)) return;
      confirmWeekendMembers = true;
    }
    if (apply && !window.confirm(`Persist ${members.length} CSV member(s) into OCI table RAW_NSE_BSE_BHAVCOPY? The importer will validate every selected member before starting writes.${reuseExtracted ? ' It will use the extracted staged CSV files.' : ''}`)) return;
    setBhavcopyActionLoading(true);
    setBhavcopyActionApply(apply);
    setBhavcopyResult(null);
    try {
      const response = await fetch('/api/mstock/data-downloader/bhavcopy/import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ members, apply, reuseExtracted, confirmWeekendMembers })
      });
      const data = await readJsonApiResponse<{ ok?: boolean; jobId?: string; error?: string }>(response, apply ? 'Bhavcopy OCI import' : 'Bhavcopy validation');
      if (!response.ok || !data?.ok || typeof data.jobId !== 'string') {
        throw new Error(data?.error || `Could not start Bhavcopy job (HTTP ${response.status}).`);
      }
      setBhavcopyJob(null);
      setBhavcopyPollError(null);
      storeBhavcopyJob(data.jobId, apply);
      setBhavcopyJobId(data.jobId);
    } catch (error: any) {
      setBhavcopyResult({
        ok: false,
        apply,
        archives: [...new Set(members.map(member => member.archive))],
        members,
        error: error?.message || 'Bhavcopy validation/import could not be completed.'
      });
      setBhavcopyActionLoading(false);
      setBhavcopyActionApply(null);
    }
  };

  useEffect(() => {
    if (!bhavcopyJobId) return;
    let cancelled = false;
    let timeoutId: number | undefined;

    const clearTracking = () => {
      clearStoredBhavcopyJob();
      setBhavcopyJobId(null);
      setBhavcopyActionLoading(false);
      setBhavcopyActionApply(null);
    };

    const pollJob = async () => {
      try {
        const response = await fetch(`/api/mstock/data-downloader/bhavcopy/jobs/${encodeURIComponent(bhavcopyJobId)}`);
        const data = await readJsonApiResponse<BhavcopyJobSnapshot>(response, 'Bhavcopy job status');
        if (!response.ok || !data?.ok) {
          const error = data?.error || `Job status request failed (HTTP ${response.status}).`;
          if ([401, 403, 404].includes(response.status)) {
            if (!cancelled) {
              setBhavcopyResult({
                ok: false,
                apply: getStoredBhavcopyApplyMode() ?? bhavcopyActionApply ?? false,
                jobId: bhavcopyJobId,
                error
              });
              clearTracking();
            }
            return;
          }
          throw new Error(error);
        }
        if (cancelled) return;
        setBhavcopyJob(data);
        setBhavcopyPollError(null);
        setBhavcopyActionApply(data.apply);
        const terminal = data.state === 'completed' || data.state === 'failed';
        setBhavcopyActionLoading(!terminal);
        if (terminal) {
          setBhavcopyResult({
            ok: data.state === 'completed' && data.failedCount === 0,
            apply: data.apply,
            jobId: data.jobId,
            state: data.state,
            targetTable: data.targetTable,
            archives: [...new Set(data.members.map(member => member.archive))],
            members: data.members,
            totalCount: data.totalCount,
            completedCount: data.completedCount,
            failedCount: data.failedCount,
            startedAt: data.startedAt,
            finishedAt: data.finishedAt,
            output: data.output,
            error: data.error
          });
          clearTracking();
          return;
        }
      } catch (error: any) {
        if (cancelled) return;
        setBhavcopyPollError(error?.message || 'Could not refresh Bhavcopy job status; polling will retry.');
      }
      if (!cancelled) timeoutId = window.setTimeout(pollJob, 900);
    };

    setBhavcopyActionLoading(true);
    void pollJob();
    return () => {
      cancelled = true;
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };
  }, [bhavcopyJobId]);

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
          interval: targetBulk.interval || bulkInterval,
          stocks: targetBulk.stocks,
          source: targetBulk.source || 'MSTOCK_BULK_DOWNLOADER'
        })
      });
      const data = await readJsonApiResponse<any>(resp, 'OCI Raw Tables Persistence');
      const expectedTable = getMStockBulkPersistenceTable(targetBulk.interval || bulkInterval);
      setPersistResult(normalizeMStockBulkPersistenceResponse(data, expectedTable));
    } catch (err: any) {
      setPersistResult({ ok: false, error: err?.message || 'OCI Raw Tables persistence failed.' });
    } finally {
      setPersistLoading(false);
    }
  };

  const persistSingleResult = async (targetResult: MStockDownloadResult) => {
    if (!sessionToken || !targetResult.ok || !targetResult.instrument) {
      throw new Error('A successful instrument response and active MStock session are required for persistence.');
    }
    const resp = await fetch('/api/mstock/data-downloader/persist-single', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`
      },
      body: JSON.stringify({
        operation: targetResult.operation || operation,
        instrument: targetResult.instrument,
        interval: String(targetResult.request?.parameters?.interval || interval),
        response: targetResult.response,
        source: targetResult.source || 'MSTOCK_SINGLE_DOWNLOADER'
      })
    });
    const data = await readJsonApiResponse<any>(resp, 'OCI Raw Tables Persistence');
    if (!resp.ok || !data?.ok) throw new Error(data?.error || `OCI persistence failed (HTTP ${resp.status}).`);
    return data;
  };

  const persistSingleToOci = async (targetResult: MStockDownloadResult | null = result) => {
    if (!sessionToken || !targetResult?.ok || !targetResult.instrument) return;
    setPersistLoading(true);
    setPersistResult(null);
    try {
      setPersistResult(await persistSingleResult(targetResult));
    } catch (err: any) {
      setPersistResult({ ok: false, error: err?.message || 'Single-instrument OCI persistence failed.' });
    } finally {
      setPersistLoading(false);
    }
  };

  const searchInstruments = async (requestedPage = 1, keepSelection = false) => {
    if (!sessionToken || instrumentQuery.trim().length < 2) return;
    setSearchLoading(true);
    setSearchError(null);
    setInstrumentPage(requestedPage);
    if (!keepSelection) {
      setInstruments([]);
      setSelectedInstrument(null);
      setSelectedInstruments([]);
      setResult(null);
      setMultiDownloadResults([]);
      setInstrumentTotalResults(0);
      setInstrumentTotalPages(0);
      setInstrumentOptionFilter(null);
    }
    try {
      const params = new URLSearchParams({ exchange, query: instrumentQuery.trim(), page: String(requestedPage) });
      const response = await fetch(`/api/mstock/data-downloader/instruments?${params.toString()}`, {
        headers: { Authorization: `Bearer ${sessionToken}` }
      });
      const data = await readJsonApiResponse<{
        ok?: boolean;
        error?: string;
        instruments?: MStockInstrument[];
        instrumentMasterDate?: string | null;
        totalResults?: number;
        page?: number;
        totalPages?: number;
        optionFilter?: MStockInstrumentSearchFilter | null;
      }>(response, 'Instrument search');
      if (!response.ok || !data?.ok) throw new Error(data?.error || `Instrument search failed (HTTP ${response.status}).`);
      setInstruments(Array.isArray(data.instruments) ? data.instruments : []);
      setInstrumentMasterDate(data.instrumentMasterDate || null);
      setInstrumentPage(Number(data.page) || requestedPage);
      setInstrumentTotalResults(Number(data.totalResults) || 0);
      setInstrumentTotalPages(Number(data.totalPages) || 0);
      setInstrumentOptionFilter(data.optionFilter || null);
    } catch (error: any) {
      setSearchError(error?.message || 'Could not search the MStock instrument master.');
    } finally {
      setSearchLoading(false);
    }
  };

  const sendRequest = async (targetInstrument: MStockInstrument | null = selectedInstrument) => {
    if (!sessionToken || !targetInstrument) return;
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
          exchange: targetInstrument.exchange,
          instrumentToken: targetInstrument.token,
          interval,
          fromDate,
          toDate,
          quoteMode,
          symbol: targetInstrument.symbol,
          name: targetInstrument.name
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

  const sendMultipleHistoricalRequests = async () => {
    if (!sessionToken || exchange !== 'NFO' || operation !== 'historical' || selectedInstruments.length === 0) return;
    const instrumentsToRequest = [...selectedInstruments];
    setRequestLoading(true);
    setResult(null);
    setMultiDownloadResults([]);
    setMultiDownloadProgress({ completed: 0, total: instrumentsToRequest.length, currentSymbol: instrumentsToRequest[0].symbol });
    setPersistResult(null);
    for (let index = 0; index < instrumentsToRequest.length; index += 1) {
      const instrument = instrumentsToRequest[index];
      setMultiDownloadProgress({ completed: index, total: instrumentsToRequest.length, currentSymbol: instrument.symbol });
      let item: MStockMultiDownloadItem;
      try {
        const response = await fetch('/api/mstock/data-downloader/request', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${sessionToken}`
          },
          body: JSON.stringify({
            operation,
            exchange: instrument.exchange,
            instrumentToken: instrument.token,
            interval,
            fromDate,
            toDate,
            symbol: instrument.symbol,
            name: instrument.name
          })
        });
        const data = await readJsonApiResponse<MStockDownloadResult>(response, `Historical candles for ${instrument.symbol}`);
        item = {
          instrument,
          result: {
            ...data,
            instrument: data.instrument || instrument,
            ...(response.ok ? {} : { ok: false, error: data.error || `Request failed (HTTP ${response.status}).` })
          }
        };
      } catch (error: any) {
        item = {
          instrument,
          result: { ok: false, instrument, error: error?.message || 'The MStock data request could not be completed.' }
        };
      }

      if (autoPersistOci && item.result.ok) {
        try {
          item.persistence = await persistSingleResult(item.result);
        } catch (error: any) {
          item.persistence = { ok: false, error: error?.message || 'OCI persistence failed.' };
        }
      }
      setMultiDownloadResults(current => [...current, item]);
      setMultiDownloadProgress({ completed: index + 1, total: instrumentsToRequest.length, currentSymbol: instrument.symbol });
    }
    setRequestLoading(false);
  };

  const persistMultipleToOci = async () => {
    if (!sessionToken || persistLoading) return;
    setPersistLoading(true);
    for (const item of multiDownloadResults) {
      if (!item.result.ok || item.persistence?.ok) continue;
      try {
        const persistence = await persistSingleResult(item.result);
        setMultiDownloadResults(current => current.map(currentItem =>
          currentItem.instrument.exchange === item.instrument.exchange && currentItem.instrument.token === item.instrument.token
            ? { ...currentItem, persistence }
            : currentItem
        ));
      } catch (error: any) {
        setMultiDownloadResults(current => current.map(currentItem =>
          currentItem.instrument.exchange === item.instrument.exchange && currentItem.instrument.token === item.instrument.token
            ? { ...currentItem, persistence: { ok: false, error: error?.message || 'OCI persistence failed.' } }
            : currentItem
        ));
      }
    }
    setPersistLoading(false);
  };

  const sendIndexRequest = async () => {
    if (!sessionToken) return;
    setIndexLoading(true);
    setResult(null);
    setPersistResult(null);
    setSelectedInstrument(null);
    try {
      const params = new URLSearchParams({ indexKey: indexInstrumentKey });
      const response = await fetch(`/api/mstock/data-downloader/instruments?${params.toString()}`, {
        headers: { Authorization: `Bearer ${sessionToken}` }
      });
      const data = await readJsonApiResponse<{
        ok?: boolean;
        error?: string;
        instruments?: MStockInstrument[];
        instrumentMasterDate?: string | null;
      }>(response, 'Index instrument lookup');
      if (!response.ok || !data?.ok || !data.instruments?.[0]) {
        throw new Error(data?.error || `Index instrument lookup failed (HTTP ${response.status}).`);
      }
      const instrument = data.instruments[0];
      setSelectedInstrument(instrument);
      setInstrumentMasterDate(data.instrumentMasterDate || null);
      await sendRequest(instrument);
    } catch (error: any) {
      setResult({ ok: false, error: error?.message || 'Could not resolve the index in the MStock instrument master.' });
    } finally {
      setIndexLoading(false);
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
          interval: bulkInterval,
          fromDate: bulkFromDate,
          toDate: bulkToDate
        })
      });
      const data = await readJsonApiResponse<MStockBulkIndexResult>(response, 'Bulk constituent OHLC download');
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
        error: error?.message || 'The bulk constituent OHLC download could not be completed.'
      });
    } finally {
      setBulkLoading(false);
    }
  };

  const providerRows = getProviderRows(result);
  const supportsMultiContractSelection = exchange === 'NFO' && operation === 'historical';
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

  const exportMultipleContractsJson = () => {
    if (multiDownloadResults.length === 0) return;
    downloadText(`NFO_historical_${fromDate}_to_${toDate}.json`, JSON.stringify(multiDownloadResults, null, 2), 'application/json');
  };

  const exportMultipleContractsCsv = () => {
    const rows: unknown[][] = [['Symbol', 'Token', 'Expiry', 'Strike', 'Timestamp', 'Open', 'High', 'Low', 'Close', 'Volume', 'Open Interest']];
    for (const item of multiDownloadResults) {
      const candleRows = getProviderRows(item.result).rows;
      for (const candle of candleRows) {
        const values = Array.isArray(candle) ? candle : [];
        rows.push([
          item.instrument.symbol,
          item.instrument.token,
          item.instrument.expiry,
          item.instrument.strike,
          values[0] ?? '',
          values[1] ?? '',
          values[2] ?? '',
          values[3] ?? '',
          values[4] ?? '',
          values[5] ?? '',
          values[6] ?? ''
        ]);
      }
    }
    if (rows.length <= 1) return;
    const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n');
    downloadText(`NFO_historical_${fromDate}_to_${toDate}.csv`, csv, 'text/csv;charset=utf-8');
  };

  const exportBulkJson = () => {
    if (!bulkResult) return;
    const key = bulkResult.indexKey || bulkIndexKey;
    const intervalLabel = bulkResult.interval === 'ONE_DAY' ? '1d_ohlc' : '1m_ohlcv';
    downloadText(`${key}_${intervalLabel}_${bulkResult.operation || bulkOperation}_${new Date().toISOString().replace(/[:.]/g, '-')}.json`, JSON.stringify(bulkResult, null, 2), 'application/json');
  };

  const exportBulkCsv = () => {
    if (!bulkResult?.stocks?.length) return;
    const isDaily = bulkResult.interval === 'ONE_DAY';
    const rows: unknown[][] = [
      isDaily
        ? ['Index', 'Symbol', 'ScripSymbol', 'Token', 'Date', 'Open', 'High', 'Low', 'Close']
        : ['Index', 'Symbol', 'ScripSymbol', 'Token', 'Timestamp', 'Open', 'High', 'Low', 'Close', 'Volume']
    ];
    for (const stock of bulkResult.stocks) {
      if (stock.status !== 'ok' || !Array.isArray(stock.candles)) continue;
      for (const candle of stock.candles) {
        const vals = Array.isArray(candle) ? candle : [];
        const row = [
          bulkResult.indexKey || bulkIndexKey,
          stock.symbol,
          stock.scripSymbol || '',
          stock.token || '',
          vals[0] ?? '',
          vals[1] ?? '',
          vals[2] ?? '',
          vals[3] ?? '',
          vals[4] ?? ''
        ];
        if (!isDaily) row.push(vals[5] ?? '');
        rows.push(row);
      }
    }
    if (rows.length <= 1) return;
    const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n');
    const key = bulkResult.indexKey || bulkIndexKey;
    const intervalLabel = isDaily ? '1d_ohlc' : '1m_ohlcv';
    downloadText(`${key}_${intervalLabel}_${bulkResult.fromDate || today}_to_${bulkResult.toDate || today}.csv`, csv, 'text/csv;charset=utf-8');
  };

  const exportSingleBulkStockCsv = (stock: BulkStockCandleResult) => {
    if (!Array.isArray(stock.candles) || stock.candles.length === 0) return;
    const isDaily = bulkResult?.interval === 'ONE_DAY';
    const rows: unknown[][] = [
      isDaily ? ['Symbol', 'Token', 'Date', 'Open', 'High', 'Low', 'Close'] : ['Symbol', 'Token', 'Timestamp', 'Open', 'High', 'Low', 'Close', 'Volume'],
      ...stock.candles.map(candle => {
        const vals = Array.isArray(candle) ? candle : [];
        const row = [stock.symbol, stock.token || '', vals[0] ?? '', vals[1] ?? '', vals[2] ?? '', vals[3] ?? '', vals[4] ?? ''];
        if (!isDaily) row.push(vals[5] ?? '');
        return row;
      })
    ];
    const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n');
    downloadText(`${stock.symbol}_${isDaily ? '1d_ohlc' : '1m_ohlcv'}_${bulkResult?.fromDate || today}.csv`, csv, 'text/csv;charset=utf-8');
  };

  const inspectedStock = bulkResult?.stocks?.find(s => s.symbol === inspectedBulkSymbol) || null;

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 p-4 sm:p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-cyan-300">
            <Download className="h-5 w-5" />
            <span className="text-[11px] font-bold uppercase tracking-[0.18em]">{downloadMode === 'bhavcopy' ? 'NSE / BSE Archive Import' : 'MStock Type B · Read only'}</span>
          </div>
          <h2 className="mt-2 text-2xl font-bold text-white">Market Data Downloader</h2>
          <p className="mt-1 max-w-3xl text-sm text-slate-400">
            {downloadMode === 'bhavcopy'
              ? 'Review local NSE/BSE bhavcopy ZIP archives, validate them, and persist selected records to OCI.'
              : 'Select an MStock instrument, choose an existing market-data endpoint, and inspect or export the provider response.'}
          </p>
        </div>
      </header>

      <div role="note" className="flex gap-2 rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs leading-relaxed text-amber-100/80">
        <Shield className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
        <p>{downloadMode === 'bhavcopy'
          ? 'Bhavcopy Import reads selected CSV members directly from ZIP streams in the server’s data/NSE_BSE_BHAVCOPY folder; files are not extracted to disk. It does not require an MStock session and is restricted to this machine.'
          : 'Requests go through the authenticated server proxy using your Type B session. Only read-only candle and quote endpoints are available; order, account, and arbitrary URL requests are not. MStock timestamps are provider supplied and are not independently certified by the exchange. No cached or synthetic prices are added to the response.'}</p>
      </div>

      {!sessionToken && downloadMode !== 'bhavcopy' ? (
        <div role="status" className="rounded-2xl border border-slate-800 bg-slate-900/80 p-8 text-center">
          <p className="text-sm font-semibold text-white">Connect an MStock Type B session to download market data.</p>
          <p className="mt-2 text-xs text-slate-400">The session token stays in application memory and is sent only to this app's server.</p>
        </div>
      ) : (
        <div className="grid gap-5 xl:grid-cols-[minmax(19rem,0.85fr)_minmax(0,1.5fr)]">
          <section aria-labelledby="downloader-request-title" className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 sm:p-5">
            <div>
              <h3 id="downloader-request-title" className="text-sm font-bold text-white">{downloadMode === 'bhavcopy' ? 'Bhavcopy ZIP Import' : 'Request setup'}</h3>
              <p className="mt-1 text-xs text-slate-400">{downloadMode === 'bhavcopy'
                ? 'Select available local archive files to validate or persist.'
                : 'Choose a single-instrument query or download constituent OHLC data for NIFTY50, BANKNIFTY, or SENSEX.'}</p>
            </div>

            <div className={`grid ${sessionToken ? 'grid-cols-2 md:grid-cols-4' : 'grid-cols-1'} gap-2 rounded-xl border border-slate-800 bg-slate-950 p-1`}>
              {sessionToken && (
                <button
                  type="button"
                  onClick={() => { setDownloadMode('single'); setPersistResult(null); }}
                  className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${downloadMode === 'single' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-slate-200'}`}
                >
                  Single Instrument
                </button>
              )}
              {sessionToken && (
                <button
                  type="button"
                  onClick={() => {
                    setDownloadMode('bulk');
                    setPersistResult(null);
                    setSelectedInstruments([]);
                    setMultiDownloadResults([]);
                    setMultiDownloadProgress(null);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${downloadMode === 'bulk' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-slate-200'}`}
                >
                  <Layers className="h-3.5 w-3.5" /> Index Constituents
                </button>
              )}
              {sessionToken && (
                <button
                  type="button"
                  onClick={() => {
                    setDownloadMode('index');
                    setOperation('historical');
                    setInterval('ONE_MINUTE');
                    setExchange('NSE');
                    setSelectedInstrument(null);
                    setResult(null);
                    setSelectedInstruments([]);
                    setMultiDownloadResults([]);
                    setMultiDownloadProgress(null);
                    setPersistResult(null);
                  }}
                  className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${downloadMode === 'index' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-slate-200'}`}
                >
                  Index Instrument
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setDownloadMode('bhavcopy');
                  setPersistResult(null);
                  setBhavcopyResult(null);
                  setSelectedInstruments([]);
                  setMultiDownloadResults([]);
                  setMultiDownloadProgress(null);
                  void refreshBhavcopyArchives();
                }}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${downloadMode === 'bhavcopy' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-slate-200'}`}
              >
                <Archive className="h-3.5 w-3.5" /> Bhavcopy Import
              </button>
            </div>

            {downloadMode !== 'bhavcopy' && (
              <>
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
                <p className="-mt-2 px-1 text-[10px] text-slate-400">
                  If persisted, this download will be stored in{' '}
                  <span className="font-mono text-emerald-300">
                    {downloadMode === 'bulk'
                      ? getMStockBulkPersistenceTable(bulkResult?.interval || bulkInterval)
                      : operation !== 'quote' ? 'RAW_MSTOCK_CANDLES' : 'RAW_MSTOCK_QUOTES'}
                  </span>.
                </p>
              </>
            )}

            {downloadMode === 'bhavcopy' ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-slate-300">Available files in <code className="font-mono text-cyan-200">data/NSE_BSE_BHAVCOPY</code></p>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={refreshBhavcopyArchives} disabled={bhavcopyListLoading || bhavcopyActionLoading} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700 disabled:opacity-50">
                      <RefreshCw className={`h-3.5 w-3.5 ${bhavcopyListLoading ? 'animate-spin' : ''}`} /> {bhavcopyListLoading ? 'Refreshing…' : 'Refresh files'}
                    </button>
                    <button type="button" onClick={() => { setSelectedBhavcopyMembers(bhavcopyArchives.flatMap(archive => archive.members.map(member => ({ archive: archive.fileName, member: member.member })))); setBhavcopyResult(null); setBhavcopyJob(null); }} disabled={bhavcopyArchives.every(archive => archive.members.length === 0) || bhavcopyActionLoading} className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700 disabled:opacity-50">Select all members</button>
                    <button type="button" onClick={() => { setSelectedBhavcopyMembers([]); setBhavcopyResult(null); setBhavcopyJob(null); }} disabled={selectedBhavcopyMembers.length === 0 || bhavcopyActionLoading} className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700 disabled:opacity-50">Clear</button>
                  </div>
                </div>

                {bhavcopyListError && <p role="alert" className="rounded-lg border border-rose-500/25 bg-rose-500/10 p-3 text-xs text-rose-100">{bhavcopyListError}</p>}
                {!bhavcopyListLoading && !bhavcopyListError && bhavcopyDirectoryFound === false && <p role="status" className="rounded-lg border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-amber-100">The server archive folder does not exist yet. Add ZIP files to <code>data/NSE_BSE_BHAVCOPY</code> and refresh.</p>}

                <div className="max-h-[32rem] space-y-2 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/60 p-1.5" aria-label="Available dated bhavcopy CSV members grouped by archive">
                  {bhavcopyArchives.map(archive => {
                    const selectedCount = archive.members.filter(member => selectedBhavcopyMembers.some(selection => selection.archive === archive.fileName && selection.member === member.member)).length;
                    return (
                      <details key={archive.fileName} open className="rounded-md border border-slate-800 bg-slate-900/70">
                        <summary className="cursor-pointer list-none px-2.5 py-2 hover:bg-slate-800">
                          <span className="flex flex-wrap items-center justify-between gap-2">
                            <span className="min-w-0">
                              <span className="block break-all text-xs font-semibold text-white">{archive.fileName}</span>
                              <span className="mt-0.5 block text-[10px] text-slate-400">{(archive.sizeBytes / (1024 * 1024)).toFixed(2)} MB · {archive.members.length} dated CSV members · modified {new Date(archive.modifiedAt).toLocaleString()}</span>
                            </span>
                            <span className="text-[10px] text-cyan-200">{selectedCount} selected</span>
                          </span>
                        </summary>
                        <div className="space-y-0.5 border-t border-slate-800 p-1.5">
                          <label className="flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1.5 text-xs font-medium text-cyan-100 hover:bg-slate-800">
                            <span>Select all dates in this ZIP</span>
                            <input
                              type="checkbox"
                              checked={archive.members.length > 0 && selectedCount === archive.members.length}
                              ref={element => {
                                if (element) element.indeterminate = selectedCount > 0 && selectedCount < archive.members.length;
                              }}
                              onChange={event => {
                                setBhavcopyResult(null);
                                setBhavcopyJob(null);
                                const archiveSelections = archive.members.map(member => ({ archive: archive.fileName, member: member.member }));
                                setSelectedBhavcopyMembers(current => event.target.checked
                                  ? [...current, ...archiveSelections.filter(selection => !current.some(item => bhavcopyMemberKey(item) === bhavcopyMemberKey(selection)))]
                                  : current.filter(item => item.archive !== archive.fileName));
                              }}
                              disabled={bhavcopyActionLoading || archive.members.length === 0}
                              className="h-4 w-4 accent-cyan-500"
                            />
                          </label>
                          {archive.members.map(member => {
                            const selection = { archive: archive.fileName, member: member.member };
                            const selected = selectedBhavcopyMembers.some(item => bhavcopyMemberKey(item) === bhavcopyMemberKey(selection));
                            return (
                              <label key={member.member} className={`flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 ${selected ? 'bg-cyan-500/10' : 'hover:bg-slate-800'}`}>
                                <input type="checkbox" checked={selected} onChange={event => {
                                  setBhavcopyResult(null);
                                  setBhavcopyJob(null);
                                  setSelectedBhavcopyMembers(current => event.target.checked
                                    ? current.some(item => bhavcopyMemberKey(item) === bhavcopyMemberKey(selection)) ? current : [...current, selection]
                                    : current.filter(item => bhavcopyMemberKey(item) !== bhavcopyMemberKey(selection)));
                                }} disabled={bhavcopyActionLoading} className="h-4 w-4 accent-cyan-500" />
                                <span className="min-w-0 flex-1">
                                  <span className="block break-all text-xs font-medium text-white">{member.tradeDate} · {member.dataset}</span>
                                  <span className="block break-all font-mono text-[10px] text-slate-400">{member.member}</span>
                                </span>
                              </label>
                            );
                          })}
                          {archive.errors?.map((error, index) => <p key={`${archive.fileName}-error-${index}`} role="alert" className="px-2 py-1 text-[10px] text-amber-200">{error}</p>)}
                          {archive.members.length === 0 && !archive.errors?.length && <p className="px-2 py-2 text-[10px] text-slate-500">No recognized dated NSE, NSEFO, or BSE CSV members.</p>}
                        </div>
                      </details>
                    );
                  })}
                  {!bhavcopyListLoading && bhavcopyDirectoryFound && bhavcopyArchives.length === 0 && <p className="p-3 text-xs text-slate-400">No safe ZIP archives were found in the server archive folder.</p>}
                  {bhavcopyListLoading && <p role="status" className="p-3 text-xs text-cyan-100">Scanning ZIP members…</p>}
                </div>

                <div className="space-y-2 rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3">
                  <p className="text-xs text-emerald-100">Selected members: <strong>{selectedBhavcopyMembers.length}</strong> / {MAX_BHAVCOPY_MEMBERS_PER_IMPORT} max · destination: <code>RAW_NSE_BSE_BHAVCOPY</code></p>
                  <p className="text-[10px] leading-relaxed text-slate-400">Selected CSVs are extracted to <code>data/NSE_BSE_BHAVCOPY/.bhavcopy-extracted</code> before validation and loading. If a member fails, edit its staged CSV at the path shown in progress, then retry incomplete members. A malformed member blocks all writes until corrected.</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <button type="button" onClick={() => void runBhavcopyAction(false)} disabled={bhavcopyActionLoading || selectedBhavcopyMembers.length === 0 || selectedBhavcopyMembers.length > MAX_BHAVCOPY_MEMBERS_PER_IMPORT} className="inline-flex items-center justify-center gap-2 rounded-lg border border-cyan-500/40 bg-cyan-600/20 px-3 py-2.5 text-xs font-bold text-cyan-100 hover:bg-cyan-600/30 disabled:cursor-not-allowed disabled:opacity-50">
                      <CheckCircle2 className="h-4 w-4" /> {bhavcopyActionLoading && bhavcopyActionApply === false ? 'Validating…' : 'Validate selected'}
                    </button>
                    <button type="button" onClick={() => void runBhavcopyAction(true)} disabled={bhavcopyActionLoading || selectedBhavcopyMembers.length === 0 || selectedBhavcopyMembers.length > MAX_BHAVCOPY_MEMBERS_PER_IMPORT} className="inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-600/20 px-3 py-2.5 text-xs font-bold text-emerald-100 hover:bg-emerald-600/30 disabled:cursor-not-allowed disabled:opacity-50">
                      <Database className="h-4 w-4" /> {bhavcopyActionLoading && bhavcopyActionApply === true ? 'Persisting…' : 'Persist selected to OCI'}
                    </button>
                  </div>
                </div>
              </div>
            ) : downloadMode === 'bulk' ? (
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
                  Constituent data request
                  <select
                    value={`${bulkOperation}-${bulkInterval}`}
                    onChange={event => {
                      const [nextOperation, nextInterval] = event.target.value.split('-');
                      setBulkOperation(nextOperation as 'intraday' | 'historical');
                      setBulkInterval(nextInterval as 'ONE_MINUTE' | 'ONE_DAY');
                      setBulkResult(null);
                    }}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white"
                  >
                    <option value="intraday-ONE_MINUTE">Intraday · Today full session (1-minute OHLCV)</option>
                    <option value="historical-ONE_MINUTE">Historical · Date range (1-minute OHLCV, up to 31 days)</option>
                    <option value="historical-ONE_DAY">Historical · Date range (daily OHLC only, up to 366 days)</option>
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
                    <p className="col-span-2 text-[10px] leading-relaxed text-slate-500">
                      {bulkInterval === 'ONE_DAY'
                        ? `Fetches one daily OHLC row per trading date for every ${MSTOCK_INDEX_BASKETS[bulkIndexKey].label} constituent. Volume is omitted. Max 366 calendar days per batch.`
                        : `Fetches 1-minute NSE equity OHLCV candles (09:15–15:30 IST) for every ${MSTOCK_INDEX_BASKETS[bulkIndexKey].label} constituent. Max 31 calendar days per batch.`}
                    </p>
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
                    : `Download ${MSTOCK_INDEX_BASKETS[bulkIndexKey].symbols.length} ${MSTOCK_INDEX_BASKETS[bulkIndexKey].label} stocks (${bulkInterval === 'ONE_DAY' ? 'daily OHLC' : '1m OHLCV'})`}
                </button>
                <p className="text-center text-[10px] text-slate-500">Downloads verified MStock data per constituent; missing symbols remain explicitly marked.</p>
              </div>
            ) : downloadMode === 'index' ? (
              <div className="space-y-4">
                <p className="text-xs leading-relaxed text-slate-400">Download candles or a quote snapshot for the index instrument itself. This does not loop through the index constituents.</p>
                <div className="space-y-2 rounded-xl border border-cyan-500/25 bg-cyan-500/5 p-3">
                  <p className="text-xs font-semibold text-cyan-100">Need historical OHLC for each constituent stock?</p>
                  <p className="text-[11px] leading-relaxed text-slate-300">Switch to Index Constituents to request daily OHLC separately for every stock in the matching constituent list.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setDownloadMode('bulk');
                      setBulkIndexKey(indexInstrumentKey === 'BANKNIFTY' ? 'BANKNIFTY' : 'NIFTY50');
                      setBulkOperation('historical');
                      setBulkInterval('ONE_DAY');
                      setBulkResult(null);
                      setPersistResult(null);
                    }}
                    className="w-full rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-3 py-2 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/20"
                  >
                    Configure daily constituent OHLC
                  </button>
                </div>
                <label className="grid gap-1.5 text-xs font-medium text-slate-300">
                  Index instrument
                  <select
                    value={indexInstrumentKey}
                    onChange={event => {
                      setIndexInstrumentKey(event.target.value as MStockIndexInstrumentKey);
                      setResult(null);
                      setSelectedInstrument(null);
                    }}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white"
                  >
                    {(Object.entries(MSTOCK_INDEX_INSTRUMENTS) as Array<[MStockIndexInstrumentKey, typeof MSTOCK_INDEX_INSTRUMENTS[MStockIndexInstrumentKey]]>).map(([key, index]) => (
                      <option key={key} value={key}>{index.label}</option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1.5 text-xs font-medium text-slate-300">
                  Index data request
                  <select
                    value={operation}
                    onChange={event => {
                      setOperation(event.target.value as MStockDataDownloadOperation);
                      setInterval('ONE_MINUTE');
                      setResult(null);
                    }}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white"
                  >
                    <option value="historical">Historical candles · date range</option>
                    <option value="intraday">Intraday candles · current date</option>
                    <option value="quote">Market quote · LTP / OHLC</option>
                  </select>
                </label>
                {operation !== 'historical' && (
                  <p className="-mt-2 text-[10px] leading-relaxed text-slate-400">
                    {operation === 'quote'
                      ? 'Quote requests return a current snapshot and do not use a date range. Select Historical candles · date range to choose dates.'
                      : 'Intraday candles use the current trading date. Select Historical candles · date range to choose dates.'}
                  </p>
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
                {operation === 'quote' && (
                  <label className="grid gap-1.5 text-xs font-medium text-slate-300">
                    Quote mode
                    <select
                      value={quoteMode}
                      onChange={event => setQuoteMode(event.target.value as MStockDataDownloadQuoteMode)}
                      className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white"
                    >
                      <option value="LTP">LTP</option>
                      <option value="OHLC">OHLC</option>
                    </select>
                  </label>
                )}
                {operation === 'historical' && (
                  <div className="grid grid-cols-2 gap-2">
                    <p className="col-span-2 text-xs font-semibold text-cyan-200">Historical candle date range (IST)</p>
                    <label className="grid gap-1.5 text-xs font-medium text-slate-300">
                      From date (IST)
                      <input type="date" value={fromDate} max={today} onChange={event => setFromDate(event.target.value)} className="min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-2 py-2.5 text-xs text-white" />
                    </label>
                    <label className="grid gap-1.5 text-xs font-medium text-slate-300">
                      To date (IST)
                      <input type="date" value={toDate} max={today} onChange={event => setToDate(event.target.value)} className="min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-2 py-2.5 text-xs text-white" />
                    </label>
                    <p className="col-span-2 text-[10px] leading-relaxed text-slate-500">Historical requests cover 09:15–15:30 IST. Limits: 31 days for minute candles or 366 days for daily candles.</p>
                  </div>
                )}
                <button
                  type="button"
                  onClick={sendIndexRequest}
                  disabled={indexLoading || requestLoading || (operation === 'historical' && (!fromDate || !toDate))}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-600 px-3 py-2.5 text-sm font-bold text-white hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Download className="h-4 w-4" />
                  {indexLoading || requestLoading
                    ? `${operation === 'quote' ? 'Fetching' : 'Downloading'} ${MSTOCK_INDEX_INSTRUMENTS[indexInstrumentKey].label}…`
                    : operation === 'quote'
                      ? `Get ${MSTOCK_INDEX_INSTRUMENTS[indexInstrumentKey].label} ${quoteMode} quote`
                      : `Download ${MSTOCK_INDEX_INSTRUMENTS[indexInstrumentKey].label} OHLC`}
                </button>
                <p className="text-center text-[10px] text-slate-500">Uses the current NSE cash-index entry in MStock’s ScripMaster; derivative contracts are not substituted. Quotes are snapshots; candles are time series.</p>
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
                  setMultiDownloadResults([]);
                  setMultiDownloadProgress(null);
                  if (next !== 'historical') setSelectedInstruments([]);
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
                    setSelectedInstruments([]);
                    setResult(null);
                    setMultiDownloadResults([]);
                    setMultiDownloadProgress(null);
                    setInstrumentPage(1);
                    setInstrumentTotalResults(0);
                    setInstrumentTotalPages(0);
                    setInstrumentOptionFilter(null);
                  }}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white"
                >
                  <option value="NSE">NSE</option>
                  <option value="NFO">NFO</option>
                </select>
              </label>
              <label className="grid min-w-0 gap-1.5 text-xs font-medium text-slate-300">
                Stock, contract, or strike search
                <input
                  value={instrumentQuery}
                  onChange={event => {
                    setInstrumentQuery(event.target.value);
                    setInstruments([]);
                    setSelectedInstrument(null);
                    setSelectedInstruments([]);
                    setResult(null);
                    setMultiDownloadResults([]);
                    setMultiDownloadProgress(null);
                    setInstrumentPage(1);
                    setInstrumentTotalResults(0);
                    setInstrumentTotalPages(0);
                    setInstrumentOptionFilter(null);
                  }}
                  onKeyDown={event => { if (event.key === 'Enter') void searchInstruments(); }}
                  placeholder={exchange === 'NSE' ? 'e.g. HDFCBANK' : 'e.g. TCS 2500 or TCS*DEC*2500'}
                  maxLength={40}
                  className="min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white placeholder:text-slate-600"
                />
              </label>
            </div>
            <button
              type="button"
              onClick={() => void searchInstruments()}
              disabled={instrumentQuery.trim().length < 2 || searchLoading}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Search className="h-3.5 w-3.5" /> {searchLoading ? 'Searching MStock instruments…' : 'Search instrument master'}
            </button>
            {exchange === 'NFO' && <p className="text-[10px] text-slate-500">Search by stock and exact strike (for example, TCS 2500 or TCS*DEC*2500); expiry text can appear before or after the strike. Results stay limited to the nearest expiry and spot-based strike range. {supportsMultiContractSelection ? `Select up to ${MAX_MSTOCK_MULTI_HISTORICAL_CONTRACTS} contracts across result pages for one sequential historical download.` : ''}</p>}
            {instrumentMasterDate && <p className="text-[10px] text-slate-500">Instrument master date: {instrumentMasterDate} · provider metadata</p>}
            {searchError && <p role="alert" className="rounded-lg border border-rose-500/25 bg-rose-500/10 p-2.5 text-xs text-rose-200">{searchError}</p>}
            {instrumentOptionFilter && (
              <p className="rounded-lg border border-cyan-500/20 bg-cyan-500/5 p-2.5 text-[10px] leading-relaxed text-cyan-100">
                {instrumentOptionFilter.underlyingSymbol} stock options · current spot ₹{instrumentOptionFilter.spotPrice.toFixed(2)} · nearest expiry {instrumentOptionFilter.expiryDate || 'not available'} · strike range ₹{instrumentOptionFilter.minStrike.toFixed(2)}–₹{instrumentOptionFilter.maxStrike.toFixed(2)}
              </p>
            )}
            {instrumentTotalResults > 0 && (
              <p className="text-[10px] text-slate-400">
                Showing {(instrumentPage - 1) * 25 + 1}–{Math.min(instrumentPage * 25, instrumentTotalResults)} of {instrumentTotalResults} matching instrument(s).
              </p>
            )}

            {supportsMultiContractSelection && selectedInstruments.length > 0 && (
              <div className="space-y-2 rounded-lg border border-cyan-500/20 bg-cyan-500/5 p-2.5">
                <p className="text-[10px] font-semibold text-cyan-100">Selected contracts: {selectedInstruments.length}/{MAX_MSTOCK_MULTI_HISTORICAL_CONTRACTS}</p>
                <div className="flex flex-wrap gap-1.5">
                  {selectedInstruments.map(instrument => (
                    <button
                      key={`${instrument.exchange}-${instrument.token}`}
                      type="button"
                      onClick={() => {
                        setSelectedInstruments(current => toggleMStockInstrumentSelection(current, instrument));
                        setMultiDownloadResults([]);
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-cyan-500/20 bg-slate-950 px-2 py-1 font-mono text-[10px] text-cyan-100 hover:border-rose-500/40"
                      aria-label={`Remove ${instrument.symbol} from selection`}
                    >
                      {instrument.symbol}<X className="h-3 w-3" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {instruments.length > 0 && (
              <div className="max-h-52 space-y-1 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/60 p-1.5" aria-label="Instrument search results">
                {instruments.map(instrument => {
                  const isSelected = supportsMultiContractSelection
                    ? selectedInstruments.some(selected => selected.token === instrument.token && selected.exchange === instrument.exchange)
                    : selectedInstrument?.token === instrument.token && selectedInstrument.exchange === instrument.exchange;
                  return (
                    <button
                      key={`${instrument.exchange}-${instrument.token}`}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => {
                        if (supportsMultiContractSelection) {
                          const alreadySelected = selectedInstruments.some(selected => selected.token === instrument.token && selected.exchange === instrument.exchange);
                          if (!alreadySelected && selectedInstruments.length >= MAX_MSTOCK_MULTI_HISTORICAL_CONTRACTS) {
                            setSearchError(`Select no more than ${MAX_MSTOCK_MULTI_HISTORICAL_CONTRACTS} contracts per historical download.`);
                            return;
                          }
                          setSelectedInstruments(current => toggleMStockInstrumentSelection(current, instrument));
                          setMultiDownloadResults([]);
                        } else {
                          setSelectedInstrument(instrument);
                        }
                        setSearchError(null);
                        setResult(null);
                      }}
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
            {instrumentTotalPages > 1 && (
              <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                <span>Page {instrumentPage} of {instrumentTotalPages} · {instrumentTotalResults} contract(s)</span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void searchInstruments(instrumentPage - 1, true)}
                    disabled={searchLoading || instrumentPage <= 1}
                    className="rounded-md border border-slate-700 px-2.5 py-1.5 text-slate-200 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
                  >Previous</button>
                  <button
                    type="button"
                    onClick={() => void searchInstruments(instrumentPage + 1, true)}
                    disabled={searchLoading || instrumentPage >= instrumentTotalPages}
                    className="rounded-md border border-slate-700 px-2.5 py-1.5 text-slate-200 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
                  >Next</button>
                </div>
              </div>
            )}
            {!searchLoading && !searchError && instrumentQuery.trim().length >= 2 && instruments.length === 0 && !selectedInstrument && (
              <p className="text-xs text-slate-500">
                {instrumentOptionFilter
                  ? `No contracts found for ${instrumentOptionFilter.underlyingSymbol} in the current-expiry strike range.`
                  : 'No matching instrument results yet. Search the MStock instrument master.'}
              </p>
            )}
            {!supportsMultiContractSelection && selectedInstrument && (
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
              onClick={() => supportsMultiContractSelection ? void sendMultipleHistoricalRequests() : void sendRequest()}
              disabled={(!supportsMultiContractSelection && !selectedInstrument) || (supportsMultiContractSelection && selectedInstruments.length === 0) || requestLoading || (operation === 'historical' && (!fromDate || !toDate))}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-600 px-3 py-2.5 text-sm font-bold text-white hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Send className="h-4 w-4" /> {requestLoading
                ? supportsMultiContractSelection ? `Downloading ${multiDownloadProgress?.completed || 0}/${multiDownloadProgress?.total || selectedInstruments.length} contracts…` : 'Requesting MStock…'
                : supportsMultiContractSelection ? `Download ${selectedInstruments.length} selected NFO contract${selectedInstruments.length === 1 ? '' : 's'}` : 'Send request to MStock'}
            </button>
            <p className="text-center text-[10px] text-slate-500">This downloads data only; it cannot place or modify a broker order.</p>
              </>
            )}
          </section>

          <section aria-labelledby="downloader-response-title" className="min-w-0 space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 sm:p-5">
            {downloadMode === 'bhavcopy' ? (
              <>
                <div>
                  <h3 id="downloader-response-title" className="text-sm font-bold text-white">Bhavcopy Member Progress</h3>
                  <p className="mt-1 text-xs text-slate-400">Per-member extraction, validation, and OCI results for <code>RAW_NSE_BSE_BHAVCOPY</code>.</p>
                </div>

                {bhavcopyActionLoading && !bhavcopyJob && (
                  <div role="status" className="rounded-lg border border-cyan-500/20 bg-cyan-500/5 p-3 text-xs text-cyan-100">
                    {bhavcopyJobId ? 'Reconnecting to the server-side Bhavcopy job…' : bhavcopyActionApply ? 'Starting the selected OCI import…' : 'Starting validation; this mode makes no OCI writes…'}
                  </div>
                )}

                {bhavcopyPollError && bhavcopyJobId && <p role="status" className="rounded-lg border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-amber-100">{bhavcopyPollError} The server job continues; status polling will retry automatically.</p>}

                {bhavcopyJob && (
                  <div className="space-y-3 rounded-xl border border-cyan-500/20 bg-cyan-500/5 p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-cyan-100">
                          {bhavcopyJob.apply
                            ? bhavcopyJob.phase === 'extracting' ? 'Extracting selected ZIP members' : bhavcopyJob.phase === 'preflight' ? 'Validating all selected members before writes' : bhavcopyJob.phase === 'loading' ? 'Loading validated members to OCI' : 'OCI import job'
                            : 'Validation-only job · no OCI writes'}
                        </p>
                        <p className="mt-1 break-all font-mono text-[10px] text-slate-400">Job {bhavcopyJob.jobId} · {bhavcopyJob.state} · {bhavcopyJob.completedCount}/{bhavcopyJob.totalCount} finished or stopped · {bhavcopyJob.failedCount} failed</p>
                      </div>
                      <span className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-[10px] text-slate-300">{bhavcopyJob.phase}</span>
                    </div>
                    {bhavcopyJob.error && <p role="alert" className="text-xs text-rose-200">{bhavcopyJob.error}</p>}
                    <div className="max-h-96 space-y-1.5 overflow-y-auto" aria-label="Selected bhavcopy member progress">
                      {bhavcopyJob.members.map(member => {
                        const statusTone = member.status === 'failed'
                          ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                          : member.status === 'completed'
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                            : member.status === 'blocked'
                              ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                              : 'border-cyan-500/30 bg-cyan-500/10 text-cyan-100';
                        const counts = [
                          member.rowsParsed !== undefined ? `${member.rowsParsed.toLocaleString()} rows read` : null,
                          member.rowsWritten !== undefined ? `${member.rowsWritten.toLocaleString()} rows verified in OCI` : null,
                          member.skippedRows ? `${member.skippedRows.toLocaleString()} skipped` : null,
                          member.failedRows ? `${member.failedRows.toLocaleString()} row errors` : null
                        ].filter(Boolean).join(' · ');
                        return (
                          <div key={bhavcopyMemberKey(member)} className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-xs font-medium text-white">{member.tradeDate} · {member.dataset}</p>
                                <p className="break-all font-mono text-[10px] text-slate-400">{member.archive} / {member.member}</p>
                              </div>
                              <span className={`rounded-md border px-2 py-1 text-[10px] font-semibold ${statusTone}`}>
                                {getBhavcopyMemberProgressLabel(member, bhavcopyJob.apply, bhavcopyJob.phase)}
                              </span>
                            </div>
                            {counts && <p className="mt-1 text-[10px] text-slate-300">{counts}</p>}
                            {member.error && <p className="mt-1 break-words text-[10px] text-rose-200">{member.error}</p>}
                            {member.stagedFile && member.status !== 'completed' && <p className="mt-1 break-all font-mono text-[10px] text-cyan-200">Extracted CSV: {member.stagedFile}</p>}
                          </div>
                        );
                      })}
                    </div>
                    {(bhavcopyJob.state === 'failed' || bhavcopyJob.failedCount > 0) && ['completed', 'failed'].includes(bhavcopyJob.state) && (() => {
                      const incompleteMembers = bhavcopyJob.members.filter(member => member.status !== 'completed');
                      const canReuseExtracted = incompleteMembers.length > 0 && incompleteMembers.every(member => Boolean(member.stagedFile));
                      return incompleteMembers.length > 0 ? (
                        <button type="button" onClick={() => void runBhavcopyAction(bhavcopyJob.apply, incompleteMembers, canReuseExtracted)} disabled={bhavcopyActionLoading} className="inline-flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-600/15 px-3 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-600/25 disabled:opacity-50">
                          <RefreshCw className="h-3.5 w-3.5" /> Retry {incompleteMembers.length} incomplete member{incompleteMembers.length === 1 ? '' : 's'}
                        </button>
                      ) : null;
                    })()}
                    {bhavcopyJob.state === 'completed' && !bhavcopyJob.apply && bhavcopyJob.members.length > 0 && bhavcopyJob.members.every(member => Boolean(member.stagedFile)) && (
                      <button type="button" onClick={() => void runBhavcopyAction(true, bhavcopyJob.members, true)} disabled={bhavcopyActionLoading} className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-600/20 px-3 py-2 text-xs font-semibold text-emerald-100 hover:bg-emerald-600/30 disabled:opacity-50">
                        <Database className="h-3.5 w-3.5" /> Load validated extracted files to OCI
                      </button>
                    )}
                    <p className="text-[10px] leading-relaxed text-slate-400">Failed and blocked members remain extracted for correction/retry. Successfully loaded files are removed from the staging folder.</p>
                  </div>
                )}

                {bhavcopyResult && (
                  <div role={bhavcopyResult.ok ? 'status' : 'alert'} className={`flex items-start gap-2 rounded-lg border p-3 text-xs ${bhavcopyResult.ok ? 'border-emerald-500/20 bg-emerald-500/5 text-emerald-100' : 'border-rose-500/25 bg-rose-500/10 text-rose-100'}`}>
                    {bhavcopyResult.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}
                    <div className="min-w-0">
                      <strong>{bhavcopyResult.ok
                        ? bhavcopyResult.apply ? 'OCI import completed' : 'Validation passed — no OCI writes made'
                        : bhavcopyResult.apply ? bhavcopyResult.jobId ? 'Import failed or incomplete' : 'Import could not be started' : 'Validation failed — no OCI writes made'}</strong>
                      <p className="mt-1 break-words">{bhavcopyResult.error || `${bhavcopyResult.totalCount ?? (bhavcopyResult.members || []).length} CSV member(s) · ${bhavcopyResult.failedCount ?? 0} failed · destination ${bhavcopyResult.targetTable || 'RAW_NSE_BSE_BHAVCOPY'}${bhavcopyResult.jobId ? ` · job ${bhavcopyResult.jobId}` : ''}${bhavcopyResult.startedAt ? ` · started ${new Date(bhavcopyResult.startedAt).toLocaleString()}` : ''}${bhavcopyResult.finishedAt ? ` · finished ${new Date(bhavcopyResult.finishedAt).toLocaleString()}` : ''}`}</p>
                      {bhavcopyResult.apply && !bhavcopyResult.ok && bhavcopyResult.jobId && <p className="mt-1 text-amber-200">Some OCI batches may already have committed; check the per-member output and replay safely after resolving the reported issue.</p>}
                    </div>
                  </div>
                )}

                {bhavcopyResult?.output && <pre className="max-h-[36rem] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-[10px] leading-relaxed text-slate-300">{bhavcopyResult.output}</pre>}
                {!bhavcopyResult && !bhavcopyActionLoading && (
                  <div className="flex min-h-64 flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 p-6 text-center">
                    <Archive className="h-8 w-8 text-slate-600" />
                    <p className="mt-3 text-sm font-semibold text-slate-300">Select dated CSV members to inspect</p>
                    <p className="mt-1 max-w-sm text-xs text-slate-500">Validate selected members first. Extraction progress, row counts, and retries appear here while the server processes the files.</p>
                  </div>
                )}
              </>
            ) : downloadMode === 'bulk' ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 id="downloader-response-title" className="text-sm font-bold text-white">Bulk Index Constituent OHLC</h3>
                    <p className="mt-1 text-xs text-slate-400">
                      {bulkResult?.interval === 'ONE_DAY'
                        ? 'Daily OHLC rows for each constituent are exported together; volume is omitted.'
                        : 'Constituent NSE 1-minute OHLCV candles are exported together as one CSV or JSON bundle.'}
                    </p>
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
                        ? `Confirmed ${(persistResult.rowsWritten ?? 0).toLocaleString()} rows for ${persistResult.symbolsStored ?? 0} symbols in OCI ${persistResult.schemaName ? `schema ${persistResult.schemaName}, ` : ''}${persistResult.targetTable || getMStockBulkPersistenceTable(bulkResult?.interval || bulkInterval)}${persistResult.batchId ? ` · batch ${persistResult.batchId}` : ''}${persistResult.auditError ? ` · audit warning: ${persistResult.auditError}` : ''}`
                        : persistResult.error}
                    </span>
                  </div>
                )}

                {bulkLoading && (
                  <div role="status" className="rounded-lg border border-cyan-500/20 bg-cyan-500/5 p-3 text-xs text-cyan-100">
                    Fetching MStock {bulkInterval === 'ONE_DAY' ? 'daily OHLC' : '1-minute candles'} for {MSTOCK_INDEX_BASKETS[bulkIndexKey].symbols.length} {MSTOCK_INDEX_BASKETS[bulkIndexKey].label} underlying stocks…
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
                            `${bulkResult.symbolsSucceeded ?? 0} of ${bulkResult.symbolsRequested ?? 0} stocks succeeded · ${(bulkResult.totalCandles ?? 0).toLocaleString()} ${bulkResult.interval === 'ONE_DAY' ? 'daily OHLC rows' : '1-minute candles'} · ${bulkResult.fromDate} to ${bulkResult.toDate}`}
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
                              <th className="border-b border-slate-800 px-3 py-2 text-right">{bulkResult.interval === 'ONE_DAY' ? 'OHLC rows' : 'Candles'}</th>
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
                          Previewing <strong>{inspectedStock.symbol}</strong> ({inspectedStock.candleCount.toLocaleString()} {bulkResult.interval === 'ONE_DAY' ? 'daily OHLC rows' : '1-minute candles'})
                        </p>
                        <div className="max-h-72 overflow-auto rounded-xl border border-slate-800">
                          <table className="min-w-[680px] w-full border-collapse text-left text-xs">
                            <thead className="sticky top-0 bg-slate-950 text-slate-400">
                              <tr>{(bulkResult.interval === 'ONE_DAY' ? ['Date', 'Open', 'High', 'Low', 'Close'] : ['Timestamp', 'Open', 'High', 'Low', 'Close', 'Volume']).map(h => <th key={h} className="border-b border-slate-800 px-3 py-2">{h}</th>)}</tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums text-slate-200">
                              {inspectedStock.candles.slice(0, 500).map((row, idx) => (
                                <tr key={`${inspectedStock.symbol}-${idx}`}>
                                  {(bulkResult.interval === 'ONE_DAY' ? [0, 1, 2, 3, 4] : [0, 1, 2, 3, 4, 5]).map(col => <td key={col} className="whitespace-nowrap px-3 py-1.5">{Array.isArray(row) ? String(row[col] ?? '—') : '—'}</td>)}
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
                    <p className="mt-1 max-w-sm text-xs text-slate-500">Download daily OHLC rows or 1-minute OHLCV candles for every underlying constituent stock at once.</p>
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
                    ? `Confirmed ${(persistResult.rowsWritten ?? 0).toLocaleString()} row(s) in OCI ${persistResult.schemaName ? `schema ${persistResult.schemaName}, ` : ''}${persistResult.targetTable || 'RAW_MSTOCK_CANDLES'}${persistResult.batchId ? ` · batch ${persistResult.batchId}` : ''}.${persistResult.auditError ? ` Audit warning: ${persistResult.auditError}` : ''}`
                    : persistResult.error}
                </span>
              </div>
            )}

            {requestLoading && <div role="status" className="rounded-lg border border-cyan-500/20 bg-cyan-500/5 p-3 text-xs text-cyan-100">
              {multiDownloadProgress
                ? `Downloading ${multiDownloadProgress.completed + 1} of ${multiDownloadProgress.total}: ${multiDownloadProgress.currentSymbol}. Requests are sent sequentially to respect MStock rate limits.`
                : 'Waiting for the MStock Type B response…'}
            </div>}
            {multiDownloadResults.length > 0 && (
              <div className="space-y-3 rounded-xl border border-cyan-500/20 bg-cyan-500/5 p-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-bold text-cyan-100">NFO historical contract results</h4>
                    <p className="mt-1 text-[10px] text-slate-400">
                      {multiDownloadResults.filter(item => item.result.ok).length} of {multiDownloadResults.length} succeeded · {multiDownloadResults.reduce((total, item) => total + getProviderRows(item.result).rows.length, 0).toLocaleString()} candles
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => void persistMultipleToOci()} disabled={persistLoading || !multiDownloadResults.some(item => item.result.ok && !item.persistence?.ok)} className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-600/20 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-600/30 disabled:opacity-50">
                      <Database className="h-3.5 w-3.5" /> {persistLoading ? 'Persisting…' : 'Persist successful contracts to OCI'}
                    </button>
                    <button type="button" onClick={exportMultipleContractsCsv} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700"><Table className="h-3.5 w-3.5" /> CSV</button>
                    <button type="button" onClick={exportMultipleContractsJson} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700"><Download className="h-3.5 w-3.5" /> JSON</button>
                  </div>
                </div>
                <div className="max-h-[34rem] space-y-2 overflow-y-auto" aria-label="NFO historical download results">
                  {multiDownloadResults.map(item => {
                    const candles = getProviderRows(item.result).rows;
                    return (
                      <details key={`${item.instrument.exchange}-${item.instrument.token}`} className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
                        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-mono font-semibold text-white">{item.instrument.symbol} · {candles.length.toLocaleString()} candles</span>
                          <span className={item.result.ok ? 'text-emerald-300' : 'text-rose-300'}>{item.result.ok ? 'Downloaded' : 'Failed'}</span>
                        </summary>
                        <p className="mt-1 font-mono text-[10px] text-slate-400">Token {item.instrument.token} · {item.instrument.exchange} · Expiry {item.instrument.expiry || '—'} · Strike {item.instrument.strike || '—'}</p>
                        {item.result.error && <p className="mt-1 break-words text-[10px] text-rose-200">{item.result.error}</p>}
                        {item.persistence && <p className={`mt-1 text-[10px] ${item.persistence.ok ? 'text-emerald-200' : 'text-amber-200'}`}>{item.persistence.ok ? `OCI: ${item.persistence.rowsWritten ?? 0} rows written to ${item.persistence.targetTable || 'raw candles'}` : `OCI persistence failed: ${item.persistence.error || 'Unknown error'}`}</p>}
                        {item.result.request && <p className="mt-1 break-all font-mono text-[10px] text-slate-500">{item.result.request.method} {item.result.request.path} · HTTP {item.result.providerHttpStatus ?? '—'}</p>}
                        {item.result.response && <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-slate-900 p-2 font-mono text-[9px] text-slate-300">{JSON.stringify(item.result.response, null, 2)}</pre>}
                      </details>
                    );
                  })}
                </div>
              </div>
            )}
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
            {!result && multiDownloadResults.length === 0 && !requestLoading && (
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

      {persistResult && !persistResult.ok && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4" role="alertdialog" aria-modal="true" aria-labelledby="oci-persistence-alert-title">
          <div className="w-full max-w-lg space-y-4 rounded-2xl border border-rose-500/30 bg-slate-950 p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
                <div>
                  <h3 id="oci-persistence-alert-title" className="text-base font-bold text-white">OCI persistence not confirmed</h3>
                  <p className="mt-1 break-words text-sm text-rose-100">{persistResult.error || 'The server could not confirm the requested rows in OCI.'}</p>
                </div>
              </div>
              <button type="button" onClick={() => setPersistResult(null)} aria-label="Close persistence error" className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"><X className="h-4 w-4" /></button>
            </div>
            <dl className="grid grid-cols-2 gap-2 rounded-xl border border-slate-800 bg-slate-900 p-3 text-xs">
              {persistResult.targetTable && <><dt className="text-slate-400">Target table</dt><dd className="break-all font-mono text-white">{persistResult.targetTable}</dd></>}
              {persistResult.schemaName && <><dt className="text-slate-400">OCI schema</dt><dd className="break-all font-mono text-white">{persistResult.schemaName}</dd></>}
              {persistResult.rowsAffected !== undefined && <><dt className="text-slate-400">Rows reported affected</dt><dd className="font-mono text-white">{persistResult.rowsAffected.toLocaleString()}</dd></>}
              {persistResult.rowsWritten !== undefined && <><dt className="text-slate-400">Rows verified by batch</dt><dd className="font-mono text-white">{persistResult.rowsWritten.toLocaleString()}</dd></>}
              {persistResult.batchId && <><dt className="text-slate-400">Batch ID</dt><dd className="break-all font-mono text-white">{persistResult.batchId}</dd></>}
            </dl>
            {persistResult.errors && persistResult.errors.length > 0 && (
              <ul className="max-h-32 list-disc space-y-1 overflow-auto pl-5 text-xs text-rose-200">
                {persistResult.errors.slice(0, 8).map((error, index) => <li key={`${index}-${error}`} className="break-words">{error}</li>)}
              </ul>
            )}
            {persistResult.auditError && <p className="break-words text-xs text-amber-200">Audit record warning: {persistResult.auditError}</p>}
            <p className="text-xs text-slate-400">Check this schema and table in OCI, and search by the batch ID above before retrying.</p>
            <div className="flex justify-end">
              <button type="button" onClick={() => setPersistResult(null)} className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500">Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}