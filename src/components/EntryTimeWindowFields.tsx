import { isValidEntryTimeWindow, MARKET_ENTRY_END_MAX, MARKET_ENTRY_START_MIN } from '../utils/entryTimeWindow';

interface EntryTimeWindowFieldsProps {
  idPrefix: string;
  startTime: string;
  endTime: string;
  onStartTimeChange: (value: string) => void;
  onEndTimeChange: (value: string) => void;
  disabled?: boolean;
}

export default function EntryTimeWindowFields({
  idPrefix,
  startTime,
  endTime,
  onStartTimeChange,
  onEndTimeChange,
  disabled = false
}: EntryTimeWindowFieldsProps) {
  const isValid = isValidEntryTimeWindow(startTime, endTime);

  return (
    <section className="bg-slate-950/70 p-4 rounded-2xl border border-slate-800 space-y-3">
      <div>
        <h4 className="text-xs font-semibold text-slate-200">Entry window (IST)</h4>
        <p className="text-[11px] text-slate-400 mt-1">
          One window per run. Entries are allowed from Start up to (but not including) End; End is also the hard exit. A profit target or shorter hold may exit earlier.
        </p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1">
          <label htmlFor={`${idPrefix}-start`} className="text-[11px] font-medium text-slate-400">Start time</label>
          <input
            id={`${idPrefix}-start`}
            type="time"
            min={MARKET_ENTRY_START_MIN}
            max={MARKET_ENTRY_END_MAX}
            step={60}
            value={startTime}
            disabled={disabled}
            onChange={event => onStartTimeChange(event.target.value)}
            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 disabled:opacity-50"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor={`${idPrefix}-end`} className="text-[11px] font-medium text-slate-400">End time / hard exit</label>
          <input
            id={`${idPrefix}-end`}
            type="time"
            min={MARKET_ENTRY_START_MIN}
            max={MARKET_ENTRY_END_MAX}
            step={60}
            value={endTime}
            disabled={disabled}
            onChange={event => onEndTimeChange(event.target.value)}
            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 disabled:opacity-50"
          />
        </div>
      </div>
      {!isValid && (
        <p role="alert" className="text-[11px] text-rose-300">
          Choose a valid window between {MARKET_ENTRY_START_MIN} and {MARKET_ENTRY_END_MAX} IST, with End later than Start.
        </p>
      )}
    </section>
  );
}