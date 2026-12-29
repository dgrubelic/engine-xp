import { useEffect, useState } from 'react';
import { msToNextMinute } from './time';

/**
 * Local time (hours and minutes in the visitor's own format), updated on each new minute.
 * Hover shows the date, XP style ("Tuesday, December 29, 2026").
 */
export function Clock() {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let timer = 0;
    const schedule = () => {
      timer = window.setTimeout(() => {
        setNow(new Date());
        schedule();
      }, msToNextMinute(new Date()));
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <time
      className="taskbar__clock"
      dateTime={now.toISOString()}
      title={now.toLocaleDateString([], {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })}
    >
      {now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
    </time>
  );
}
