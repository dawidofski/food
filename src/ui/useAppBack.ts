import { useEffect, useRef } from 'react';
import { isApp } from '@/state/native';

/** What the phone's back button closes, the last opened first. The Android app calls `fdBack` before it leaves. */
const open: { current: () => void }[] = [];
type BackWindow = Window & { fdBack?: () => boolean };

function back(): boolean {
  const top = open[open.length - 1];
  top?.current();
  return top !== undefined;
}

/** The same for a page without a component of its own. */
export function AppBack({ close }: { close: () => void }): null {
  useAppBack(close);
  return null;
}

/** In the Android app, back closes this page while it is shown. In a browser it does nothing. */
export function useAppBack(close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!isApp()) return;
    (window as BackWindow).fdBack = back;
    open.push(latest);
    return () => { open.splice(open.indexOf(latest), 1); };
  }, []);
}
