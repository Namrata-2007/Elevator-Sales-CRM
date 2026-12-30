import React from 'react';
import { Clock } from 'lucide-react';
import { composeTime12h, parseTime12h } from '../../lib/dateTime.ts';

interface IstTimePickerProps {
  value?: string | null;
  onChange: (formatted12h: string) => void;
  defaultValue?: string;
  disabled?: boolean;
  compact?: boolean;
  id?: string;
  ariaLabel?: string;
}

const HOURS = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));
const BASE_MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'));

/**
 * Consistent cross-browser 12-hour time selector (HH:MM AM/PM IST).
 * Emits normalized strings such as "11:30 AM" or "04:15 PM".
 */
export const IstTimePicker: React.FC<IstTimePickerProps> = ({
  value,
  onChange,
  defaultValue = '10:00 AM',
  disabled = false,
  compact = false,
  id,
  ariaLabel = 'Select time in IST',
}) => {
  const parsed = parseTime12h(value, defaultValue);
  const minuteOptions = BASE_MINUTES.includes(parsed.minute)
    ? BASE_MINUTES
    : [...BASE_MINUTES, parsed.minute].sort();

  const selectClass = compact
    ? 'bg-transparent text-xs font-semibold text-slate-800 focus:outline-none cursor-pointer disabled:cursor-not-allowed'
    : 'bg-transparent text-xs font-semibold text-slate-800 focus:outline-none cursor-pointer disabled:cursor-not-allowed';

  return (
    <div
      id={id}
      role="group"
      aria-label={ariaLabel}
      className={`flex items-center gap-1 border border-slate-300 rounded-xl bg-white focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/15 ${
        compact ? 'px-2 py-1.5 rounded-lg' : 'px-2.5 py-2'
      } ${disabled ? 'opacity-60 bg-slate-100' : ''}`}
    >
      <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0 mr-0.5" />
      <select
        aria-label="Hour"
        disabled={disabled}
        value={parsed.hour}
        onChange={(e) => onChange(composeTime12h(e.target.value, parsed.minute, parsed.period))}
        className={selectClass}
      >
        {HOURS.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
      <span className="text-slate-400 font-bold text-xs">:</span>
      <select
        aria-label="Minute"
        disabled={disabled}
        value={parsed.minute}
        onChange={(e) => onChange(composeTime12h(parsed.hour, e.target.value, parsed.period))}
        className={selectClass}
      >
        {minuteOptions.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
      <select
        aria-label="AM or PM"
        disabled={disabled}
        value={parsed.period}
        onChange={(e) =>
          onChange(composeTime12h(parsed.hour, parsed.minute, e.target.value as 'AM' | 'PM'))
        }
        className={`${selectClass} ml-0.5 pl-1 border-l border-slate-200 text-blue-700`}
      >
        <option value="AM">AM</option>
        <option value="PM">PM</option>
      </select>
      <span className="hidden sm:inline text-[10px] font-semibold text-slate-400 ml-auto pl-1">
        IST
      </span>
    </div>
  );
};
