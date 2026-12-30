import React, { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { formatIstDateTimeWithSeconds } from '../../lib/dateTime.ts';

interface LiveIstClockProps {
  className?: string;
}

/**
 * Real-time India Standard Time (Asia/Kolkata) digital clock for the top CRM header.
 * Formats strictly as "DD MMM YYYY, hh:mm:ss A IST".
 */
export const LiveIstClock: React.FC<LiveIstClockProps> = ({ className = '' }) => {
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const formatted = formatIstDateTimeWithSeconds(now);

  return (
    <div
      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 shrink-0 ${className}`}
      title="India Standard Time (Asia/Kolkata)"
      aria-label={`Current time in India Standard Time: ${formatted}`}
    >
      <Clock className="w-3.5 h-3.5 text-blue-600 shrink-0" />
      <span className="font-mono text-[11px] font-semibold tracking-tight tabular-nums whitespace-nowrap">
        {formatted}
      </span>
    </div>
  );
};
