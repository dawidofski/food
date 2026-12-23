import { findLinks, type Findings } from '@/domain/findings';
import type { Days } from '@/state/days';

/** The links in these days. In a worker where there is one, and on the spot where there is not or it will not start. */
export function workOutFindings(d: Days): Promise<Findings> {
  const here = (): Findings => findLinks(d.rows, d.weeks, d.supplements);
  if (typeof Worker === 'undefined') return Promise.resolve().then(here);
  return new Promise((resolve, reject) => {
    const orHere = (w?: Worker): void => { w?.terminate(); try { resolve(here()); } catch (e) { reject(e); } };
    try {
      const w = new Worker(new URL('./findings.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<Findings>) => { w.terminate(); resolve(e.data); };
      w.onerror = () => orHere(w);
      w.postMessage(d);
    } catch {
      orHere();
    }
  });
}
