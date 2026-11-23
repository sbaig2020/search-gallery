import { useSyncExternalStore } from 'react';

import { allPhotos, toRecord, type PhotoRecord } from './db';

/** In-memory copy of the index, shared by every screen. */
type State = { loaded: boolean; records: PhotoRecord[]; version: number };

let state: State = { loaded: false, records: [], version: 0 };
const listeners = new Set<() => void>();

function emit(next: Partial<State>) {
  state = { ...state, ...next, version: state.version + 1 };
  listeners.forEach((l) => l());
}

export async function reloadIndex(): Promise<void> {
  const rows = await allPhotos();
  emit({ loaded: true, records: rows.map(toRecord) });
}

export function addToIndex(rec: PhotoRecord) {
  emit({ records: [rec, ...state.records.filter((r) => r.id !== rec.id)] });
}

export function getRecord(id: string): PhotoRecord | undefined {
  return state.records.find((r) => r.id === id);
}

export function useIndex(): State {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}
