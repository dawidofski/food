import { lsKey } from '@/data/db';
import type { CheckIn } from '@/domain/dayTable';

/** How the person said they felt on each day: energy and hunger, 1 to 5. Kept with the settings, so a backup carries it. */
const KEY = lsKey('checkIns');
const ok = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5;

/** Anything unreadable or out of range reads as not said. */
export function readCheckIns(raw: string | null): Record<string, CheckIn> {
  try {
    const kept = JSON.parse(raw ?? '{}') as Record<string, { energy?: unknown; hunger?: unknown } | null> | null;
    const out: Record<string, CheckIn> = {};
    for (const [k, c] of Object.entries(kept ?? {})) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !c) continue;
      const row = { ...(ok(c.energy) ? { energy: c.energy } : {}), ...(ok(c.hunger) ? { hunger: c.hunger } : {}) };
      if (Object.keys(row).length > 0) out[k] = row;
    }
    return out;
  } catch {
    return {};
  }
}

export function getCheckIns(): Record<string, CheckIn> {
  try {
    return readCheckIns(localStorage.getItem(KEY));
  } catch {
    return {};
  }
}

/** Throws if storage is unavailable, so the screen can say so. */
export function setCheckIn(dayKey: string, c: CheckIn): void {
  localStorage.setItem(KEY, JSON.stringify({ ...getCheckIns(), [dayKey]: c }));
}
