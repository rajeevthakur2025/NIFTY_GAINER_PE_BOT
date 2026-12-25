import { useMemo, useState, type FormEvent } from 'react';
import { Check, CheckCircle2, Clipboard, Clock3, Code, LoaderCircle, Send, ShieldCheck, XCircle } from 'lucide-react';
import { apiFetch as fetch } from '../utils/apiClient';
import {
  API_TESTER_ENDPOINTS,
  validateApiTesterRequest,
  type ApiTesterMethod
} from '../utils/apiTester';

interface ApiTesterTabProps {
  sessionToken: string | null;
}

interface ApiResponse {
  status: number;
  statusText: string;
  durationMs: number;
  receivedAt: string;
  contentType: string;
  body: string;
  bodyBytes: number;
}

const panelClass = 'rounded-2xl border border-slate-800 bg-slate-900/80';
const inputClass = 'w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-200 outline-none transition focus:border-cyan-500/60';

export default function ApiTesterTab({ sessionToken }: ApiTesterTabProps) {
  const firstEndpoint = API_TESTER_ENDPOINTS[0];
  const [selectedPath, setSelectedPath] = useState(firstEndpoint.path);
  const [requestUrl, setRequestUrl] = useState(firstEndpoint.exampleUrl);
  const [method, setMethod] = useState<ApiTesterMethod>(firstEndpoint.methods[0]);
  const [requestBody, setRequestBody] = useState(firstEndpoint.exampleBody || '');
  const [response, setResponse] = useState<ApiResponse | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState(false);

  const endpointForUrl = useMemo(() => {
    const path = requestUrl.split('?')[0];
    return API_TESTER_ENDPOINTS.find(endpoint => endpoint.path === path);
  }, [requestUrl]);
  const fullRequestUrl = useMemo(() => {
    const trimmedUrl = requestUrl.trim();
    try {
      return new URL(trimmedUrl, window.location.origin).toString();
    } catch {
      return trimmedUrl;
    }
  }, [requestUrl]);

  const selectEndpoint = (path: string) => {
    const endpoint = API_TESTER_ENDPOINTS.find(candidate => candidate.path === path);
    if (!endpoint) return;
    setSelectedPath(endpoint.path);
    setRequestUrl(endpoint.exampleUrl);
    setMethod(endpoint.methods[0]);
    setRequestBody(endpoint.exampleBody || '');
    setRequestError(null);
  };

  const sendRequest = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setRequestError(null);
    setResponse(null);

    let url: URL;
    try {
      ({ url } = validateApiTesterRequest(requestUrl, method, window.location.origin));
    } catch (error) {
      setRequestError(error instanceof Error ? error.message : 'The request could not be validated.');
      return;
    }

    let parsedBody: unknown;
    if (method === 'POST') {
      try {
        parsedBody = JSON.parse(requestBody);
      } catch {
        setRequestError('Request body must be valid JSON.');
        return;
      }
    }

    const controller = new AbortController();
    const timeoutMs = endpointForUrl?.timeoutMs ?? 30_000;
    const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
    const startedAt = performance.now();
    setSending(true);

    try {
      const headers: Record<string, string> = {};
      if (method === 'POST') headers['Content-Type'] = 'application/json';
      if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;

      const result = await fetch(url.pathname + url.search, {
        method,
        headers,
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
        ...(method === 'POST' ? { body: JSON.stringify(parsedBody) } : {})
      });
      const rawBody = await result.text();
      const durationMs = Math.round(performance.now() - startedAt);
      let formattedBody = rawBody;
      try {
        formattedBody = JSON.stringify(JSON.parse(rawBody), null, 2);
      } catch {
        // Keep non-JSON responses readable as returned.
      }

      setResponse({
        status: result.status,
        statusText: result.statusText,
        durationMs,
        receivedAt: new Date().toLocaleTimeString(),
        contentType: result.headers.get('content-type') || 'unknown',
        body: formattedBody,
        bodyBytes: new Blob([rawBody]).size
      });
    } catch (error) {
      setRequestError(
        error instanceof Error && error.name === 'AbortError'
          ? `Request timed out after ${Math.round(timeoutMs / 1000)} seconds.`
          : error instanceof Error
            ? error.message
            : 'Could not reach the application API.'
      );
    } finally {
      window.clearTimeout(timeoutId);
      setSending(false);
    }
  };

  const copyResponse = async () => {
    if (!response) return;
    try {
      await navigator.clipboard.writeText(response.body);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setRequestError('Clipboard access is unavailable in this browser.');
    }
  };

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 p-4 md:p-6">
      <header className={`${panelClass} flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between`}>
        <div>
          <div className="mb-1 flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-cyan-500/25 bg-cyan-500/10 text-cyan-300">
              <Code className="h-4 w-4" />
            </div>
            <h2 className="text-lg font-bold text-white">MStock API Tester</h2>
          </div>
          <p className="max-w-2xl text-xs leading-relaxed text-slate-400">
            Send a safe, read-only request through the app’s authenticated MStock connection and inspect its status, timing, and response.
          </p>
        </div>
        <div className="flex items-center gap-2 self-start rounded-full border border-emerald-500/20 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-medium text-emerald-300 sm:self-auto">
          <ShieldCheck className="h-3.5 w-3.5" />
          MStock read-only routes
        </div>
      </header>

      <form onSubmit={sendRequest} className={`${panelClass} space-y-5 p-4 md:p-5`}>
        <div className="grid gap-4 lg:grid-cols-[minmax(220px,0.8fr)_minmax(0,1.5fr)]">
          <div>
            <label htmlFor="api-tester-preset" className="mb-2 block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Endpoint preset
            </label>
            <select
              id="api-tester-preset"
              value={selectedPath}
              onChange={event => selectEndpoint(event.target.value)}
              className={inputClass}
            >
              {API_TESTER_ENDPOINTS.map(endpoint => (
                <option key={endpoint.path} value={endpoint.path}>{endpoint.label}</option>
              ))}
            </select>
            <p className="mt-2 min-h-8 text-[11px] leading-relaxed text-slate-500">
              {endpointForUrl?.description || 'Choose a listed endpoint; custom paths are blocked.'}
            </p>
            <div className="mt-3 space-y-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300">Response contains</p>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                  {endpointForUrl?.responseDescription || 'Select an approved endpoint to see its expected response contents.'}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-cyan-300">App endpoint called by tester</p>
                <p className="mt-1 break-all font-mono text-[11px] text-slate-300">{fullRequestUrl || `${window.location.origin}/`}</p>
              </div>
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Backend destination</p>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                  {endpointForUrl?.backendDestination || 'Not listed; this endpoint will be blocked.'}
                </p>
              </div>
            </div>
          </div>

          <div>
            <label htmlFor="api-tester-url" className="mb-2 block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Request URL
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <select
                aria-label="HTTP method"
                value={method}
                onChange={event => setMethod(event.target.value as ApiTesterMethod)}
                className={`${inputClass} sm:w-28 font-mono font-bold text-cyan-300`}
              >
                {(endpointForUrl?.methods || ['GET']).map(allowedMethod => (
                  <option key={allowedMethod} value={allowedMethod}>{allowedMethod}</option>
                ))}
              </select>
              <input
                id="api-tester-url"
                value={requestUrl}
                onChange={event => setRequestUrl(event.target.value)}
                placeholder="/api/mstock/status"
                autoComplete="off"
                spellCheck={false}
                className={`${inputClass} min-w-0 flex-1 font-mono text-[13px]`}
              />
              <button
                type="submit"
                disabled={sending}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-500 px-5 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-wait disabled:opacity-60"
              >
                {sending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                {sending ? 'Sending' : 'Send'}
              </button>
            </div>
          </div>
        </div>

        {method === 'POST' && (
          <div>
            <label htmlFor="api-tester-body" className="mb-2 block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              JSON request body
            </label>
            <textarea
              id="api-tester-body"
              value={requestBody}
              onChange={event => setRequestBody(event.target.value)}
              rows={9}
              spellCheck={false}
              className={`${inputClass} resize-y font-mono text-xs leading-relaxed`}
            />
            <p className="mt-2 text-[11px] text-amber-300/80">
              This POST is limited to MStock quote/candle retrieval. It may make a provider data request; it cannot place orders or save data.
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-800 pt-4 text-[11px] text-slate-500">
          <span className="flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />Only listed app routes can be called</span>
          <span>Session authorization is attached automatically when connected</span>
          {!sessionToken && <span className="text-amber-300">No MStock session token in this tab</span>}
        </div>
      </form>

      {requestError && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{requestError}</span>
        </div>
      )}

      <section className={`${panelClass} min-h-[360px] overflow-hidden`} aria-label="API response">
        <div className="flex flex-col gap-3 border-b border-slate-800 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-100">Response</h3>
            {response && (
              <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold ${response.status >= 200 && response.status < 300 ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-rose-500/30 bg-rose-500/10 text-rose-300'}`}>
                {response.status >= 200 && response.status < 300
                  ? <CheckCircle2 className="h-3 w-3" />
                  : <XCircle className="h-3 w-3" />}
                {response.status} {response.statusText}
              </span>
            )}
          </div>
          {response && (
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
              <span className="flex items-center gap-1"><Clock3 className="h-3.5 w-3.5" />{response.durationMs} ms</span>
              <span>{(response.bodyBytes / 1024).toFixed(1)} KB</span>
              <span>Received {response.receivedAt}</span>
              <button type="button" onClick={copyResponse} className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2 py-1 text-slate-300 transition hover:border-slate-500 hover:text-white">
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Clipboard className="h-3.5 w-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}
        </div>

        {response ? (
          <>
            <div className="flex flex-wrap gap-x-5 gap-y-1 border-b border-slate-800/80 bg-slate-950/40 px-4 py-2 text-[10px] text-slate-500">
              <span>Content-Type: <span className="font-mono text-slate-400">{response.contentType}</span></span>
              <span>Response size: <span className="font-mono text-slate-400">{response.bodyBytes.toLocaleString()} bytes</span></span>
            </div>
            <pre className="max-h-[65vh] min-h-[280px] overflow-auto whitespace-pre-wrap break-words bg-slate-950/60 p-4 font-mono text-[11px] leading-relaxed text-slate-200">{response.body || '(empty response body)'}</pre>
          </>
        ) : (
          <div className="flex min-h-[300px] flex-col items-center justify-center gap-3 px-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-700 bg-slate-950 text-slate-500">
              <Code className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-medium text-slate-300">No response yet</p>
              <p className="mt-1 text-xs text-slate-500">Choose an endpoint and send a request to inspect its response.</p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}