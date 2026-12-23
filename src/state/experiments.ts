import { lsKey } from '@/data/db';
import { RULES, watchable, type Experiment } from '@/domain/experiments';

const KEY = lsKey('experiments');
/** A day that exists: 2026-13-45 looks like one and is not. */
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T12:00:00Z`)) && new Date(`${v}T12:00:00Z`).toISOString().startsWith(v);

/** Oldest first. A row naming a change or an outcome this version does not have is passed over. */
export function readExperiments(raw: string | null): Experiment[] {
  try {
    const kept = JSON.parse(raw ?? '[]') as unknown;
    if (!Array.isArray(kept)) return [];
    return kept.flatMap((was: Partial<Experiment> | null): Experiment[] => {
      // Energy used to be typed in and is worked out now.
      const e = was?.watch === 'energyLevel' ? { ...was, watch: 'energyScore' } : was;
      const rule = RULES.find((r) => r.id === e?.rule);
      if (!e || !rule || typeof e.id !== 'string' || !isDay(e.start) || !watchable(rule).some((t) => t.id === e.watch)) return [];
      return [{ id: e.id, rule: rule.id, watch: e.watch!, start: e.start, ...(isDay(e.stoppedOn) ? { stoppedOn: e.stoppedOn } : {}) }];
    });
  } catch {
    return [];
  }
}

export function getExperiments(): Experiment[] {
  try {
    return readExperiments(localStorage.getItem(KEY));
  } catch {
    return [];
  }
}

/** Throws if storage is unavailable, so the screen can say so. */
export function saveExperiments(list: Experiment[]): void {
  localStorage.setItem(KEY, JSON.stringify(list));
}
