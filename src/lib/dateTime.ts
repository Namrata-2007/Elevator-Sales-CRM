/**
 * Shared India Standard Time (Asia/Kolkata / IST) date and time utilities.
 * Uses Intl.DateTimeFormat with an explicit timeZone so formatting and "today"
 * boundaries stay consistent on UTC cloud servers (e.g., Render) and any client browser.
 */

export const IST_TIMEZONE = 'Asia/Kolkata';

const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

const istDatePartsFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: IST_TIMEZONE,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

const istDateTimePartsFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: IST_TIMEZONE,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

const istDateTimeSecondsPartsFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: IST_TIMEZONE,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
});

const istTimePartsFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: IST_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

const istIsoDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: IST_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function getPart(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string {
  return parts.find((p) => p.type === type)?.value ?? '';
}

function parseInputDate(value?: string | Date | null): Date | null {
  if (!value) return null;
  if (value instanceof Date) {
    return isNaN(value.getTime()) ? null : value;
  }
  const trimmed = String(value).trim();
  if (!trimmed) return null;

  // Treat bare YYYY-MM-DD dates as noon IST so they never shift day across timezones
  const dateOnly = trimmed.match(DATE_ONLY_REGEX);
  if (dateOnly) {
    const d = new Date(`${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}T12:00:00+05:30`);
    return isNaN(d.getTime()) ? null : d;
  }

  const d = new Date(trimmed);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Formats a date or ISO timestamp as "DD MMM YYYY" in IST (e.g., "30 Dec 2026").
 */
export function formatIstDate(value?: string | Date | null): string {
  const d = parseInputDate(value);
  if (!d) return value ? String(value) : '—';
  const parts = istDatePartsFormatter.formatToParts(d);
  const day = getPart(parts, 'day');
  const month = getPart(parts, 'month');
  const year = getPart(parts, 'year');
  return `${day} ${month} ${year}`;
}

/**
 * Formats a timestamp as "hh:mm A IST" (e.g., "01:00 PM IST").
 */
export function formatIstTime(value?: string | Date | null): string {
  const d = parseInputDate(value);
  if (!d) return value ? String(value) : '—';
  const parts = istTimePartsFormatter.formatToParts(d);
  const hour = getPart(parts, 'hour');
  const minute = getPart(parts, 'minute');
  const period = getPart(parts, 'dayPeriod').toUpperCase() || 'AM';
  return `${hour}:${minute} ${period} IST`;
}

/**
 * Formats a timestamp as "DD MMM YYYY, hh:mm A IST" (e.g., "30 Dec 2026, 01:00 PM IST").
 */
export function formatIstDateTime(value?: string | Date | null): string {
  const d = parseInputDate(value);
  if (!d) return value ? String(value) : '—';
  const parts = istDateTimePartsFormatter.formatToParts(d);
  const day = getPart(parts, 'day');
  const month = getPart(parts, 'month');
  const year = getPart(parts, 'year');
  const hour = getPart(parts, 'hour');
  const minute = getPart(parts, 'minute');
  const period = getPart(parts, 'dayPeriod').toUpperCase() || 'AM';
  return `${day} ${month} ${year}, ${hour}:${minute} ${period} IST`;
}

/**
 * Formats a timestamp as "DD MMM YYYY, hh:mm A" in IST (e.g., "30 Dec 2026, 01:08 PM").
 */
export function formatIstDateTimeShort(value?: string | Date | null): string {
  const d = parseInputDate(value);
  if (!d) return value ? String(value) : '—';
  const parts = istDateTimePartsFormatter.formatToParts(d);
  const day = getPart(parts, 'day');
  const month = getPart(parts, 'month');
  const year = getPart(parts, 'year');
  const hour = getPart(parts, 'hour');
  const minute = getPart(parts, 'minute');
  const period = getPart(parts, 'dayPeriod').toUpperCase() || 'AM';
  return `${day} ${month} ${year}, ${hour}:${minute} ${period}`;
}

/**
 * Formats a timestamp as "DD MMM YYYY at hh:mm A IST" (e.g., "30 Dec 2026 at 01:08 PM IST").
 */
export function formatIstDateTimeAt(value?: string | Date | null): string {
  const d = parseInputDate(value);
  if (!d) return value ? String(value) : '—';
  const parts = istDateTimePartsFormatter.formatToParts(d);
  const day = getPart(parts, 'day');
  const month = getPart(parts, 'month');
  const year = getPart(parts, 'year');
  const hour = getPart(parts, 'hour');
  const minute = getPart(parts, 'minute');
  const period = getPart(parts, 'dayPeriod').toUpperCase() || 'AM';
  return `${day} ${month} ${year} at ${hour}:${minute} ${period} IST`;
}

/**
 * Formats a timestamp as "DD MMM YYYY, hh:mm:ss A IST" (e.g., "30 Dec 2026, 01:00:45 PM IST").
 */
export function formatIstDateTimeWithSeconds(value?: string | Date | null): string {
  const d = parseInputDate(value);
  if (!d) return value ? String(value) : '—';
  const parts = istDateTimeSecondsPartsFormatter.formatToParts(d);
  const day = getPart(parts, 'day');
  const month = getPart(parts, 'month');
  const year = getPart(parts, 'year');
  const hour = getPart(parts, 'hour');
  const minute = getPart(parts, 'minute');
  const second = getPart(parts, 'second');
  const period = getPart(parts, 'dayPeriod').toUpperCase() || 'AM';
  return `${day} ${month} ${year}, ${hour}:${minute}:${second} ${period} IST`;
}

/**
 * Returns today's calendar date in IST as "YYYY-MM-DD".
 */
export function getIstTodayIso(now: Date = new Date()): string {
  const parts = istIsoDateFormatter.formatToParts(now);
  const y = getPart(parts, 'year');
  const m = getPart(parts, 'month');
  const d = getPart(parts, 'day');
  return `${y}-${m}-${d}`;
}

/**
 * Returns a Date representing 00:00:00.000 IST for the given YYYY-MM-DD (defaults to today IST).
 */
export function getIstDayStart(isoDate?: string): Date {
  const target = isoDate && DATE_ONLY_REGEX.test(isoDate) ? isoDate : getIstTodayIso();
  return new Date(`${target}T00:00:00.000+05:30`);
}

/**
 * Returns true if the given timestamp falls on the specified YYYY-MM-DD calendar date in IST.
 */
export function isSameIstDate(value: string | Date | null | undefined, targetIsoDate: string): boolean {
  const d = parseInputDate(value);
  if (!d || !targetIsoDate) return false;
  return getIstTodayIso(d) === targetIsoDate;
}

export interface ParsedTime12h {
  hour: string; // '01'..'12'
  minute: string; // '00'..'59'
  period: 'AM' | 'PM';
}

/**
 * Parses 12-hour strings ("11:30 AM", "2:5 pm") or 24-hour strings ("14:30") into HH/MM/AM|PM.
 */
export function parseTime12h(raw?: string | null, fallback: string = '10:00 AM'): ParsedTime12h {
  const candidate = (raw || fallback).trim();

  // Match 12-hour format like "11:30 AM" or "2:05pm"
  const match12 = candidate.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (match12) {
    let h = parseInt(match12[1], 10);
    const m = Math.min(59, Math.max(0, parseInt(match12[2], 10)));
    const period = match12[3].toUpperCase() === 'PM' ? 'PM' : 'AM';
    if (h === 0) h = 12;
    if (h > 12) h = ((h - 1) % 12) + 1;
    return {
      hour: String(h).padStart(2, '0'),
      minute: String(m).padStart(2, '0'),
      period,
    };
  }

  // Match 24-hour format like "14:30" or "09:15"
  const match24 = candidate.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (match24) {
    const h24 = Math.min(23, Math.max(0, parseInt(match24[1], 10)));
    const m = Math.min(59, Math.max(0, parseInt(match24[2], 10)));
    const period: 'AM' | 'PM' = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return {
      hour: String(h12).padStart(2, '0'),
      minute: String(m).padStart(2, '0'),
      period,
    };
  }

  if (candidate !== fallback) {
    return parseTime12h(fallback, '10:00 AM');
  }
  return { hour: '10', minute: '00', period: 'AM' };
}

export function composeTime12h(hour: string, minute: string, period: 'AM' | 'PM'): string {
  const hNum = Math.min(12, Math.max(1, parseInt(hour, 10) || 10));
  const mNum = Math.min(59, Math.max(0, parseInt(minute, 10) || 0));
  return `${String(hNum).padStart(2, '0')}:${String(mNum).padStart(2, '0')} ${period}`;
}

export function formatTime12hLabel(raw?: string | null, fallback: string = '10:00 AM'): string {
  if (!raw || !raw.trim()) return fallback;
  const parsed = parseTime12h(raw, fallback);
  return composeTime12h(parsed.hour, parsed.minute, parsed.period);
}
