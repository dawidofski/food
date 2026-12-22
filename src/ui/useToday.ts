import { useEffect, useRef, useState } from 'react';
import { localDayKey } from '@/domain/dayBoundary';

/**
 * Today's day key, kept true while a screen stays up. A phone keeps an installed app alive for days, so a screen that
 * read the date when it opened goes on calling yesterday today. `onChange` is told when the day turns.
 */
export function useToday(now: () => Date, onChange: (was: string, is: string) => void): string {
  const [today, setToday] = useState(() => localDayKey(now()));
  const latest = useRef({ now, onChange, today });
  latest.current = { now, onChange, today };
  useEffect(() => {
    const look = () => {
      const { now: clock, onChange: tell, today: was } = latest.current;
      const is = localDayKey(clock());
      if (is === was) return;
      latest.current.today = is;
      setToday(is);
      tell(was, is);
    };
    const timer = setInterval(look, 30_000);
    document.addEventListener('visibilitychange', look);
    window.addEventListener('focus', look);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
      window.removeEventListener('focus', look);
    };
  }, []);
  return today;
}
