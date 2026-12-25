export interface ErrorDiagnosticCause {
  name?: string;
  message: string;
  code?: string | number;
  syscall?: string;
  hostname?: string;
  address?: string;
  port?: number;
}

const SENSITIVE_VALUE_PATTERNS = [
  /\b(Bearer\s+)[^\s,;]+/gi,
  /\b((?:access[_-]?token|refresh[_-]?token|authorization|password|passwd|secret|api[_-]?key)\s*[=:]\s*)["']?[^\s,;"']+/gi
];

function safeErrorText(value: unknown): string {
  let text = String(value ?? 'Unknown error');
  for (const pattern of SENSITIVE_VALUE_PATTERNS) {
    text = text.replace(pattern, '$1[REDACTED]');
  }
  return text.length > 800 ? `${text.slice(0, 800)}... [truncated]` : text;
}

function readCause(value: unknown): ErrorDiagnosticCause {
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : null;
  const message = record?.message ?? value;
  const code = record?.code;
  const port = record?.port;
  return {
    ...(typeof record?.name === 'string' ? { name: safeErrorText(record.name) } : {}),
    message: safeErrorText(message),
    ...(typeof code === 'string' || typeof code === 'number' ? { code } : {}),
    ...(typeof record?.syscall === 'string' ? { syscall: safeErrorText(record.syscall) } : {}),
    ...(typeof record?.hostname === 'string' ? { hostname: safeErrorText(record.hostname) } : {}),
    ...(typeof record?.address === 'string' ? { address: safeErrorText(record.address) } : {}),
    ...(typeof port === 'number' ? { port } : {})
  };
}

export function getErrorDiagnostics(error: unknown): {
  errorName?: string;
  errorMessage: string;
  errorCode?: string | number;
  errorCauses?: ErrorDiagnosticCause[];
} {
  const causes: ErrorDiagnosticCause[] = [];
  let current = error;
  for (let depth = 0; current && depth < 4; depth += 1) {
    const cause = readCause(current);
    causes.push(cause);
    const record = current && typeof current === 'object' ? current as Record<string, unknown> : null;
    current = record?.cause;
  }

  const primary = causes[0] || readCause(error);
  return {
    ...(primary.name ? { errorName: primary.name } : {}),
    errorMessage: primary.message,
    ...(primary.code !== undefined ? { errorCode: primary.code } : {}),
    ...(causes.length > 1 ? { errorCauses: causes.slice(1) } : {})
  };
}