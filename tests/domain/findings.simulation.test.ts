// @vitest-environment node
import { appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { findLinks } from '@/domain/findings';
import { madeUpDays } from '../fixtures/madeUpDays';

/**
 * Where the figures under "How a pattern is checked" come from. Too slow for every run, so it is asked for:
 *   SIMULATE=60 npx vitest run tests/domain/findings.simulation.test.ts
 * where the number is the days in each made-up diary. What it measured is added to
 * patterns-simulation.txt in the system's temporary folder.
 */
const DAYS = Number(process.env.SIMULATE ?? 0);
describe.skipIf(DAYS === 0)(`made-up diaries of ${DAYS} days`, () => {
  const count = (from: number, effect: number, runs: number, hit: (f: ReturnType<typeof findLinks>) => boolean): string => {
    let n = 0;
    for (let s = 0; s < runs; s++) if (hit(findLinks(madeUpDays(from + s, DAYS, effect)))) n++;
    return `${n} of ${runs}`;
  };
  test('how often it is wrong, and how often it finds what is there', () => {
    const out = {
      falseLink: count(10_000, 0, 120, (f) => f.found.some((x) => x.verdict === 'holds' && x.x.group !== x.y.group && x.x.group !== 'weekend')),
      ...Object.fromEntries([0.3, 0.5, 0.8].map((e) => [`found at ${e}`, count(20_000, e, 60, (f) => f.found.some((x) => x.id === 'sleepMinutes>energyKcal>0' && x.verdict === 'holds'))])),
    };
    appendFileSync(join(tmpdir(), 'patterns-simulation.txt'), `${DAYS} days ${JSON.stringify(out)}\n`);
    expect(out.falseLink).toBeTruthy();
  }, 600_000);
});
