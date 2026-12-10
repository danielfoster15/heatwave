import type { PlanSettings } from '../engine/types';

/**
 * Saved sets, kept on this device in IndexedDB. Each set stores its song order, trims and
 * settings; the audio files themselves are stored once each (keyed by a content fingerprint),
 * so a song used in several sets takes up space only once.
 */

export interface SavedTrack {
  audioKey: string;
  name: string;
  color: string;
  trimStart: number | null;
  trimEnd: number | null;
  windowStart: number | null;
}

export interface SavedSet {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  settings: PlanSettings;
  tracks: SavedTrack[];
  /** Length of the set when it was last saved, seconds (for the library list). */
  totalDuration: number;
}

interface StoredAudio {
  key: string;
  file: Blob;
  name: string;
  type: string;
}

const DB_NAME = 'heatwave';
const DB_VERSION = 1;
const SETS = 'sets';
const AUDIO = 'audio';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new DOMException('Transaction aborted', 'AbortError'));
  });
}

export class SetStore {
  private readonly db: IDBDatabase;

  private constructor(db: IDBDatabase) {
    this.db = db;
  }

  /** Opens the store, or resolves null where this browser can't keep data (e.g. some private modes). */
  static async open(factory: IDBFactory | undefined = globalThis.indexedDB): Promise<SetStore | null> {
    if (!factory) return null;
    try {
      const open = factory.open(DB_NAME, DB_VERSION);
      open.onupgradeneeded = () => {
        const db = open.result;
        if (!db.objectStoreNames.contains(SETS)) db.createObjectStore(SETS, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(AUDIO)) db.createObjectStore(AUDIO, { keyPath: 'key' });
      };
      return new SetStore(await request(open));
    } catch {
      return null;
    }
  }

  async list(): Promise<SavedSet[]> {
    const sets = await request<SavedSet[]>(this.db.transaction(SETS).objectStore(SETS).getAll());
    return sets.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  get(id: string): Promise<SavedSet | undefined> {
    return request<SavedSet | undefined>(this.db.transaction(SETS).objectStore(SETS).get(id));
  }

  /**
   * Saves the set, storing any of its audio files that aren't stored yet (so autosaves don't
   * rewrite large files), and lets go of audio that no set uses any more.
   */
  async save(set: SavedSet, files: ReadonlyMap<string, File>): Promise<void> {
    const tx = this.db.transaction([SETS, AUDIO], 'readwrite');
    const audio = tx.objectStore(AUDIO);
    const result = done(tx);
    try {
      for (const key of new Set(set.tracks.map((t) => t.audioKey))) {
        if ((await request(audio.count(key))) > 0) continue;
        const file = files.get(key);
        if (!file) {
          const name = set.tracks.find((t) => t.audioKey === key)?.name;
          throw new Error(`Audio for “${name}” is not available to save.`);
        }
        const record: StoredAudio = { key, file, name: file.name, type: file.type };
        audio.put(record);
      }
      tx.objectStore(SETS).put(set);
      await pruneAudio(tx);
    } catch (err) {
      try {
        tx.abort();
      } catch {
        /* already finished */
      }
      await result.catch(() => {});
      throw err;
    }
    await result;
  }

  /** The stored audio files for the given keys (missing ones are left out). */
  async loadAudio(keys: string[]): Promise<Map<string, File>> {
    const store = this.db.transaction(AUDIO).objectStore(AUDIO);
    const out = new Map<string, File>();
    for (const key of new Set(keys)) {
      const record = await request<StoredAudio | undefined>(store.get(key));
      if (!record) continue;
      const file = record.file instanceof File ? record.file : new File([record.file], record.name, { type: record.type });
      out.set(key, file);
    }
    return out;
  }

  /** Deletes a set and any audio no other set uses. */
  async delete(id: string): Promise<void> {
    const tx = this.db.transaction([SETS, AUDIO], 'readwrite');
    const result = done(tx);
    tx.objectStore(SETS).delete(id);
    await pruneAudio(tx);
    await result;
  }
}

/** Removes audio that no saved set refers to, inside the given read-write transaction. */
async function pruneAudio(tx: IDBTransaction): Promise<void> {
  const sets = await request<SavedSet[]>(tx.objectStore(SETS).getAll());
  const used = new Set(sets.flatMap((s) => s.tracks.map((t) => t.audioKey)));
  const audio = tx.objectStore(AUDIO);
  const keys = (await request(audio.getAllKeys())) as string[];
  for (const key of keys) if (!used.has(key)) audio.delete(key);
}

/** How much space saved sets take on this device, if the browser says. */
export async function storageUsage(): Promise<number | null> {
  try {
    const estimate = await navigator.storage?.estimate?.();
    return estimate?.usage ?? null;
  } catch {
    return null;
  }
}

/** Ask the browser not to clear saved sets when space runs low. */
export function requestPersistentStorage(): void {
  try {
    void navigator.storage?.persist?.();
  } catch {
    /* not supported */
  }
}

const LAST_SET_KEY = 'heatwave.lastSetId';

export function rememberLastSet(id: string | null): void {
  try {
    if (id) localStorage.setItem(LAST_SET_KEY, id);
    else localStorage.removeItem(LAST_SET_KEY);
  } catch {
    /* storage unavailable */
  }
}

export function lastSetId(): string | null {
  try {
    return localStorage.getItem(LAST_SET_KEY);
  } catch {
    return null;
  }
}
