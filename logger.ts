import fs from 'fs';
import path from 'path';

export interface LogEntry {
  timestamp: string;
  istTime: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  category: string;
  action: string;
  details?: unknown;
}

export interface LoggerConfigSnapshot {
  logFilePath: string;
  maxFileSizeMb: number;
  currentFileSizeBytes: number;
  envConfigured: boolean;
  platform: NodeJS.Platform;
}

const CONFIG_PERSIST_PATH = path.resolve(process.cwd(), '.logger-config.json');
const DEFAULT_LOG_FILE = path.resolve(process.cwd(), 'logs', 'mstock-app.log');
const ALLOWED_EXTENSIONS = new Set(['.log', '.txt', '.jsonl', '.ndjson']);
const SENSITIVE_KEY_RE =
  /password|passwd|apikey|api_key|secret|totp|token|jwt|authorization|privatekey|x-privatekey|checksum|cookie/i;

function formatIstTimestamp(date = new Date()): string {
  const ist = new Date(date.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().replace('T', ' ').slice(0, 23) + ' IST';
}

export function sanitizeForLog(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    if (value.length > 800) {
      return `${value.slice(0, 800)}... [truncated ${value.length} chars]`;
    }
    return value;
  }
  if (depth >= 5) return '[MaxDepth]';

  if (Array.isArray(value)) {
    if (value.length > 15) {
      return {
        __count: value.length,
        sample: value.slice(0, 5).map(item => sanitizeForLog(item, depth + 1))
      };
    }
    return value.map(item => sanitizeForLog(item, depth + 1));
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = v ? '[REDACTED]' : '';
      } else {
        out[k] = sanitizeForLog(v, depth + 1);
      }
    }
    return out;
  }

  return String(value);
}

function isDisallowedSystemPath(resolvedPath: string): boolean {
  const norm = resolvedPath.replace(/\\/g, '/').toLowerCase();
  const blockedPrefixes = [
    '/etc/',
    '/usr/',
    '/bin/',
    '/sbin/',
    '/boot/',
    '/sys/',
    '/proc/',
    'c:/windows/',
    'c:/program files/',
    'c:/program files (x86)/'
  ];
  return blockedPrefixes.some(p => norm.startsWith(p));
}

export function validateAndResolveLogPath(rawInput: string): { ok: true; resolvedPath: string } | { ok: false; error: string } {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Log file path cannot be empty.' };
  }
  if (trimmed.includes('\0')) {
    return { ok: false, error: 'Invalid characters in log file path.' };
  }

  // Reject Windows drive path when running inside a Linux host
  if (process.platform !== 'win32' && /^[A-Za-z]:[\\/]/.test(trimmed)) {
    return {
      ok: false,
      error: `Path "${trimmed}" is a Windows drive path, but the server is running on ${process.platform}. Use a local path like /tmp/mstock-logs/app.log here, or set APP_LOG_PATH=${trimmed} in .env when running locally on Windows.`
    };
  }

  const segments = trimmed.split(/[\\/]+/);
  if (segments.includes('..')) {
    return { ok: false, error: 'Parent directory traversal ("..") is not allowed in log file path.' };
  }

  let candidate = trimmed;
  const endsWithSep = trimmed.endsWith('/') || trimmed.endsWith('\\');
  const existingIsDir = fs.existsSync(trimmed) && fs.statSync(trimmed).isDirectory();
  if (endsWithSep || existingIsDir || !path.extname(trimmed)) {
    candidate = path.join(trimmed, 'mstock-app.log');
  }

  const ext = path.extname(candidate).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      error: `Log file must end in .log, .txt, .jsonl, or .ndjson (got "${ext || 'none'}").`
    };
  }

  const resolved = path.resolve(candidate);
  if (isDisallowedSystemPath(resolved)) {
    return { ok: false, error: 'Writing logs into OS system directories is not permitted.' };
  }

  return { ok: true, resolvedPath: resolved };
}

class AppLogger {
  private logFilePath: string = DEFAULT_LOG_FILE;
  private maxFileSizeMb: number = 10;
  private envConfigured = false;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor() {
    this.initConfig();
  }

  public reloadFromEnv() {
    this.initConfig();
  }

  private initConfig() {
    const envMax = Number(
      process.env.APP_LOG_MAX_MB ||
        process.env.LOG_MAX_SIZE_MB ||
        process.env.LOG_MAX_MB ||
        process.env.VITE_APP_LOG_MAX_MB ||
        ''
    );
    if (Number.isFinite(envMax) && envMax >= 1 && envMax <= 500) {
      this.maxFileSizeMb = Math.round(envMax);
    }

    const envPath =
      process.env.APP_LOG_PATH ||
      process.env.LOG_FILE_PATH ||
      process.env.LOG_PATH ||
      process.env.LOG_DIR ||
      process.env.VITE_APP_LOG_PATH ||
      '';

    if (envPath.trim()) {
      const check = validateAndResolveLogPath(envPath);
      if (check.ok && this.ensureDirWritable(check.resolvedPath)) {
        this.logFilePath = check.resolvedPath;
        this.envConfigured = true;
        return;
      }
    }

    if (fs.existsSync(CONFIG_PERSIST_PATH)) {
      try {
        const saved = JSON.parse(fs.readFileSync(CONFIG_PERSIST_PATH, 'utf-8'));
        if (typeof saved?.maxFileSizeMb === 'number' && saved.maxFileSizeMb >= 1 && saved.maxFileSizeMb <= 500) {
          this.maxFileSizeMb = Math.round(saved.maxFileSizeMb);
        }
        if (typeof saved?.logFilePath === 'string') {
          const check = validateAndResolveLogPath(saved.logFilePath);
          if (check.ok && this.ensureDirWritable(check.resolvedPath)) {
            this.logFilePath = check.resolvedPath;
            return;
          }
        }
      } catch {
        // Ignore malformed persisted config and use default
      }
    }

    this.ensureDirWritable(this.logFilePath);
  }

  private ensureDirWritable(targetFile: string): boolean {
    try {
      const dir = path.dirname(targetFile);
      fs.mkdirSync(dir, { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }

  private rotateIfNeeded(targetFile: string) {
    try {
      if (!fs.existsSync(targetFile)) return;
      const stats = fs.statSync(targetFile);
      const maxBytes = this.maxFileSizeMb * 1024 * 1024;
      if (stats.size >= maxBytes) {
        const backupFile = `${targetFile}.1`;
        if (fs.existsSync(backupFile)) {
          fs.unlinkSync(backupFile);
        }
        fs.renameSync(targetFile, backupFile);
      }
    } catch {
      // Non-fatal rotation error
    }
  }

  public log(
    category: string,
    action: string,
    details?: unknown,
    level: 'INFO' | 'WARN' | 'ERROR' = 'INFO'
  ) {
    const now = new Date();
    const entry: LogEntry = {
      timestamp: now.toISOString(),
      istTime: formatIstTimestamp(now),
      level,
      category,
      action,
      ...(details !== undefined ? { details: sanitizeForLog(details) } : {})
    };
    const line = JSON.stringify(entry) + '\n';
    const target = this.logFilePath;

    this.writeQueue = this.writeQueue
      .then(async () => {
        await fs.promises.mkdir(path.dirname(target), { recursive: true });
        this.rotateIfNeeded(target);
        await fs.promises.appendFile(target, line, 'utf-8');
      })
      .catch(() => {
        // Avoid crashing server on transient disk errors
      });
  }

  public setConfig(newPathInput: string, maxFileSizeMb?: number): { ok: true; config: LoggerConfigSnapshot } | { ok: false; error: string } {
    const check = validateAndResolveLogPath(newPathInput);
    if (check.ok === false) {
      return { ok: false, error: check.error };
    }

    if (!this.ensureDirWritable(check.resolvedPath)) {
      return {
        ok: false,
        error: `Directory for "${check.resolvedPath}" is not writable or does not exist on this host.`
      };
    }

    const oldPath = this.logFilePath;
    const nextMax =
      typeof maxFileSizeMb === 'number' && Number.isFinite(maxFileSizeMb)
        ? Math.min(500, Math.max(1, Math.round(maxFileSizeMb)))
        : this.maxFileSizeMb;

    this.logFilePath = check.resolvedPath;
    this.maxFileSizeMb = nextMax;

    try {
      fs.writeFileSync(
        CONFIG_PERSIST_PATH,
        JSON.stringify({ logFilePath: this.logFilePath, maxFileSizeMb: this.maxFileSizeMb }, null, 2),
        'utf-8'
      );
    } catch {
      // Non-fatal if config file cannot persist
    }

    this.log('CONFIG', 'LOG_PATH_UPDATED', {
      previousLogFilePath: oldPath,
      newLogFilePath: this.logFilePath,
      maxFileSizeMb: this.maxFileSizeMb
    });

    return { ok: true, config: this.getConfig() };
  }

  public getConfig(): LoggerConfigSnapshot {
    let currentFileSizeBytes = 0;
    try {
      if (fs.existsSync(this.logFilePath)) {
        currentFileSizeBytes = fs.statSync(this.logFilePath).size;
      }
    } catch {
      currentFileSizeBytes = 0;
    }

    return {
      logFilePath: this.logFilePath,
      maxFileSizeMb: this.maxFileSizeMb,
      currentFileSizeBytes,
      envConfigured: this.envConfigured,
      platform: process.platform
    };
  }
}

export const appLogger = new AppLogger();
