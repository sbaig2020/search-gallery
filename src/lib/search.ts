import type { PhotoRecord } from './db';

/**
 * Offline search over Mirage records. Each query word is matched against
 * object labels (strongest), OCR text, the scene description and finally any
 * other string Mirage produced. Results are ranked by score, then recency.
 */

const SYNONYMS: Record<string, string[]> = {
  person: ['people', 'man', 'woman', 'boy', 'girl', 'child', 'kid', 'human', 'persons'],
  people: ['person', 'man', 'woman', 'crowd'],
  car: ['vehicle', 'automobile', 'truck', 'bus', 'van'],
  vehicle: ['car', 'truck', 'bus', 'motorcycle', 'bicycle', 'van'],
  dog: ['puppy'],
  cat: ['kitten'],
  food: ['pizza', 'sandwich', 'cake', 'meal', 'plate', 'dish'],
  document: ['paper', 'text', 'page', 'receipt', 'letter'],
  receipt: ['invoice', 'bill', 'total'],
  phone: ['cellphone', 'smartphone', 'mobile'],
  laptop: ['computer', 'notebook'],
  tree: ['trees', 'plant'],
  sign: ['signboard', 'board', 'billboard'],
};

export type Match = { record: PhotoRecord; score: number; reasons: string[] };

export function normalize(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

function stem(w: string): string {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && w.endsWith('es') && /(s|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

function words(s: string): string[] {
  return normalize(s).split(/[^a-z0-9]+/).filter(Boolean);
}

const STOP = new Set(['a', 'an', 'the', 'of', 'with', 'and', 'in', 'on', 'at', 'photo', 'photos', 'picture', 'image', 'show', 'me', 'my', 'find']);

export function queryTerms(q: string): string[][] {
  // Each query word becomes a group of acceptable alternatives (word, stem, synonyms).
  return words(q)
    .filter((w) => !STOP.has(w))
    .map((w) => {
      const s = stem(w);
      return [...new Set([w, s, ...(SYNONYMS[w] ?? []), ...(SYNONYMS[s] ?? [])].map(stem))];
    });
}

type Fields = { labels: Set<string>; ocr: string; ocrWords: Set<string>; scene: Set<string>; rest: Set<string> };
const cache = new WeakMap<PhotoRecord, Fields>();

function fieldsOf(r: PhotoRecord): Fields {
  let f = cache.get(r);
  if (!f) {
    const ocr = normalize(r.parsed.text.map((t) => t.text).join(' '));
    f = {
      labels: new Set(r.labels.flatMap((l) => words(l).map(stem))),
      ocr,
      ocrWords: new Set(words(ocr).map(stem)),
      scene: new Set(words(r.parsed.scene).map(stem)),
      rest: new Set(words(r.parsed.allText).map(stem)),
    };
    cache.set(r, f);
  }
  return f;
}

export function search(records: PhotoRecord[], q: string): Match[] {
  const groups = queryTerms(q);
  if (groups.length === 0) return records.map((record) => ({ record, score: 0, reasons: [] }));
  const raw = normalize(q.trim());
  const out: Match[] = [];
  for (const record of records) {
    const f = fieldsOf(record);
    let score = 0;
    const reasons = new Set<string>();
    let allGroupsHit = true;
    for (const alts of groups) {
      let best = 0;
      for (const a of alts) {
        if (f.labels.has(a)) { best = Math.max(best, 5); reasons.add(`object: ${a}`); }
        if (f.ocrWords.has(a)) { best = Math.max(best, 4); reasons.add(`text: “${a}”`); }
        else if (a.length >= 3 && f.ocr.includes(a)) { best = Math.max(best, 2); reasons.add(`text: “${a}”`); }
        if (f.scene.has(a)) { best = Math.max(best, 3); reasons.add('scene'); }
        if (best === 0 && f.rest.has(a)) best = 1;
      }
      if (best === 0) allGroupsHit = false;
      score += best;
    }
    // Whole-phrase OCR hit (e.g. a shop name or "total due") is a strong signal.
    if (raw.length >= 4 && f.ocr.includes(raw)) { score += 4; reasons.add('exact text'); }
    if (score > 0) out.push({ record, score: allGroupsHit ? score * 2 : score, reasons: [...reasons].slice(0, 3) });
  }
  out.sort((a, b) => b.score - a.score || (b.record.taken_at ?? b.record.indexed_at) - (a.record.taken_at ?? a.record.indexed_at));
  return out;
}

/** Most common object labels across the index, for suggestion chips. */
export function topLabels(records: PhotoRecord[], n = 12): { label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const r of records) for (const l of r.labels) counts.set(l, (counts.get(l) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([label, count]) => ({ label, count }));
}
