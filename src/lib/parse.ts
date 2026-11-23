/**
 * Turns Mirage's JSON into searchable fields.
 *
 * Mirage returns a structured record with scene, objects (boxes on a 0–1000
 * scale), text (OCR lines), relations and a reasoning trace. The exact key
 * names are not formally documented, so this parser is deliberately tolerant:
 * it looks for the likely keys and also keeps every string in the record as a
 * fallback, so search keeps working if the layout differs.
 */

export type Box = { x1: number; y1: number; x2: number; y2: number }; // 0..1000
export type Detection = { label: string; score: number | null; box: Box | null };
export type TextLine = { text: string; score: number | null; box: Box | null };

export type Parsed = {
  scene: string;
  objects: Detection[];
  text: TextLine[];
  allText: string; // every string value, for fallback search
};

const LABEL_KEYS = ['name', 'label', 'class', 'category', 'id', 'entity', 'type'];
const TEXT_KEYS = ['text', 'value', 'string', 'content', 'read'];
const BOX_KEYS = ['bbox', 'box', 'boxes', 'xyxy', 'rect', 'bounds'];
const SCORE_KEYS = ['score', 'conf', 'confidence', 'prob', 'p'];

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function firstString(o: Record<string, unknown>, keys: string[]): string | null {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

function firstNumber(o: Record<string, unknown>, keys: string[]): number | null {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return null;
}

function toBox(v: unknown): Box | null {
  if (Array.isArray(v) && v.length === 4 && v.every((n) => typeof n === 'number')) {
    let [a, b, c, d] = v as number[];
    // Treat as x1,y1,x2,y2; if it cannot be (x2<=x1), read it as x,y,w,h.
    if (c <= a || d <= b) {
      c = a + c;
      d = b + d;
    }
    return { x1: a, y1: b, x2: c, y2: d };
  }
  if (Array.isArray(v) && v.length > 0 && Array.isArray(v[0])) return toBox(v[0]);
  if (isObj(v)) {
    const n = (k: string) => (typeof v[k] === 'number' ? (v[k] as number) : null);
    const x1 = n('x1') ?? n('left') ?? n('x');
    const y1 = n('y1') ?? n('top') ?? n('y');
    let x2 = n('x2') ?? n('right');
    let y2 = n('y2') ?? n('bottom');
    if (x1 != null && y1 != null && x2 == null && n('w') != null) x2 = x1 + n('w')!;
    if (x1 != null && y1 != null && y2 == null && n('h') != null) y2 = y1 + n('h')!;
    if (x1 != null && y1 != null && x2 == null && n('width') != null) x2 = x1 + n('width')!;
    if (x1 != null && y1 != null && y2 == null && n('height') != null) y2 = y1 + n('height')!;
    if (x1 != null && y1 != null && x2 != null && y2 != null) return { x1, y1, x2, y2 };
  }
  return null;
}

function boxesOf(o: Record<string, unknown>): Box[] {
  for (const k of BOX_KEYS) {
    const v = o[k];
    if (v == null) continue;
    // A list of boxes (one entity with several instances, e.g. two trees).
    if (Array.isArray(v) && v.length && (Array.isArray(v[0]) || isObj(v[0]))) {
      const list = (v as unknown[]).map(toBox).filter((b): b is Box => !!b);
      if (list.length) return list;
    }
    const b = toBox(v);
    if (b) return [b];
  }
  for (const k of ['instances', 'detections']) {
    const v = o[k];
    if (Array.isArray(v)) {
      const list = v.flatMap((i) => (isObj(i) ? boxesOf(i) : []));
      if (list.length) return list;
    }
  }
  return [];
}

function collectStrings(v: unknown, out: string[], depth = 0) {
  if (depth > 8) return;
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => collectStrings(x, out, depth + 1));
  else if (isObj(v)) Object.values(v).forEach((x) => collectStrings(x, out, depth + 1));
}

function sceneOf(root: Record<string, unknown>): string {
  for (const k of ['scene', 'description', 'caption', 'summary']) {
    const v = root[k];
    if (typeof v === 'string') return v;
    if (isObj(v)) {
      const s = firstString(v, ['description', 'caption', 'text', 'summary', 'setting']);
      if (s) return s;
      const parts: string[] = [];
      collectStrings(v, parts);
      if (parts.length) return parts.join('. ');
    }
    if (Array.isArray(v)) {
      const parts: string[] = [];
      collectStrings(v, parts);
      if (parts.length) return parts.join('. ');
    }
  }
  return '';
}

function listUnder(root: Record<string, unknown>, keys: string[]): Record<string, unknown>[] {
  for (const k of keys) {
    const v = root[k];
    if (Array.isArray(v)) return v.filter(isObj);
    if (isObj(v)) {
      // Either { lines: [...] } or a map of id -> entry.
      for (const inner of ['lines', 'items', 'reads', 'objects', 'detections']) {
        if (Array.isArray(v[inner])) return (v[inner] as unknown[]).filter(isObj);
      }
      const vals = Object.entries(v).filter(([, x]) => isObj(x));
      if (vals.length) return vals.map(([id, x]) => ({ id, ...(x as Record<string, unknown>) }));
    }
  }
  return [];
}

export function parseMirage(raw: unknown): Parsed {
  const root = isObj(raw) ? raw : {};
  const objects: Detection[] = [];
  for (const o of listUnder(root, ['objects', 'detections', 'entities'])) {
    const label = firstString(o, LABEL_KEYS);
    if (!label) continue;
    const score = firstNumber(o, SCORE_KEYS);
    const boxes = boxesOf(o);
    if (boxes.length === 0) objects.push({ label: cleanLabel(label), score, box: null });
    for (const box of boxes) objects.push({ label: cleanLabel(label), score, box });
  }

  const text: TextLine[] = [];
  const textField = root.text ?? root.ocr;
  if (typeof textField === 'string' && textField.trim()) {
    text.push({ text: textField.trim(), score: null, box: null });
  } else {
    for (const t of listUnder(root, ['text', 'ocr', 'lines', 'reads'])) {
      const s = firstString(t, TEXT_KEYS);
      if (!s) continue;
      text.push({ text: s, score: firstNumber(t, SCORE_KEYS), box: boxesOf(t)[0] ?? null });
    }
  }

  const all: string[] = [];
  collectStrings(raw, all);
  return { scene: sceneOf(root), objects, text, allText: all.join(' \n ') };
}

/** "dog_2" / "dog#2" -> "dog" (Mirage ids name the entity; strip instance suffixes). */
function cleanLabel(s: string): string {
  return s.replace(/[_#:-]\d+$/, '').replace(/_/g, ' ').trim();
}

export function uniqueLabels(objects: Detection[]): string[] {
  return [...new Set(objects.map((o) => o.label.toLowerCase()))];
}
