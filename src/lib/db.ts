import * as SQLite from 'expo-sqlite';

import { parseMirage, uniqueLabels, type Parsed } from './parse';

/** One indexed photo. `thumb` is a file name inside the app's thumbs folder. */
export type PhotoRow = {
  id: string;
  source: 'library' | 'picker' | 'benchmark';
  source_id: string;
  thumb: string;
  width: number;
  height: number;
  taken_at: number | null;
  indexed_at: number;
  max_side: number;
  prep_ms: number;
  decode_ms: number;
  infer_ms: number;
  total_ms: number;
  raw: string;
};

export type PhotoRecord = PhotoRow & { parsed: Parsed; labels: string[] };

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

export function db(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const d = await SQLite.openDatabaseAsync('mirage-index.db');
      await d.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS photos (
          id TEXT PRIMARY KEY NOT NULL,
          source TEXT NOT NULL,
          source_id TEXT NOT NULL,
          thumb TEXT NOT NULL,
          width INTEGER NOT NULL,
          height INTEGER NOT NULL,
          taken_at INTEGER,
          indexed_at INTEGER NOT NULL,
          max_side INTEGER NOT NULL,
          prep_ms REAL NOT NULL,
          decode_ms REAL NOT NULL,
          infer_ms REAL NOT NULL,
          total_ms REAL NOT NULL,
          raw TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS photos_source ON photos(source, source_id);
        CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
      `);
      return d;
    })();
  }
  return dbPromise;
}

export function toRecord(row: PhotoRow): PhotoRecord {
  let raw: unknown = {};
  try {
    raw = JSON.parse(row.raw);
  } catch {}
  const parsed = parseMirage(raw);
  return { ...row, parsed, labels: uniqueLabels(parsed.objects) };
}

export async function insertPhoto(row: PhotoRow): Promise<void> {
  const d = await db();
  await d.runAsync(
    `INSERT OR REPLACE INTO photos
     (id, source, source_id, thumb, width, height, taken_at, indexed_at, max_side, prep_ms, decode_ms, infer_ms, total_ms, raw)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    row.id, row.source, row.source_id, row.thumb, row.width, row.height, row.taken_at, row.indexed_at,
    row.max_side, row.prep_ms, row.decode_ms, row.infer_ms, row.total_ms, row.raw,
  );
}

export async function allPhotos(): Promise<PhotoRow[]> {
  const d = await db();
  return d.getAllAsync<PhotoRow>(
    `SELECT * FROM photos WHERE source != 'benchmark' ORDER BY COALESCE(taken_at, indexed_at) DESC`,
  );
}

export async function indexedSourceIds(source: PhotoRow['source']): Promise<Set<string>> {
  const d = await db();
  const rows = await d.getAllAsync<{ source_id: string }>(`SELECT source_id FROM photos WHERE source = ?`, source);
  return new Set(rows.map((r) => r.source_id));
}

export async function clearPhotos(): Promise<void> {
  const d = await db();
  await d.runAsync(`DELETE FROM photos WHERE source != 'benchmark'`);
}

export async function getMeta(key: string): Promise<string | null> {
  const d = await db();
  const r = await d.getFirstAsync<{ value: string }>(`SELECT value FROM meta WHERE key = ?`, key);
  return r?.value ?? null;
}

export async function setMeta(key: string, value: string): Promise<void> {
  const d = await db();
  await d.runAsync(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`, key, value);
}
