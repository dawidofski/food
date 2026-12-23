/**
 * How the person said they felt on each day, 1 to 5, in versions that asked. The app works out an energy score by itself
 * now and asks nothing, but a backup made then still carries these, so they are read and passed on unchanged.
 */
type CheckIn = { energy?: number; hunger?: number };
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
