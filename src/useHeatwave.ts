import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { decodeAudioBuffer } from './audio/decode';
import { EngineClient, type RenderJob } from './audio/engineClient';
import { fingerprint } from './audio/fingerprint';
import { DEFAULT_SETTINGS, MAX_TRACKS, normalizeSettings, planMix } from './engine/plan';
import type { MixPlan, PlanSettings, TrackAnalysis } from './engine/types';
import {
  lastSetId,
  rememberLastSet,
  requestPersistentStorage,
  SetStore,
  type SavedSet,
  type SavedTrack,
} from './storage/sets';
import {
  buildSetFile,
  isSetFile,
  readSetFile,
  sameSet,
  SetFileError,
  setFileName,
  type ImportedSet,
} from './storage/setFile';
import { TRACK_COLORS, trackTitle } from './ui/format';

export const LENGTH_OPTIONS = [12, 13, 14, 15];

export interface TrackItem {
  id: string;
  file: File;
  name: string;
  color: string;
  status: 'loading' | 'ready' | 'error';
  error?: string;
  analysis?: TrackAnalysis;
  /** Fingerprint of the file's contents (known once it has been read); used to store it once. */
  audioKey: string | null;
  /** User-chosen start of the used excerpt (seconds), or null for automatic. */
  windowStart: number | null;
  /** User-chosen in and out points (seconds), or null for the song's own start/end. */
  trimStart: number | null;
  trimEnd: number | null;
}

export interface TrackMeta {
  id: string;
  name: string;
  color: string;
}

export interface OpenSetInfo {
  id: string;
  name: string;
  createdAt: number;
}

export type MixState =
  | { status: 'idle' }
  | { status: 'rendering'; progress: number }
  | { status: 'ready'; blob: Blob; url: string; plan: MixPlan; key: string; tracks: TrackMeta[] }
  | { status: 'error'; message: string };

export type ExportState =
  | { status: 'idle' }
  | { status: 'encoding'; progress: number }
  | { status: 'error'; message: string };

export type SaveState = { status: 'idle' | 'saving' | 'saved' } | { status: 'error'; message: string };

export type ImportState =
  | { status: 'idle' }
  | { status: 'reading'; fileName: string }
  /** A different version of this set is already on the device: replace it, or keep both? */
  | { status: 'conflict'; incoming: ImportedSet; existing: SavedSet }
  | { status: 'done'; message: string }
  | { status: 'error'; message: string };

const AUDIO_EXTENSIONS = /\.(mp3|wav|wave|flac|ogg|oga|opus|m4a|mp4|aac|aif|aiff|caf|webm|weba)$/i;
export const ACCEPT_ATTR = 'audio/*,.mp3,.wav,.flac,.ogg,.oga,.opus,.m4a,.aac,.aif,.aiff,.caf,.webm';

const isAudioFile = (file: File) => file.type.startsWith('audio/') || AUDIO_EXTENSIONS.test(file.name);

let idCounter = 0;
const newId = (prefix = 't') => `${prefix}${Date.now().toString(36)}${(idCounter++).toString(36)}`;

/** A compact fingerprint of everything that affects the rendered audio. */
export function planKey(plan: MixPlan): string {
  const r = (x: number) => Math.round(x * 1000);
  return JSON.stringify(
    plan.segments.map((s) => [s.id, r(s.srcStart), r(s.srcEnd), r(s.outStart), r(s.fadeIn), r(s.fadeOut), r(s.gainDb), s.fadeInShape, s.fadeOutShape]),
  );
}

const toSavedTracks = (tracks: TrackItem[]): SavedTrack[] =>
  tracks
    .filter((t) => t.status === 'ready' && t.audioKey)
    .map((t) => ({
      audioKey: t.audioKey!,
      name: t.name,
      color: t.color,
      trimStart: t.trimStart,
      trimEnd: t.trimEnd,
      windowStart: t.windowStart,
    }));

const snapshotOf = (name: string, settings: PlanSettings, tracks: SavedTrack[]) => JSON.stringify([name, settings, tracks]);

const filesOf = (tracks: TrackItem[]) => new Map(tracks.filter((t) => t.audioKey).map((t) => [t.audioKey!, t.file]));

const recordOf = (open: OpenSetInfo, settings: PlanSettings, tracks: TrackItem[], totalDuration: number): SavedSet => ({
  id: open.id,
  name: open.name,
  createdAt: open.createdAt,
  updatedAt: Date.now(),
  settings,
  tracks: toSavedTracks(tracks),
  totalDuration,
});

/** "Friday Aufguss" → "Friday Aufguss (2)" if that name is taken. */
function copyName(name: string, sets: SavedSet[]): string {
  const taken = new Set(sets.map((s) => s.name));
  let n = 2;
  while (taken.has(`${name} (${n})`)) n++;
  return `${name} (${n})`;
}

function describeSaveError(err: unknown): string {
  if (err instanceof DOMException && err.name === 'QuotaExceededError') {
    return "There isn't enough space on this device to save these songs.";
  }
  return err instanceof Error ? err.message : String(err);
}

export function useHeatwave() {
  const engineRef = useRef<EngineClient | null>(null);
  const engine = () => (engineRef.current ??= new EngineClient());

  const [tracks, setTracks] = useState<TrackItem[]>([]);
  const [settings, setSettings] = useState<PlanSettings>(DEFAULT_SETTINGS);
  const [mix, setMix] = useState<MixState>({ status: 'idle' });
  const [mp3, setMp3] = useState<ExportState>({ status: 'idle' });
  const [notice, setNotice] = useState<string | null>(null);

  // Saved sets.
  const [store, setStore] = useState<SetStore | null | undefined>(undefined);
  const [library, setLibrary] = useState<SavedSet[]>([]);
  const [openSet, setOpenSet] = useState<OpenSetInfo | null>(null);
  const [saveState, setSaveState] = useState<SaveState>({ status: 'idle' });
  /** True until the last-opened set (if any) has been reopened at startup. */
  const [restoring, setRestoring] = useState(true);
  const lastSnapshot = useRef('');
  const [importState, setImportState] = useState<ImportState>({ status: 'idle' });

  const decodeQueue = useRef<Promise<void>>(Promise.resolve());
  const renderJob = useRef<RenderJob | null>(null);
  const autoRender = useRef(false);
  /** Ids of the tracks in the workspace, updated immediately (async work checks it). */
  const liveIds = useRef(new Set<string>());

  const updateTrack = useCallback((id: string, patch: Partial<TrackItem>) => {
    setTracks((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

  /** Read, fingerprint, decode and analyse files one at a time (keeps memory predictable on phones). */
  const enqueueDecode = useCallback(
    (items: TrackItem[]) => {
      for (const item of items) {
        liveIds.current.add(item.id);
        decodeQueue.current = decodeQueue.current.then(async () => {
          if (!liveIds.current.has(item.id)) return;
          try {
            const data = await item.file.arrayBuffer();
            const audioKey = item.audioKey ?? (await fingerprint(data, item.file));
            const pcm = await decodeAudioBuffer(data);
            const analysis = await engine().addTrack(item.id, pcm);
            if (!liveIds.current.has(item.id)) {
              engine().removeTrack(item.id);
              return;
            }
            updateTrack(item.id, { status: 'ready', analysis, audioKey });
          } catch (err) {
            updateTrack(item.id, { status: 'error', error: err instanceof Error ? err.message : String(err) });
          }
        });
      }
    },
    [updateTrack],
  );

  const tracksRef = useRef(tracks);
  // Async work (imports) needs to know what's in the workspace when it finishes.
  const unsavedRef = useRef(false);
  const openSetIdRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    tracksRef.current = tracks;
    unsavedRef.current = !openSet && tracks.length > 0;
    openSetIdRef.current = openSet?.id ?? null;
  }, [tracks, openSet]);

  const removeTrack = useCallback((id: string) => {
    liveIds.current.delete(id);
    setTracks((prev) => prev.filter((t) => t.id !== id));
    engine().removeTrack(id);
  }, []);

  const moveTrack = useCallback((fromId: string, toId: string) => {
    setTracks((prev) => {
      const from = prev.findIndex((t) => t.id === fromId);
      const to = prev.findIndex((t) => t.id === toId);
      if (from < 0 || to < 0 || from === to) return prev;
      const next = prev.slice();
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }, []);

  const updateSettings = useCallback((patch: Partial<PlanSettings>) => setSettings((s) => ({ ...s, ...patch })), []);

  const readyTracks = useMemo(() => tracks.filter((t) => t.status === 'ready' && t.analysis), [tracks]);
  const planInputs = useMemo(
    () =>
      readyTracks.map((t) => ({
        id: t.id,
        analysis: t.analysis!,
        windowStart: t.windowStart,
        trimStart: t.trimStart,
        trimEnd: t.trimEnd,
      })),
    [readyTracks],
  );
  const plan = useMemo(() => planMix(planInputs, settings), [planInputs, settings]);
  const busy = tracks.some((t) => t.status === 'loading');
  const currentKey = useMemo(() => planKey(plan), [plan]);
  const isStale = mix.status === 'ready' && mix.key !== currentKey;
  const hasTrims = tracks.some((t) => t.trimStart !== null || t.trimEnd !== null);

  // Pointer handlers need the latest plan and settings without re-subscribing on every change.
  const planRef = useRef(plan);
  const settingsRef = useRef(settings);
  useLayoutEffect(() => {
    planRef.current = plan;
    settingsRef.current = settings;
  }, [plan, settings]);

  /**
   * Slide the used part of a song. With a target length this picks where the excerpt sits;
   * in custom/full mode it moves the song's trims, keeping the length.
   */
  const moveWindow = useCallback(
    (id: string, start: number) => {
      if (settingsRef.current.mode.kind === 'target') {
        updateTrack(id, { windowStart: start });
        return;
      }
      const seg = planRef.current.segments.find((s) => s.id === id);
      if (!seg) return;
      updateTrack(id, { trimStart: start, trimEnd: start + (seg.srcEnd - seg.srcStart) });
    },
    [updateTrack],
  );

  /**
   * Move one edge of a song's used part. The first time this happens with a target length,
   * every song keeps exactly the part it plays now, and the set switches to custom length:
   * from then on the total is whatever the trims add up to.
   */
  const trimTrack = useCallback((id: string, edge: 'start' | 'end', value: number) => {
    const freeze = settingsRef.current.mode.kind === 'target';
    const segments = new Map(planRef.current.segments.map((s) => [s.id, s]));
    setTracks((prev) =>
      prev.map((t) => {
        let next = t;
        const seg = segments.get(t.id);
        if (freeze && seg) next = { ...t, trimStart: seg.srcStart, trimEnd: seg.srcEnd, windowStart: null };
        if (t.id === id) next = { ...next, ...(edge === 'start' ? { trimStart: value } : { trimEnd: value }) };
        return next;
      }),
    );
    if (freeze) setSettings((s) => ({ ...s, mode: { kind: 'full' } }));
  }, []);

  const resetTrack = useCallback(
    (id: string) => updateTrack(id, { windowStart: null, trimStart: null, trimEnd: null }),
    [updateTrack],
  );

  const resetAllTrims = useCallback(() => {
    setTracks((prev) => prev.map((t) => ({ ...t, windowStart: null, trimStart: null, trimEnd: null })));
  }, []);

  const createMix = useCallback(() => {
    if (plan.segments.length === 0) return;
    renderJob.current?.cancel();
    setMix((prev) => {
      if (prev.status === 'ready') URL.revokeObjectURL(prev.url);
      return { status: 'rendering', progress: 0 };
    });
    setMp3({ status: 'idle' });
    const meta: TrackMeta[] = readyTracks.map(({ id, name, color }) => ({ id, name, color }));
    const job = engine().render(plan, 'wav', (progress) =>
      setMix((prev) => (prev.status === 'rendering' ? { status: 'rendering', progress } : prev)),
    );
    renderJob.current = job;
    job.promise.then(
      (blob) => {
        if (renderJob.current !== job) return;
        renderJob.current = null;
        setMix({ status: 'ready', blob, url: URL.createObjectURL(blob), plan, key: planKey(plan), tracks: meta });
      },
      (err: Error) => {
        if (err.name === 'AbortError') return;
        setMix({ status: 'error', message: err.message });
      },
    );
  }, [plan, readyTracks]);

  const exportMp3 = useCallback(async (): Promise<Blob | null> => {
    if (mix.status !== 'ready') return null;
    const missing = mix.plan.segments.some((s) => !liveIds.current.has(s.id));
    if (missing) {
      setMp3({ status: 'error', message: 'A track in this mix was removed. Update the mix first.' });
      return null;
    }
    setMp3({ status: 'encoding', progress: 0 });
    try {
      const blob = await engine().render(mix.plan, 'mp3', (progress) => setMp3({ status: 'encoding', progress })).promise;
      setMp3({ status: 'idle' });
      return blob;
    } catch (err) {
      setMp3({ status: 'error', message: err instanceof Error ? err.message : String(err) });
      return null;
    }
  }, [mix]);

  /** Empties the workspace (tracks, mix, pending work) before opening or starting a set. */
  const clearWorkspace = useCallback(() => {
    renderJob.current?.cancel();
    renderJob.current = null;
    setMix((prev) => {
      if (prev.status === 'ready') URL.revokeObjectURL(prev.url);
      return { status: 'idle' };
    });
    setMp3({ status: 'idle' });
    setNotice(null);
    for (const id of liveIds.current) engine().removeTrack(id);
    liveIds.current.clear();
    autoRender.current = false;
  }, []);

  /** Puts a set's songs and settings in the workspace; `open` is its saved identity, if it has one. */
  const applySet = useCallback(
    (set: Pick<SavedSet, 'name' | 'settings' | 'tracks'>, audio: ReadonlyMap<string, File>, open: OpenSetInfo | null) => {
      clearWorkspace();
      const items: TrackItem[] = set.tracks.map((t) => {
        const file = audio.get(t.audioKey);
        return {
          id: newId(),
          file: file ?? new File([], t.name),
          name: t.name,
          color: t.color,
          status: file ? 'loading' : 'error',
          error: file ? undefined : 'The audio for this song is missing.',
          audioKey: t.audioKey,
          windowStart: t.windowStart,
          trimStart: t.trimStart,
          trimEnd: t.trimEnd,
        };
      });
      const nextSettings = normalizeSettings(set.settings);
      setTracks(items);
      setSettings(nextSettings);
      setOpenSet(open);
      lastSnapshot.current = open ? snapshotOf(open.name, nextSettings, set.tracks) : '';
      setSaveState({ status: open ? 'saved' : 'idle' });
      rememberLastSet(open?.id ?? null);
      // Rebuild the mix as soon as the songs are read, so the set is ready to play.
      autoRender.current = true;
      enqueueDecode(items.filter((i) => i.status === 'loading'));
    },
    [clearWorkspace, enqueueDecode],
  );

  const loadSet = useCallback(
    async (s: SetStore, id: string) => {
      const set = await s.get(id);
      if (!set) return;
      const audio = await s.loadAudio(set.tracks.map((t) => t.audioKey));
      applySet(set, audio, { id: set.id, name: set.name, createdAt: set.createdAt });
    },
    [applySet],
  );

  const openSavedSet = useCallback((id: string) => (store ? loadSet(store, id) : Promise.resolve()), [store, loadSet]);

  /** Start saving the current songs as a new set; from then on changes are saved automatically. */
  const saveAs = useCallback(
    (name: string) => {
      if (!store) return;
      requestPersistentStorage();
      const info = { id: newId('s'), name: name.trim() || 'Untitled set', createdAt: Date.now() };
      lastSnapshot.current = '';
      setOpenSet(info);
      setSaveState({ status: 'saving' });
      rememberLastSet(info.id);
    },
    [store],
  );

  const renameOpenSet = useCallback((name: string) => {
    setOpenSet((current) => (current ? { ...current, name: name.trim() || current.name } : current));
  }, []);

  const newSet = useCallback(() => {
    clearWorkspace();
    setTracks([]);
    setSettings(DEFAULT_SETTINGS);
    setOpenSet(null);
    setSaveState({ status: 'idle' });
    lastSnapshot.current = '';
    rememberLastSet(null);
  }, [clearWorkspace]);

  const deleteSavedSet = useCallback(
    async (id: string) => {
      if (!store) return;
      await store.delete(id);
      if (openSet?.id === id) {
        setOpenSet(null);
        setSaveState({ status: 'idle' });
        rememberLastSet(null);
      }
      setLibrary(await store.list());
    },
    [store, openSet],
  );

  /** Packs a saved set and its songs into one file, for moving it to another device. */
  const exportSetFile = useCallback(
    async (id: string): Promise<File> => {
      if (!store) throw new Error("Saving sets isn't available in this browser.");
      // For the open set use what's on screen, so a change made a moment ago is included.
      const live = openSet?.id === id && !busy ? recordOf(openSet, settings, tracks, plan.totalDuration) : null;
      const record = live ?? (await store.get(id));
      if (!record) throw new Error('This set is no longer saved on this device.');
      const audio = live ? filesOf(tracks) : await store.loadAudio(record.tracks.map((t) => t.audioKey));
      const blob = await buildSetFile(record, audio);
      return new File([blob], setFileName(record.name), { type: 'application/zip' });
    },
    [store, openSet, busy, settings, tracks, plan.totalDuration],
  );

  /** Saves an imported set on this device, then opens it, unless that would throw away unsaved songs. */
  const keepImported = useCallback(
    async (incoming: ImportedSet, target: OpenSetInfo, alreadyHere = false) => {
      if (!store) return;
      try {
        if (!alreadyHere) {
          requestPersistentStorage();
          const record: SavedSet = {
            ...target,
            updatedAt: Date.now(),
            settings: incoming.settings,
            tracks: incoming.tracks,
            totalDuration: incoming.totalDuration,
          };
          await store.save(record, incoming.files);
          setLibrary(await store.list());
        }
        const what = alreadyHere ? `“${target.name}” is already on this device` : `Imported “${target.name}”`;
        if (alreadyHere && openSetIdRef.current === target.id) {
          setImportState({ status: 'idle' });
          setNotice(`${what}, and open now.`);
        } else if (unsavedRef.current) {
          setImportState({ status: 'done', message: `${what}. Your current songs aren't saved, so it's waiting in My sets.` });
        } else {
          setImportState({ status: 'idle' });
          await loadSet(store, target.id);
          setNotice(`${what}.`);
        }
      } catch (err) {
        setImportState({ status: 'error', message: describeSaveError(err) });
      }
    },
    [store, loadSet],
  );

  /** Reads a set file from another device and adds the set here. */
  const importSetFile = useCallback(
    async (file: File) => {
      setImportState({ status: 'reading', fileName: file.name });
      let incoming: ImportedSet;
      try {
        incoming = await readSetFile(file);
      } catch (err) {
        const message = err instanceof SetFileError ? err.message : `This file couldn't be read: ${describeSaveError(err)}`;
        setImportState({ status: 'error', message });
        return;
      }
      if (!store) {
        // This browser can't keep sets, but the set can still be used right now.
        setImportState({ status: 'idle' });
        applySet(incoming, incoming.files, null);
        setNotice(`Opened “${incoming.name}”. This browser can't save sets, so it won't be kept after you close the page.`);
        return;
      }
      try {
        const existing = incoming.id ? await store.get(incoming.id) : undefined;
        if (!existing) {
          await keepImported(incoming, { id: incoming.id ?? newId('s'), name: incoming.name, createdAt: incoming.createdAt });
        } else if (sameSet(existing, incoming)) {
          await keepImported(incoming, existing, true);
        } else {
          setImportState({ status: 'conflict', incoming, existing });
        }
      } catch (err) {
        setImportState({ status: 'error', message: describeSaveError(err) });
      }
    },
    [store, applySet, keepImported],
  );

  /** Answers the "already on this device" question. */
  const resolveImport = useCallback(
    (choice: 'replace' | 'copy' | 'cancel') => {
      if (importState.status !== 'conflict' || choice === 'cancel') {
        setImportState({ status: 'idle' });
        return;
      }
      const { incoming, existing } = importState;
      setImportState({ status: 'reading', fileName: '' });
      if (choice === 'replace') {
        void keepImported(incoming, { id: existing.id, name: incoming.name, createdAt: existing.createdAt });
      } else {
        void keepImported(incoming, { id: newId('s'), name: copyName(incoming.name, library), createdAt: Date.now() });
      }
    },
    [importState, keepImported, library],
  );

  const addFiles = useCallback(
    (files: File[]) => {
      // A set file from another device: import it instead of adding songs.
      const setFile = files.find(isSetFile);
      if (setFile) {
        void importSetFile(setFile);
        return;
      }
      const audio = files.filter(isAudioFile);
      const skippedType = files.length - audio.length;
      const room = MAX_TRACKS - liveIds.current.size;
      const accepted = audio.slice(0, Math.max(0, room));
      const messages: string[] = [];
      if (skippedType > 0) messages.push(`${skippedType} file${skippedType > 1 ? 's' : ''} skipped (not audio).`);
      if (audio.length > accepted.length) messages.push(`A set can hold up to ${MAX_TRACKS} tracks.`);
      setNotice(messages.length ? messages.join(' ') : null);
      if (accepted.length === 0) return;

      const used = new Set(tracksRef.current.map((t) => t.color));
      const items: TrackItem[] = accepted.map((file) => {
        const color = TRACK_COLORS.find((c) => !used.has(c)) ?? TRACK_COLORS[used.size % TRACK_COLORS.length];
        used.add(color);
        return {
          id: newId(),
          file,
          name: trackTitle(file.name),
          color,
          status: 'loading',
          audioKey: null,
          windowStart: null,
          trimStart: null,
          trimEnd: null,
        };
      });
      setTracks((prev) => [...prev, ...items]);
      enqueueDecode(items);
    },
    [enqueueDecode, importSetFile],
  );

  // Open the store, list saved sets and reopen the set that was open last time.
  useEffect(() => {
    let active = true;
    void SetStore.open().then(async (s) => {
      if (!active) return;
      setStore(s);
      try {
        if (!s) return;
        const sets = await s.list();
        if (!active) return;
        setLibrary(sets);
        const last = lastSetId();
        if (last && liveIds.current.size === 0 && sets.some((x) => x.id === last)) await loadSet(s, last);
      } finally {
        if (active) setRestoring(false);
      }
    });
    return () => {
      active = false;
    };
  }, [loadSet]);

  // Autosave the open set shortly after any change.
  useEffect(() => {
    if (!store || !openSet || busy) return;
    const record = recordOf(openSet, settings, tracks, plan.totalDuration);
    const snapshot = snapshotOf(openSet.name, settings, record.tracks);
    if (snapshot === lastSnapshot.current) return;
    const files = filesOf(tracks);
    const handle = setTimeout(async () => {
      setSaveState({ status: 'saving' });
      try {
        await store.save(record, files);
        lastSnapshot.current = snapshot;
        setSaveState({ status: 'saved' });
        setLibrary(await store.list());
      } catch (err) {
        setSaveState({ status: 'error', message: describeSaveError(err) });
      }
    }, 400);
    return () => clearTimeout(handle);
  }, [store, openSet, tracks, settings, busy, plan.totalDuration]);

  // After opening a saved set, build its mix once every song has been read.
  useEffect(() => {
    if (!autoRender.current || busy) return;
    autoRender.current = false;
    // Decoding finishes asynchronously, so the effect is the moment the set becomes playable.
    // eslint-disable-next-line react/set-state-in-effect
    if (plan.segments.length > 0 && (plan.feasible || settings.mode.kind === 'full')) createMix();
  }, [busy, plan, settings.mode.kind, createMix]);

  // Free the mix's memory when the page goes away.
  useEffect(() => () => renderJob.current?.cancel(), []);

  return {
    tracks,
    settings,
    plan,
    busy,
    mix,
    isStale,
    mp3,
    notice,
    hasTrims,
    dismissNotice: () => setNotice(null),
    addFiles,
    removeTrack,
    moveTrack,
    moveWindow,
    trimTrack,
    resetTrack,
    resetAllTrims,
    updateSettings,
    createMix,
    exportMp3,
    // Saved sets
    storageAvailable: store !== null,
    restoring,
    library,
    openSet,
    saveState,
    hasUnsavedWork: !openSet && tracks.length > 0,
    saveAs,
    renameOpenSet,
    openSavedSet,
    newSet,
    deleteSavedSet,
    // Moving sets between devices
    exportSetFile,
    importSetFile,
    importState,
    resolveImport,
    dismissImport: () => setImportState({ status: 'idle' }),
  };
}
