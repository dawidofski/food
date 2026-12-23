import { HSN_PRODUCTS, type HsnProduct } from '@/data/hsnProducts';
import type { IntakeKey } from '@/types/supplement';

const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Words a person may type in English for what HSN names in Spanish. */
const ALSO: Partial<Record<IntakeKey, string>> = {
  magnesiumMg: 'magnesium', zincMg: 'zinc', calciumMg: 'calcium', potassiumMg: 'potassium', creatineG: 'creatine', epaDhaMg: 'omega 3 fish oil dha epa',
  vitaminDUg: 'vitamin d d3', vitaminCMg: 'vitamin c', vitaminKUg: 'vitamin k k2', vitaminB12Ug: 'vitamin b12', folateUg: 'folic acid folate b9', vitaminEMg: 'vitamin e',
};
/** Words that say nothing about which product it is. */
const NOISE = new Set(['hsn', 'essentialseries', 'essential', 'series', 'sportseries', 'sport', 'de', 'en', 'con', 'y', 'the', 'veg', 'caps', 'capsulas', 'perlas', 'tabletas', 'tablets', 'softgels', 'plus', 'complemento', 'alimenticio']);

const wordsOf = (s: string): string[] => (fold(s).match(/[a-z]+\d*|\d+(?:[.,]\d+)?/g) ?? []).filter((w) => !NOISE.has(w));
const textOf = (p: HsnProduct): string => {
  // A multivitamin holds everything, so naming one vitamin should find the products that are about it.
  const about = Object.keys(p.amounts).length <= 4 ? Object.keys(p.amounts).map((k) => ALSO[k as IntakeKey] ?? '').join(' ') : 'multivitamin';
  return fold(`${p.name} ${about}`);
};

/** HSN products whose name fits, best first. For a scanned product's name some words may be missing; what is typed must all fit. */
export function searchHsn(query: string, { loose = false, limit = 60 }: { loose?: boolean; limit?: number } = {}): HsnProduct[] {
  const words = [...new Set(wordsOf(query))];
  if (words.length === 0) return loose ? [] : HSN_PRODUCTS.slice(0, limit);
  return HSN_PRODUCTS.map((p) => {
    const text = textOf(p);
    const own = wordsOf(p.name);
    const hits = words.filter((w) => (/^\d/.test(w) ? new RegExp(`(^|\\D)${w.replace('.', '\\.')}(\\D|$)`).test(text) : text.includes(w))).length;
    return { p, hits, extra: own.length - hits };
  })
    .filter((r) => (loose ? r.hits >= Math.min(2, words.length) : r.hits === words.length))
    .sort((a, b) => b.hits - a.hits || a.extra - b.extra)
    .slice(0, limit)
    .map((r) => r.p);
}
