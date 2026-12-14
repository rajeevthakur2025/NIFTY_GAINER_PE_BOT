import express, { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import https from 'https';
import path from 'path';
import { fileURLToPath } from 'url';
import { appLogger } from './logger';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load local .env safely into process.env if not already loaded by environment
const envPath = path.resolve(__dirname, '.env');
if (fs.existsSync(envPath)) {
  const rawEnv = fs.readFileSync(envPath, 'utf-8');
  for (const line of rawEnv.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key] && val) {
      process.env[key] = val;
    }
  }
}

appLogger.reloadFromEnv();

const MSTOCK_BASE_URL = 'https://api.mstock.trade';
const READ_ONLY_PAPER_TRADING = true;
const LIVE_TRADING_BLOCKED = true;

// Strict outbound endpoint allowlist: blocks any broker order placement, modification, or cancellation endpoint
const ALLOWED_READONLY_PATH_PREFIXES = [
  '/openapi/typea/connect/login',
  '/openapi/typeb/connect/login',
  '/openapi/typea/session/token',
  '/openapi/typeb/session/token',
  '/openapi/typea/session/verifytotp',
  '/openapi/typeb/session/verifytotp',
  '/openapi/typea/instruments/scriptmaster',
  '/openapi/typeb/instruments/OpenAPIScripMaster',
  '/openapi/typea/instruments/quote/',
  '/openapi/typeb/instruments/quote',
  '/openapi/typea/instruments/intraday/',
  '/openapi/typeb/instruments/intraday',
  '/openapi/typeb/instruments/historical'
];

function assertReadOnlyMStockUrl(targetUrl: string): URL {
  const parsed = new URL(targetUrl);
  if (parsed.origin !== MSTOCK_BASE_URL) {
    throw new Error('Blocked outbound request outside api.mstock.trade');
  }
  const isAllowed = ALLOWED_READONLY_PATH_PREFIXES.some(prefix => parsed.pathname.startsWith(prefix));
  if (!isAllowed || /order|place|cancel|modify|exit|basket|gtt|amo/i.test(parsed.pathname)) {
    throw new Error(`LIVE TRADING BLOCKED: Outbound path ${parsed.pathname} is not on the read-only market-data allowlist.`);
  }
  return parsed;
}

// Supports HTTP GET/POST with JSON body and logs every outbound MStock endpoint call & response
function httpsJsonRequest(
  method: 'GET' | 'POST',
  targetUrl: string,
  headers: Record<string, string>,
  bodyObj?: unknown
): Promise<{ status: number; ok: boolean; data: any }> {
  const parsed = assertReadOnlyMStockUrl(targetUrl);
  const startedAt = Date.now();
  const bodyStr = bodyObj !== undefined ? JSON.stringify(bodyObj) : '';
  const reqHeaders: Record<string, string> = { ...headers };
  if (bodyStr) {
    reqHeaders['Content-Length'] = Buffer.byteLength(bodyStr).toString();
  }

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: parsed.hostname,
        port: 443,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers: reqHeaders
      },
      res => {
        const chunks: Buffer[] = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf-8');
          const status = res.statusCode || 500;
          let parsedJson: any = {};
          try {
            parsedJson = raw ? JSON.parse(raw) : {};
          } catch {
            parsedJson = { raw };
          }
          const ok = status >= 200 && status < 300;
          appLogger.log(
            'MSTOCK_API',
            `${method} ${parsed.pathname}`,
            {
              url: `${parsed.origin}${parsed.pathname}${parsed.search}`,
              requestBody: bodyObj,
              httpStatus: status,
              durationMs: Date.now() - startedAt,
              response: parsedJson
            },
            ok ? 'INFO' : 'WARN'
          );
          resolve({
            status,
            ok,
            data: parsedJson
          });
        });
      }
    );
    req.on('error', err => {
      appLogger.log(
        'MSTOCK_API',
        `${method} ${parsed.pathname} FAILED`,
        {
          url: `${parsed.origin}${parsed.pathname}`,
          requestBody: bodyObj,
          durationMs: Date.now() - startedAt,
          error: err?.message || 'Network error'
        },
        'ERROR'
      );
      reject(err);
    });
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

const NIFTY_50_SYMBOLS = [
  'RELIANCE', 'TCS', 'HDFCBANK', 'ICICIBANK', 'HINDUNILVR', 'INFY', 'ITC', 'SBIN',
  'BHARTIARTL', 'KOTAKBANK', 'LT', 'AXISBANK', 'BAJFINANCE', 'ASIANPAINT', 'MARUTI',
  'SUNPHARMA', 'TITAN', 'ULTRACEMCO', 'NESTLEIND', 'WIPRO', 'POWERGRID', 'NTPC',
  'TECHM', 'TATAMOTORS', 'BAJAJFINSV', 'HCLTECH', 'ADANIENT', 'ADANIPORTS',
  'COALINDIA', 'GRASIM', 'JSWSTEEL', 'HINDALCO', 'INDUSINDBK', 'CIPLA', 'DRREDDY',
  'EICHERMOT', 'BRITANNIA', 'APOLLOHOSP', 'DIVISLAB', 'HDFCLIFE', 'SBILIFE',
  'HEROMOTOCO', 'BPCL', 'ONGC', 'TATASTEEL', 'BAJAJ-AUTO', 'M&M', 'TRENT',
  'SHRIRAMFIN', 'BEL'
];

interface MStockSession {
  sessionId: string;
  apiKey: string;
  clientCode: string;
  password: string;
  totpSecret: string;
  apiType: 'typea' | 'typeb';
  accessToken: string | null;
  pendingRequestToken: string | null;
  authenticated: boolean;
  createdAt: number;
}

interface ScripRecord {
  token: string;
  symbol: string;
  name: string;
  expiry: string;
  strike: number;
  lotSize: number;
  instrumentType: string;
  exchange: string;
}

const sessions = new Map<string, MStockSession>();
let cachedScripMaster: { fetchedAt: number; records: ScripRecord[] } | null = null;

function getServerEnvCreds() {
  return {
    apiKey: process.env.MSTOCK_API_KEY || process.env.VITE_MSTOCK_API_KEY || '',
    clientCode: process.env.MSTOCK_CLIENT_CODE || process.env.MSTOCK_USER_ID || process.env.VITE_MSTOCK_CLIENT_CODE || '',
    password: process.env.MSTOCK_PASSWORD || process.env.VITE_MSTOCK_PASSWORD || '',
    totpSecret: process.env.MSTOCK_TOTP_SECRET || process.env.VITE_MSTOCK_TOTP_SECRET || '',
    apiType: (process.env.MSTOCK_API_TYPE === 'typea' ? 'typea' : 'typeb') as 'typea' | 'typeb'
  };
}

function maskClientCode(code: string): string {
  if (!code) return '';
  if (code.length <= 4) return '****';
  return `${code.slice(0, 2)}***${code.slice(-2)}`;
}

function formatMStockError(json: any, fallback: string): string {
  if (json && typeof json === 'object') {
    if (typeof json.message === 'string' && json.message.trim()) return json.message.trim();
    if (typeof json.error === 'string' && json.error.trim()) return json.error.trim();
    if (json.errors && typeof json.errors === 'object') {
      const msgs = Object.values(json.errors).flat().filter(Boolean).map(String);
      if (msgs.length > 0) return msgs.join(' ');
    }
    if (typeof json.title === 'string' && json.title.trim()) return json.title.trim();
  }
  return fallback;
}

// RFC 6238 TOTP generator from Base32 secret (no external package needed)
function generateTotpCode(base32Secret: string): string | null {
  const cleaned = base32Secret.toUpperCase().replace(/[^A-Z2-7]/g, '');
  if (!cleaned) return null;

  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of cleaned) {
    const val = alphabet.indexOf(ch);
    if (val === -1) continue;
    bits += val.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  if (bytes.length === 0) return null;

  const counter = Math.floor(Date.now() / 1000 / 30);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const hmac = crypto.createHmac('sha1', Buffer.from(bytes)).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    1000000;

  return code.toString().padStart(6, '0');
}

function buildMStockAuthHeaders(session: MStockSession): Record<string, string> {
  const token = session.accessToken || '';
  if (session.apiType === 'typeb') {
    return {
      'X-Mirae-Version': '1',
      'Authorization': `Bearer ${token}`,
      'X-PrivateKey': session.apiKey,
      'Content-Type': 'application/json'
    };
  }
  return {
    'X-Mirae-Version': '1',
    'Authorization': `token ${session.apiKey}:${token}`,
    'X-PrivateKey': session.apiKey,
    'Content-Type': 'application/json'
  };
}

function extractSession(req: Request): MStockSession | null {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  const session = sessions.get(token);
  if (!session) return null;
  // Expire sessions after 12 hours
  if (Date.now() - session.createdAt > 12 * 60 * 60 * 1000) {
    sessions.delete(token);
    return null;
  }
  return session;
}

function requireAuthenticatedSession(req: Request, res: Response, next: NextFunction) {
  const session = extractSession(req);
  if (!session || !session.authenticated || !session.accessToken) {
    res.status(401).json({
      ok: false,
      error: 'No active MStock API session. Connect your MStock session first.'
    });
    return;
  }
  (req as any).mstockSession = session;
  next();
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

async function getOrFetchScripMaster(session: MStockSession): Promise<ScripRecord[]> {
  if (cachedScripMaster && Date.now() - cachedScripMaster.fetchedAt < 6 * 60 * 60 * 1000) {
    return cachedScripMaster.records;
  }

  const startedAt = Date.now();
  const endpoint =
    session.apiType === 'typeb'
      ? `${MSTOCK_BASE_URL}/openapi/typeb/instruments/OpenAPIScripMaster`
      : `${MSTOCK_BASE_URL}/openapi/typea/instruments/scriptmaster`;

  const resp = await fetch(endpoint, {
    method: 'GET',
    headers: buildMStockAuthHeaders(session)
  });

  if (!resp.ok) {
    appLogger.log('MSTOCK_API', 'GET ScripMaster FAILED', { endpoint, httpStatus: resp.status, durationMs: Date.now() - startedAt }, 'ERROR');
    throw new Error(`MStock ScriptMaster HTTP ${resp.status}`);
  }

  const text = await resp.text();
  // Handle JSON-wrapped or CSV response
  const records: ScripRecord[] = [];
  if (text.trim().startsWith('[') || text.trim().startsWith('{')) {
    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.data) ? parsed.data : [];
    for (const row of list) {
      records.push({
        token: String(row.token || row.instrument_token || row.symboltoken || ''),
        symbol: String(row.symbol || row.tradingsymbol || ''),
        name: String(row.name || row.underlying || ''),
        expiry: String(row.expiry || ''),
        strike: Number(row.strike || 0),
        lotSize: Number(row.lotsize || row.lot_size || 1),
        instrumentType: String(row.instrumenttype || row.instrument_type || ''),
        exchange: String(row.exch_seg || row.exchange || '')
      });
    }
  } else {
    const lines = text.split(/\r?\n/);
    if (lines.length > 1) {
      const headers = parseCsvLine(lines[0]).map(h => h.toLowerCase());
      const idxToken = headers.findIndex(h => h === 'instrument_token' || h === 'token' || h === 'symboltoken');
      const idxSymbol = headers.findIndex(h => h === 'tradingsymbol' || h === 'symbol');
      const idxName = headers.findIndex(h => h === 'name' || h === 'underlying');
      const idxExpiry = headers.findIndex(h => h === 'expiry');
      const idxStrike = headers.findIndex(h => h === 'strike');
      const idxLot = headers.findIndex(h => h === 'lot_size' || h === 'lotsize');
      const idxType = headers.findIndex(h => h === 'instrument_type' || h === 'instrumenttype');
      const idxExch = headers.findIndex(h => h === 'exchange' || h === 'exch_seg');

      for (let i = 1; i < lines.length; i++) {
        if (!lines[i]) continue;
        const cols = parseCsvLine(lines[i]);
        const exch = idxExch >= 0 ? cols[idxExch] : '';
        if (exch !== 'NSE' && exch !== 'NFO') continue;
        records.push({
          token: idxToken >= 0 ? cols[idxToken] : '',
          symbol: idxSymbol >= 0 ? cols[idxSymbol] : '',
          name: idxName >= 0 ? cols[idxName] : '',
          expiry: idxExpiry >= 0 ? cols[idxExpiry] : '',
          strike: idxStrike >= 0 ? Number(cols[idxStrike] || 0) : 0,
          lotSize: idxLot >= 0 ? Number(cols[idxLot] || 1) : 1,
          instrumentType: idxType >= 0 ? cols[idxType] : '',
          exchange: exch
        });
      }
    }
  }

  cachedScripMaster = { fetchedAt: Date.now(), records };
  appLogger.log('MSTOCK_API', 'GET ScripMaster', {
    endpoint,
    httpStatus: resp.status,
    durationMs: Date.now() - startedAt,
    recordCount: records.length
  });
  return records;
}

function normalizeToken(val: string | undefined): string {
  return typeof val === 'string' ? val.trim() : '';
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Global /api request & response logger (redacts secrets automatically; skips self-duplication on /api/logs/action)
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/logs/action') {
      next();
      return;
    }
    const startedAt = Date.now();
    const originalJson = res.json.bind(res);
    let capturedBody: unknown = undefined;
    res.json = ((body: unknown) => {
      capturedBody = body;
      return originalJson(body);
    }) as any;

    res.on('finish', () => {
      appLogger.log(
        'SERVER_API',
        `${req.method} ${req.originalUrl}`,
        {
          method: req.method,
          endpoint: req.originalUrl,
          query: req.query,
          requestBody: req.body,
          httpStatus: res.statusCode,
          durationMs: Date.now() - startedAt,
          response: capturedBody
        },
        res.statusCode >= 500 ? 'ERROR' : res.statusCode >= 400 ? 'WARN' : 'INFO'
      );
    });
    next();
  });

  // Configurable application logger endpoints (save space on C: drive by moving logs elsewhere)
  app.get('/api/logger/config', (_req: Request, res: Response) => {
    res.json({ ok: true, ...appLogger.getConfig() });
  });

  app.post('/api/logger/config', (req: Request, res: Response) => {
    const requestedPath = typeof req.body?.logFilePath === 'string' ? req.body.logFilePath : '';
    const maxFileSizeMb =
      req.body?.maxFileSizeMb !== undefined ? Number(req.body.maxFileSizeMb) : undefined;
    const updated = appLogger.setConfig(requestedPath, maxFileSizeMb);
    if (updated.ok === false) {
      res.status(400).json({ ok: false, error: updated.error });
      return;
    }
    res.json({ ok: true, ...updated.config });
  });

  // Frontend user/app action logging endpoint (backtests, matrix sweeps, paper trades, config edits)
  app.post('/api/logs/action', (req: Request, res: Response) => {
    const category = String(req.body?.category || 'APP_ACTION').trim().slice(0, 40) || 'APP_ACTION';
    const action = String(req.body?.action || 'EVENT').trim().slice(0, 120) || 'EVENT';
    const level =
      req.body?.level === 'ERROR' ? 'ERROR' : req.body?.level === 'WARN' ? 'WARN' : 'INFO';
    appLogger.log(category, action, req.body?.details, level);
    res.json({ ok: true });
  });

  // Hard block on any order-placement or live execution endpoint (matches exact path & any subpaths across all HTTP methods)
  app.use(['/api/mstock/orders', '/api/mstock/order', '/api/orders', '/api/trade'], (req: Request, res: Response) => {
    appLogger.log(
      'SECURITY_BLOCK',
      `BLOCKED ${req.method} ${req.originalUrl}`,
      { reason: 'LIVE_TRADING_BLOCKED', requestBody: req.body },
      'WARN'
    );
    res.status(403).json({
      ok: false,
      blocked: true,
      liveTradingBlocked: true,
      error: 'LIVE TRADING BLOCKED: Only read-only market data and paper trading simulation are permitted.'
    });
  });

  // Check environment & session connectivity (never leaks secret values)
  app.get('/api/mstock/status', (req: Request, res: Response) => {
    const env = getServerEnvCreds();
    const session = extractSession(req);
    res.json({
      ok: true,
      readOnlyMode: READ_ONLY_PAPER_TRADING,
      liveTradingBlocked: LIVE_TRADING_BLOCKED,
      envConfigured: Boolean(env.apiKey && env.clientCode && env.password),
      hasEnvTotp: Boolean(env.totpSecret),
      envClientCodeMasked: maskClientCode(env.clientCode),
      envApiType: env.apiType,
      sessionAuthenticated: Boolean(session?.authenticated && session?.accessToken),
      sessionClientCodeMasked: session ? maskClientCode(session.clientCode) : '',
      sessionApiType: session?.apiType || env.apiType
    });
  });

  // Connect directly with an already-issued MStock daily access token
  app.post('/api/mstock/session-token', (req: Request, res: Response) => {
    const env = getServerEnvCreds();
    const apiKey = normalizeToken(req.body?.apiKey) || env.apiKey;
    const accessToken = normalizeToken(req.body?.accessToken);
    const clientCode = normalizeToken(req.body?.clientCode) || env.clientCode || 'LIVE_USER';
    const apiType = req.body?.apiType === 'typea' ? 'typea' : 'typeb';

    if (!apiKey || !accessToken) {
      res.status(400).json({ ok: false, error: 'Both MStock API Key and Access Token are required.' });
      return;
    }

    const sessionId = crypto.randomBytes(32).toString('hex');
    sessions.set(sessionId, {
      sessionId,
      apiKey,
      clientCode,
      password: '',
      totpSecret: '',
      apiType,
      accessToken,
      pendingRequestToken: null,
      authenticated: true,
      createdAt: Date.now()
    });

    res.json({
      ok: true,
      authenticated: true,
      readOnlyMode: READ_ONLY_PAPER_TRADING,
      sessionToken: sessionId,
      clientCodeMasked: maskClientCode(clientCode),
      apiType
    });
  });

  // Step 1: Real MStock Login (+ automatic TOTP verification if TOTP secret or 6-digit code provided)
  app.post('/api/mstock/login', async (req: Request, res: Response) => {
    try {
      const env = getServerEnvCreds();
      const apiKey = normalizeToken(req.body?.apiKey) || env.apiKey;
      const clientCode = normalizeToken(req.body?.clientCode) || env.clientCode;
      const password = normalizeToken(req.body?.password) || env.password;
      const totpSecret = normalizeToken(req.body?.totpSecret) || env.totpSecret;
      const totpCodeInput = normalizeToken(req.body?.totpCode);
      const apiType = req.body?.apiType === 'typea' ? 'typea' : req.body?.apiType === 'typeb' ? 'typeb' : env.apiType;

      if (!apiKey || !clientCode || !password) {
        res.status(400).json({
          ok: false,
          error: 'Missing MStock API Key, Client Code, or Password. Set them in .env or enter them in the form.'
        });
        return;
      }

      // Step 1 call to api.mstock.trade (validated against read-only allowlist)
      const loginUrl =
        apiType === 'typeb'
          ? `${MSTOCK_BASE_URL}/openapi/typeb/connect/login`
          : `${MSTOCK_BASE_URL}/openapi/typea/connect/login`;
      assertReadOnlyMStockUrl(loginUrl);

      const loginHeaders: Record<string, string> =
        apiType === 'typeb'
          ? {
              'X-Mirae-Version': '1',
              'X-PrivateKey': apiKey,
              'Content-Type': 'application/json'
            }
          : {
              'X-Mirae-Version': '1',
              'Content-Type': 'application/x-www-form-urlencoded'
            };

      const loginBody =
        apiType === 'typeb'
          ? JSON.stringify({
              clientcode: clientCode,
              password,
              totp: totpCodeInput || '',
              state: ''
            })
          : new URLSearchParams({ username: clientCode, password }).toString();

      const loginStartedAt = Date.now();
      const loginResp = await fetch(loginUrl, {
        method: 'POST',
        headers: loginHeaders,
        body: loginBody
      });

      const loginJson: any = await loginResp.json().catch(() => ({}));
      appLogger.log(
        'MSTOCK_API',
        `POST ${new URL(loginUrl).pathname}`,
        {
          apiType,
          clientCodeMasked: maskClientCode(clientCode),
          httpStatus: loginResp.status,
          durationMs: Date.now() - loginStartedAt,
          response: loginJson
        },
        loginResp.ok ? 'INFO' : 'WARN'
      );
      const statusExplicitlyFalse =
        loginJson?.status === false || loginJson?.status === 'false' || loginJson?.status === 'error';
      const loginOk =
        loginResp.ok &&
        !statusExplicitlyFalse &&
        (loginJson?.status === 'success' || loginJson?.status === true || loginJson?.status === 'true' || Boolean(loginJson?.data));

      if (!loginOk) {
        res.status(loginResp.ok ? 401 : loginResp.status || 401).json({
          ok: false,
          error: formatMStockError(loginJson, `MStock login rejected (HTTP ${loginResp.status}).`),
          mstockDetails: loginJson
        });
        return;
      }

      // In MStock Type B, connect/login returns a pre-auth jwtToken/refreshToken that MUST still pass Step 2 (verifytotp or OTP session/token)
      const directAccessToken =
        apiType === 'typea'
          ? loginJson?.data?.access_token || loginJson?.data?.jwtToken || null
          : null;
      const pendingRequestToken =
        loginJson?.data?.refreshToken ||
        loginJson?.data?.request_token ||
        loginJson?.data?.jwtToken ||
        null;

      const sessionId = crypto.randomBytes(32).toString('hex');
      const session: MStockSession = {
        sessionId,
        apiKey,
        clientCode,
        password,
        totpSecret,
        apiType,
        accessToken: directAccessToken,
        pendingRequestToken,
        authenticated: Boolean(directAccessToken),
        createdAt: Date.now()
      };
      sessions.set(sessionId, session);

      if (session.authenticated) {
        res.json({
          ok: true,
          authenticated: true,
          readOnlyMode: READ_ONLY_PAPER_TRADING,
          liveTradingBlocked: LIVE_TRADING_BLOCKED,
          sessionToken: sessionId,
          clientCodeMasked: maskClientCode(clientCode),
          apiType
        });
        return;
      }

      // Attempt automatic TOTP verification if TOTP secret or manual 6-digit TOTP code is available
      const resolvedTotp = totpCodeInput || (totpSecret ? generateTotpCode(totpSecret) : null);
      if (resolvedTotp) {
        const totpUrl =
          apiType === 'typeb'
            ? `${MSTOCK_BASE_URL}/openapi/typeb/session/verifytotp`
            : `${MSTOCK_BASE_URL}/openapi/typea/session/verifytotp`;
        assertReadOnlyMStockUrl(totpUrl);

        const totpPayload =
          apiType === 'typeb'
            ? {
                api_key: apiKey,
                refreshToken: pendingRequestToken || undefined,
                totp: resolvedTotp
              }
            : {
                api_key: apiKey,
                user_id: clientCode,
                totp: resolvedTotp,
                refreshToken: pendingRequestToken || undefined
              };

        const verifyStartedAt = Date.now();
        const verifyResp = await fetch(totpUrl, {
          method: 'POST',
          headers: {
            'X-Mirae-Version': '1',
            'X-PrivateKey': apiKey,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(totpPayload)
        });

        const verifyJson: any = await verifyResp.json().catch(() => ({}));
        appLogger.log(
          'MSTOCK_API',
          `POST ${new URL(totpUrl).pathname}`,
          {
            apiType,
            clientCodeMasked: maskClientCode(clientCode),
            httpStatus: verifyResp.status,
            durationMs: Date.now() - verifyStartedAt,
            response: verifyJson
          },
          verifyResp.ok ? 'INFO' : 'WARN'
        );
        const verifyFalse =
          verifyJson?.status === false || verifyJson?.status === 'false' || verifyJson?.status === 'error';
        const verifiedToken =
          verifyJson?.data?.jwtToken || verifyJson?.data?.access_token || null;

        if (verifyResp.ok && !verifyFalse && verifiedToken) {
          session.accessToken = verifiedToken;
          session.authenticated = true;
          res.json({
            ok: true,
            authenticated: true,
            readOnlyMode: READ_ONLY_PAPER_TRADING,
            liveTradingBlocked: LIVE_TRADING_BLOCKED,
            sessionToken: sessionId,
            clientCodeMasked: maskClientCode(clientCode),
            apiType
          });
          return;
        }

        // Fall through to manual OTP prompt if TOTP failed or MStock requires SMS/email OTP
        res.status(200).json({
          ok: true,
          authenticated: false,
          requiresOtp: true,
          sessionToken: sessionId,
          message:
            verifyJson?.message ||
            'Login succeeded. Enter the 6-digit OTP sent to your registered mobile/email or current TOTP to complete session.',
          clientCodeMasked: maskClientCode(clientCode),
          apiType
        });
        return;
      }

      res.json({
        ok: true,
        authenticated: false,
        requiresOtp: true,
        sessionToken: sessionId,
        message: 'Credentials accepted. Enter your MStock OTP or TOTP code to activate live candles.',
        clientCodeMasked: maskClientCode(clientCode),
        apiType
      });
    } catch (err: any) {
      res.status(502).json({
        ok: false,
        error: `Failed to reach api.mstock.trade: ${err?.message || 'Network error'}`
      });
    }
  });

  // Step 2: Verify OTP or TOTP on pending session
  app.post('/api/mstock/verify-otp', async (req: Request, res: Response) => {
    try {
      const session = extractSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Pending session expired or not found.' });
        return;
      }

      const otpCode = normalizeToken(req.body?.otpCode);
      const mode = req.body?.mode === 'totp' ? 'totp' : 'otp';
      if (!otpCode) {
        res.status(400).json({ ok: false, error: 'Please enter the 6-digit OTP or TOTP code.' });
        return;
      }

      let endpoint =
        session.apiType === 'typeb'
          ? `${MSTOCK_BASE_URL}/openapi/typeb/session/token`
          : `${MSTOCK_BASE_URL}/openapi/typea/session/token`;

      let headers: Record<string, string> = {
        'X-Mirae-Version': '1',
        'X-PrivateKey': session.apiKey,
        'Content-Type': 'application/x-www-form-urlencoded'
      };

      let body: string;
      if (mode === 'totp') {
        endpoint =
          session.apiType === 'typeb'
            ? `${MSTOCK_BASE_URL}/openapi/typeb/session/verifytotp`
            : `${MSTOCK_BASE_URL}/openapi/typea/session/verifytotp`;
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(
          session.apiType === 'typeb'
            ? {
                api_key: session.apiKey,
                refreshToken: session.pendingRequestToken || undefined,
                totp: otpCode
              }
            : {
                api_key: session.apiKey,
                user_id: session.clientCode,
                totp: otpCode,
                refreshToken: session.pendingRequestToken || undefined
              }
        );
      } else if (session.apiType === 'typeb') {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify({
          refreshToken: session.pendingRequestToken || undefined,
          otp: otpCode
        });
      } else {
        const checksum = crypto
          .createHash('sha256')
          .update(`${session.apiKey}${otpCode}${session.apiKey}`)
          .digest('hex');
        body = new URLSearchParams({
          api_key: session.apiKey,
          request_token: otpCode,
          checksum
        }).toString();
      }

      assertReadOnlyMStockUrl(endpoint);
      const otpStartedAt = Date.now();
      const resp = await fetch(endpoint, { method: 'POST', headers, body });
      const json: any = await resp.json().catch(() => ({}));
      appLogger.log(
        'MSTOCK_API',
        `POST ${new URL(endpoint).pathname}`,
        {
          apiType: session.apiType,
          mode,
          clientCodeMasked: maskClientCode(session.clientCode),
          httpStatus: resp.status,
          durationMs: Date.now() - otpStartedAt,
          response: json
        },
        resp.ok ? 'INFO' : 'WARN'
      );
      const verifyFalse =
        json?.status === false || json?.status === 'false' || json?.status === 'error';
      const token = json?.data?.jwtToken || json?.data?.access_token || null;

      if (!resp.ok || verifyFalse || !token) {
        res.status(resp.ok ? 401 : resp.status || 401).json({
          ok: false,
          error: formatMStockError(json, `OTP/TOTP verification rejected by MStock (HTTP ${resp.status}).`),
          mstockDetails: json
        });
        return;
      }

      session.accessToken = token;
      session.authenticated = true;

      res.json({
        ok: true,
        authenticated: true,
        readOnlyMode: READ_ONLY_PAPER_TRADING,
        sessionToken: session.sessionId,
        clientCodeMasked: maskClientCode(session.clientCode),
        apiType: session.apiType
      });
    } catch (err: any) {
      res.status(502).json({
        ok: false,
        error: `MStock verification failed: ${err?.message || 'Network error'}`
      });
    }
  });

  app.post('/api/mstock/logout', (req: Request, res: Response) => {
    const auth = req.headers.authorization || '';
    if (auth.startsWith('Bearer ')) {
      sessions.delete(auth.slice(7).trim());
    }
    res.json({ ok: true });
  });

  // Live Nifty 50 Opening Gap Scanner (Read-Only Quote/OHLC)
  app.get('/api/mstock/nifty50-scan', requireAuthenticatedSession, async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    try {
      const ranked: Array<{
        rank: number;
        symbol: string;
        instrumentToken: string;
        open: number;
        high: number;
        low: number;
        prevClose: number;
        ltp: number;
        gapPct: number;
        intradayChangePct: number;
      }> = [];

      if (session.apiType === 'typea') {
        const params = new URLSearchParams();
        for (const sym of NIFTY_50_SYMBOLS) {
          params.append('i', `NSE:${sym}-EQ`);
        }
        const url = `${MSTOCK_BASE_URL}/openapi/typea/instruments/quote/ohlc?${params.toString()}`;
        const resp = await fetch(url, {
          method: 'GET',
          headers: buildMStockAuthHeaders(session)
        });
        const json: any = await resp.json().catch(() => ({}));
        if (!resp.ok || !json?.data) {
          res.status(resp.status || 502).json({
            ok: false,
            error: json?.message || `MStock Type-A OHLC quote failed (HTTP ${resp.status}).`,
            mstockDetails: json
          });
          return;
        }

        for (const sym of NIFTY_50_SYMBOLS) {
          const item = json.data[`NSE:${sym}-EQ`] || json.data[`NSE:${sym}`];
          if (!item || !item.ohlc) continue;
          const open = Number(item.ohlc.open || 0);
          const prevClose = Number(item.ohlc.close || 0);
          const ltp = Number(item.last_price || open);
          if (open <= 0 || prevClose <= 0) continue;
          const gapPct = Math.round(((open - prevClose) / prevClose) * 10000) / 100;
          const intradayChangePct = Math.round(((ltp - open) / open) * 10000) / 100;
          ranked.push({
            rank: 0,
            symbol: sym,
            instrumentToken: String(item.instrument_token || ''),
            open,
            high: Number(item.ohlc.high || open),
            low: Number(item.ohlc.low || open),
            prevClose,
            ltp,
            gapPct,
            intradayChangePct
          });
        }
      } else {
        // Type B: resolve NSE EQ tokens from scriptmaster and query quote OHLC in batches of 25
        const scrip = await getOrFetchScripMaster(session);
        const tokenToSym = new Map<string, string>();
        for (const sym of NIFTY_50_SYMBOLS) {
          const found =
            scrip.find(
              r =>
                r.exchange === 'NSE' &&
                r.instrumentType.toUpperCase() === 'EQ' &&
                (r.symbol === sym || r.name === `${sym}-EQ`)
            ) ||
            scrip.find(
              r => r.exchange === 'NSE' && (r.symbol === `${sym}-EQ` || r.symbol === sym || r.name === sym)
            );
          if (found?.token) tokenToSym.set(found.token, sym);
        }

        const tokens = Array.from(tokenToSym.keys());
        if (tokens.length === 0) {
          res.status(502).json({
            ok: false,
            error: 'Could not map Nifty 50 symbols from MStock Type-B ScriptMaster.'
          });
          return;
        }

        const allFetched: any[] = [];
        for (let i = 0; i < tokens.length; i += 25) {
          const batch = tokens.slice(i, i + 25);
          const quoteResp = await httpsJsonRequest(
            'POST',
            `${MSTOCK_BASE_URL}/openapi/typeb/instruments/quote`,
            buildMStockAuthHeaders(session),
            {
              mode: 'OHLC',
              exchangeTokens: { NSE: batch }
            }
          );
          const json: any = quoteResp.data;
          const qFalse = json?.status === false || json?.status === 'false' || json?.status === 'error';
          const fetched = json?.data?.fetched || json?.data;
          if (!quoteResp.ok || qFalse || !Array.isArray(fetched)) {
            const baseMsg = formatMStockError(json, `MStock Type-B Quote failed (HTTP ${quoteResp.status}).`);
            const hint =
              quoteResp.status === 401 || json?.errorcode === 'IA401'
                ? ' (Session unverified or expired — please Disconnect and reconnect with OTP/TOTP.)'
                : '';
            res.status(quoteResp.status === 401 ? 401 : quoteResp.status || 502).json({
              ok: false,
              error: `${baseMsg}${hint}`,
              mstockDetails: json
            });
            return;
          }
          allFetched.push(...fetched);
        }

        for (const item of allFetched) {
          const tok = String(item.symbolToken || item.instrument_token || '');
          const sym = tokenToSym.get(tok) || String(item.tradingSymbol || '').replace(/-EQ$/, '');
          const open = Number(item.open || item.ohlc?.open || 0);
          const prevClose = Number(item.close || item.ohlc?.close || 0);
          const ltp = Number(item.ltp || item.last_price || open);
          if (open <= 0 || prevClose <= 0) continue;
          ranked.push({
            rank: 0,
            symbol: sym,
            instrumentToken: tok,
            open,
            high: Number(item.high || item.ohlc?.high || open),
            low: Number(item.low || item.ohlc?.low || open),
            prevClose,
            ltp,
            gapPct: Math.round(((open - prevClose) / prevClose) * 10000) / 100,
            intradayChangePct: Math.round(((ltp - open) / open) * 10000) / 100
          });
        }
      }

      ranked.sort((a, b) => b.gapPct - a.gapPct);
      ranked.forEach((item, idx) => {
        item.rank = idx + 1;
      });

      res.json({
        ok: true,
        timestamp: new Date().toISOString(),
        readOnlyMode: READ_ONLY_PAPER_TRADING,
        totalScanned: ranked.length,
        ranked
      });
    } catch (err: any) {
      res.status(502).json({
        ok: false,
        error: `Live Nifty 50 scan error: ${err?.message || 'Failed'}`
      });
    }
  });

  // Live 1-Minute Candles + ATM PE Quote for a specific Stock (Read-Only)
  app.get('/api/mstock/live-candles', requireAuthenticatedSession, async (req: Request, res: Response) => {
    const session: MStockSession = (req as any).mstockSession;
    const symbol = String(req.query.symbol || '').trim().toUpperCase().replace(/[^A-Z0-9&-]/g, '');
    const spotPriceHint = Number(req.query.spotPrice || 0);
    let spotToken = String(req.query.spotToken || '').trim().replace(/[^0-9]/g, '');

    if (!symbol) {
      res.status(400).json({ ok: false, error: 'Stock symbol query parameter is required.' });
      return;
    }

    try {
      const scrip = await getOrFetchScripMaster(session);

      if (!spotToken) {
        const spotRec = scrip.find(
          r => r.exchange === 'NSE' && (r.symbol === `${symbol}-EQ` || r.symbol === symbol || r.name === symbol)
        );
        if (spotRec) spotToken = spotRec.token;
      }

      if (!spotToken) {
        res.status(404).json({
          ok: false,
          error: `Instrument token for NSE:${symbol} not found in MStock ScriptMaster.`
        });
        return;
      }

      // Find nearest ATM Put Option (PE) in NFO scriptmaster (handles Type A & Type B symbol/name layouts)
      const peCandidates = scrip.filter(r => {
        if (r.exchange !== 'NFO') return false;
        const symUp = r.symbol.toUpperCase();
        const nameUp = r.name.toUpperCase();
        const isPe = symUp.endsWith('PE') || nameUp.endsWith('PE');
        const matchesUnderlying =
          nameUp === symbol ||
          symUp === symbol ||
          (nameUp.startsWith(symbol) && r.instrumentType.toUpperCase().startsWith('OPT'));
        return isPe && matchesUnderlying && r.strike > 0;
      });

      let nearestPe: ScripRecord | null = null;
      if (peCandidates.length > 0 && spotPriceHint > 0) {
        const todayStartMs = Date.now() - 24 * 60 * 60 * 1000;
        const uniqueExpiries = Array.from(new Set(peCandidates.map(c => c.expiry).filter(Boolean)))
          .map(exp => ({ exp, ts: Date.parse(exp) || Number.MAX_SAFE_INTEGER }))
          .filter(x => x.ts >= todayStartMs || x.ts === Number.MAX_SAFE_INTEGER)
          .sort((a, b) => a.ts - b.ts);
        const nearestExpiry = uniqueExpiries[0]?.exp || peCandidates[0].expiry;
        const expiryPool = peCandidates.filter(c => c.expiry === nearestExpiry);
        nearestPe = expiryPool.reduce((best, cur) =>
          Math.abs(cur.strike - spotPriceHint) < Math.abs(best.strike - spotPriceHint) ? cur : best
        );
      } else if (peCandidates.length > 0) {
        nearestPe = peCandidates[0];
      }

      // Fetch 1-minute intraday candles for Spot & ATM PE
      const fetchIntradayCandles = async (exchange: string, token: string) => {
        if (session.apiType === 'typea') {
          const url = `${MSTOCK_BASE_URL}/openapi/typea/instruments/intraday/${exchange}/${token}/minute`;
          const resp = await fetch(url, { method: 'GET', headers: buildMStockAuthHeaders(session) });
          const json: any = await resp.json().catch(() => ({}));
          if (!resp.ok) throw new Error(json?.message || `Intraday HTTP ${resp.status}`);
          const rawList = Array.isArray(json?.data?.candles)
            ? json.data.candles
            : Array.isArray(json?.data)
            ? json.data
            : [];
          return rawList.map((c: any[]) => ({
            time: String(c[0]),
            open: Number(c[1]),
            high: Number(c[2]),
            low: Number(c[3]),
            close: Number(c[4]),
            volume: Number(c[5] || 0)
          }));
        } else {
          const now = new Date();
          const istOffsetMs = 5.5 * 60 * 60 * 1000;
          const istNow = new Date(now.getTime() + istOffsetMs);
          const datePart = istNow.toISOString().split('T')[0];
          const [yyyy, mm, dd] = datePart.split('-');
          const ddMmYyyy = `${dd}-${mm}-${yyyy}`;

          // Try Type B intraday POST first, fallback to Type B historical POST (DD-MM-YYYY then YYYY-MM-DD HH:MM)
          let json: any = null;
          const intradayUrl = `${MSTOCK_BASE_URL}/openapi/typeb/instruments/intraday`;
          const intradayResp = await httpsJsonRequest('POST', intradayUrl, buildMStockAuthHeaders(session), {
            exchange,
            symboltoken: token,
            interval: 'ONE_MINUTE'
          }).catch(() => null);

          if (intradayResp?.ok && (Array.isArray(intradayResp.data?.data?.candles) || Array.isArray(intradayResp.data?.data))) {
            json = intradayResp.data;
          } else {
            const histUrl = `${MSTOCK_BASE_URL}/openapi/typeb/instruments/historical`;
            const histResp = await httpsJsonRequest('POST', histUrl, buildMStockAuthHeaders(session), {
              exchange,
              symboltoken: token,
              interval: 'ONE_MINUTE',
              fromdate: ddMmYyyy,
              todate: ddMmYyyy
            });
            json = histResp.data;
            if (!histResp.ok || (!Array.isArray(json?.data?.candles) && !Array.isArray(json?.data))) {
              const histResp2 = await httpsJsonRequest('POST', histUrl, buildMStockAuthHeaders(session), {
                exchange,
                symboltoken: token,
                interval: 'ONE_MINUTE',
                fromdate: `${datePart} 09:15`,
                todate: `${datePart} 15:30`
              });
              if (histResp2.ok) {
                json = histResp2.data;
              } else if (!histResp.ok) {
                throw new Error(formatMStockError(json, `Historical HTTP ${histResp.status}`));
              }
            }
          }

          const rawList = Array.isArray(json?.data?.candles)
            ? json.data.candles
            : Array.isArray(json?.data)
            ? json.data
            : [];
          return rawList.map((c: any[]) => ({
            time: String(c[0]),
            open: Number(c[1]),
            high: Number(c[2]),
            low: Number(c[3]),
            close: Number(c[4]),
            volume: Number(c[5] || 0)
          }));
        }
      };

      const spotCandles = await fetchIntradayCandles('NSE', spotToken);
      let peCandles: Array<{ time: string; open: number; high: number; low: number; close: number; volume: number }> = [];
      let peQuoteLtp: number | null = null;

      if (nearestPe?.token) {
        try {
          peCandles = await fetchIntradayCandles('NFO', nearestPe.token);
          if (peCandles.length > 0) {
            peQuoteLtp = peCandles[peCandles.length - 1].close;
          }
        } catch {
          // If NFO intraday chart unavailable, attempt quote/ltp
          if (session.apiType === 'typeb') {
            const qResp = await httpsJsonRequest(
              'POST',
              `${MSTOCK_BASE_URL}/openapi/typeb/instruments/quote`,
              buildMStockAuthHeaders(session),
              { mode: 'LTP', exchangeTokens: { NFO: [nearestPe.token] } }
            ).catch(() => null);
            const fetched = qResp?.data?.data?.fetched || [];
            if (Array.isArray(fetched) && fetched[0]) {
              peQuoteLtp = Number(fetched[0].ltp || fetched[0].last_price || 0) || null;
            }
          } else {
            const qResp = await fetch(
              `${MSTOCK_BASE_URL}/openapi/typea/instruments/quote/ltp?i=NFO:${encodeURIComponent(nearestPe.symbol)}`,
              { method: 'GET', headers: buildMStockAuthHeaders(session) }
            );
            const qJson: any = await qResp.json().catch(() => ({}));
            const key = `NFO:${nearestPe.symbol}`;
            if (qJson?.data?.[key]?.last_price) {
              peQuoteLtp = Number(qJson.data[key].last_price);
            }
          }
        }
      }

      res.json({
        ok: true,
        readOnlyMode: READ_ONLY_PAPER_TRADING,
        symbol,
        spotToken,
        spotCandles,
        peContract: nearestPe
          ? {
              symbol: nearestPe.name.toUpperCase().endsWith('PE') ? nearestPe.name : nearestPe.symbol,
              token: nearestPe.token,
              strike: nearestPe.strike,
              expiry: nearestPe.expiry,
              lotSize: nearestPe.lotSize,
              ltp: peQuoteLtp
            }
          : null,
        peCandles
      });
    } catch (err: any) {
      res.status(502).json({
        ok: false,
        error: `Live candles fetch failed: ${err?.message || 'Error'}`
      });
    }
  });

  // Mount Vite middleware in dev OR serve built dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    const loggerCfg = appLogger.getConfig();
    appLogger.log('SYSTEM', 'SERVER_STARTED', {
      port,
      logFilePath: loggerCfg.logFilePath,
      maxFileSizeMb: loggerCfg.maxFileSizeMb,
      liveTradingBlocked: LIVE_TRADING_BLOCKED
    });
    console.log(`Server listening on http://0.0.0.0:${port} (Read-Only Paper Trading MStock Proxy, logs: ${loggerCfg.logFilePath})`);
  });
}

createServer().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
