const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

interface DateParts {
  year: number;
  month: number;
  day: number;
}

function validDateParts(year: number, month: number, day: number): DateParts | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    !Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day) ||
    date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day
  ) return null;
  return { year, month, day };
}

function parseDateParts(value: unknown): DateParts | null {
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) return null;
    return validDateParts(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
  }
  if (typeof value !== 'string') return null;

  const text = value.trim().toUpperCase();
  let match = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/);
  if (match) return validDateParts(Number(match[1]), Number(match[2]), Number(match[3]));

  match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:$|,|\s)/);
  if (match) return validDateParts(Number(match[3]), Number(match[1]), Number(match[2]));

  match = text.match(/^(\d{1,2})-?([A-Z]{3})-?(\d{2}|\d{4})$/);
  if (!match) return null;
  const month = MONTHS.indexOf(match[2]) + 1;
  const yearValue = Number(match[3]);
  const year = match[3].length === 2 ? 2000 + yearValue : yearValue;
  return validDateParts(year, month, Number(match[1]));
}

function formatParts(parts: DateParts): string {
  return `${String(parts.day).padStart(2, '0')}-${MONTHS[parts.month - 1]}-${String(parts.year).slice(-2)}`;
}

export function formatOracleDateDisplay(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  const parts = parseDateParts(value);
  return parts ? formatParts(parts) : String(value);
}

export function formatOracleDateTimeDisplay(value: unknown): string {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    const time = [value.getUTCHours(), value.getUTCMinutes(), value.getUTCSeconds()]
      .map(part => String(part).padStart(2, '0'))
      .join(':');
    return `${formatOracleDateDisplay(value)} ${time}`;
  }
  if (typeof value === 'string') {
    const match = value.trim().match(/^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2}(?::\d{2})?)/);
    if (match) return `${formatOracleDateDisplay(match[1])} ${match[2]}`;
  }
  return formatOracleDateDisplay(value);
}

export function formatOracleMonthDisplay(value: string): string {
  const match = value.trim().match(/^(\d{4})-(\d{2})$/);
  if (!match) return value;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return value;
  return `${MONTHS[month - 1]}-${match[1].slice(-2)}`;
}