import * as FS from 'expo-file-system/legacy';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Asset as LibAsset, AssetField, MediaType, Query, requestPermissionsAsync } from 'expo-media-library';
import { useSyncExternalStore } from 'react';

import type { DescribeResult } from '../engine/MirageEngine';
import { indexedSourceIds, insertPhoto, toRecord, type PhotoRow } from './db';
import { addToIndex } from './store';

export type Describe = (jpegBase64: string, options?: string) => Promise<DescribeResult>;

export type Candidate = {
  source: PhotoRow['source'];
  sourceId: string;
  /** Resolves a readable URI lazily (library assets need a lookup). */
  uri: () => Promise<string>;
  width: number;
  height: number;
  takenAt: number | null;
};

export const THUMB_DIR = `${FS.documentDirectory}thumbs/`;
export const thumbUri = (file: string) => THUMB_DIR + file;

/** Resizes so the longest side is at most `maxSide` and re-encodes as JPEG. */
export async function prepareImage(uri: string, width: number, height: number, maxSide: number) {
  const t = Date.now();
  const longest = Math.max(width, height);
  const actions =
    longest > maxSide && width > 0 && height > 0
      ? [{ resize: width >= height ? { width: maxSide } : { height: maxSide } }]
      : [];
  const out = await manipulateAsync(uri, actions, { compress: 0.85, format: SaveFormat.JPEG, base64: true });
  if (!out.base64) throw new Error('image could not be encoded');
  return { base64: out.base64, fileUri: out.uri, width: out.width, height: out.height, prepMs: Date.now() - t };
}

function newId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function indexOne(describe: Describe, c: Candidate, maxSide: number) {
  const t0 = Date.now();
  const img = await prepareImage(await c.uri(), c.width, c.height, maxSide);
  const r = await describe(img.base64);
  const id = newId();
  const thumb = `${id}.jpg`;
  await FS.makeDirectoryAsync(THUMB_DIR, { intermediates: true }).catch(() => undefined);
  await FS.moveAsync({ from: img.fileUri, to: thumbUri(thumb) });
  const row: PhotoRow = {
    id,
    source: c.source,
    source_id: c.sourceId,
    thumb,
    width: img.width,
    height: img.height,
    taken_at: c.takenAt,
    indexed_at: Date.now(),
    max_side: maxSide,
    prep_ms: img.prepMs,
    decode_ms: r.decodeMs,
    infer_ms: r.inferMs,
    total_ms: Date.now() - t0,
    raw: r.json,
  };
  await insertPhoto(row);
  const rec = toRecord(row);
  addToIndex(rec);
  return rec;
}

// ---------------------------------------------------------------- sources

export type LibraryAccess = 'all' | 'limited' | 'denied';

/** Newest-first photos from the device library that are not indexed yet. */
export async function libraryCandidates(limit: number): Promise<{ access: LibraryAccess; items: Candidate[] }> {
  const perm = await requestPermissionsAsync(false, ['photo']);
  if (!perm.granted) return { access: 'denied', items: [] };
  const access: LibraryAccess = perm.accessPrivileges === 'limited' ? 'limited' : 'all';
  const done = await indexedSourceIds('library');
  const items: Candidate[] = [];
  const PAGE = 200;
  for (let offset = 0; items.length < limit; offset += PAGE) {
    const page = await new Query()
      .eq(AssetField.MEDIA_TYPE, MediaType.IMAGE)
      .orderBy({ key: AssetField.CREATION_TIME, ascending: false })
      .limit(PAGE)
      .offset(offset)
      .exeForMetadata();
    for (const m of page) {
      if (done.has(m.id)) continue;
      items.push({
        source: 'library',
        sourceId: m.id,
        uri: () => new LibAsset(m.id).getUri(),
        width: m.width ?? 0,
        height: m.height ?? 0,
        takenAt: m.creationTime,
      });
      if (items.length >= limit) break;
    }
    if (page.length < PAGE) break;
  }
  return { access, items };
}

/** System photo picker: works in Expo Go on every platform, no library permission needed. */
export async function pickerCandidates(): Promise<Candidate[]> {
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: true,
    selectionLimit: 0,
    quality: 1,
  });
  if (res.canceled) return [];
  const done = await indexedSourceIds('picker');
  return res.assets
    .map<Candidate>((a) => ({
      source: 'picker',
      sourceId: a.assetId ?? a.uri,
      uri: async () => a.uri,
      width: a.width,
      height: a.height,
      takenAt: null,
    }))
    .filter((c) => !done.has(c.sourceId));
}

// ---------------------------------------------------------------- background job

export type JobState = {
  running: boolean;
  total: number;
  done: number;
  failed: number;
  lastError: string | null;
  startedAt: number;
  finishedAt: number | null;
  recentInferMs: number[];
};

let job: JobState = { running: false, total: 0, done: 0, failed: 0, lastError: null, startedAt: 0, finishedAt: null, recentInferMs: [] };
let cancelRequested = false;
const jobListeners = new Set<() => void>();
const setJob = (p: Partial<JobState>) => {
  job = { ...job, ...p };
  jobListeners.forEach((l) => l());
};

export function useIndexJob(): JobState {
  return useSyncExternalStore(
    (l) => {
      jobListeners.add(l);
      return () => jobListeners.delete(l);
    },
    () => job,
  );
}

export function cancelIndexJob() {
  cancelRequested = true;
}

/** Indexes candidates one by one. Keeps running while the user browses other screens. */
export async function runIndexJob(describe: Describe, items: Candidate[], maxSide: number) {
  if (job.running || items.length === 0) return;
  cancelRequested = false;
  setJob({ running: true, total: items.length, done: 0, failed: 0, lastError: null, startedAt: Date.now(), finishedAt: null, recentInferMs: [] });
  for (const c of items) {
    if (cancelRequested) break;
    try {
      const rec = await indexOne(describe, c, maxSide);
      setJob({ done: job.done + 1, recentInferMs: [...job.recentInferMs.slice(-29), rec.infer_ms] });
    } catch (e: any) {
      setJob({ done: job.done + 1, failed: job.failed + 1, lastError: String(e?.message ?? e) });
    }
  }
  setJob({ running: false, finishedAt: Date.now() });
}
