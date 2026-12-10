import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { decodeAudioFile } from './audio/decode';
import { EngineClient, type RenderJob } from './audio/engineClient';
import { DEFAULT_SETTINGS, planMix } from './engine/plan';
import type { MixPlan, PlanSettings, TrackAnalysis } from './engine/types';
import { TRACK_COLORS, trackTitle } from './ui/format';

export const MAX_TRACKS = 8;
export const LENGTH_OPTIONS = [12, 13, 14, 15];

export interface TrackItem {
  id: string;
  file: File;
  name: string;
  color: string;
  status: 'loading' | 'ready' | 'error';
  error?: string;
  analysis?: TrackAnalysis;
  /** User-chosen start of the used excerpt (seconds), or null for automatic. */
  windowStart: number | null;
}

export interface TrackMeta {
  id: string;
  name: string;
  color: string;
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

const AUDIO_EXTENSIONS = /\.(mp3|wav|wave|flac|ogg|oga|opus|m4a|mp4|aac|aif|aiff|caf|webm|weba)$/i;
export const ACCEPT_ATTR = 'audio/*,.mp3,.wav,.flac,.ogg,.oga,.opus,.m4a,.aac,.aif,.aiff,.caf,.webm';

const isAudioFile = (file: File) => file.type.startsWith('audio/') || AUDIO_EXTENSIONS.test(file.name);

let idCounter = 0;
const newId = () => `t${Date.now().toString(36)}${(idCounter++).toString(36)}`;

/** A compact fingerprint of everything that affects the rendered audio. */
export function planKey(plan: MixPlan): string {
  const r = (x: number) => Math.round(x * 1000);
  return JSON.stringify(
    plan.segments.map((s) => [s.id, r(s.srcStart), r(s.srcEnd), r(s.outStart), r(s.fadeIn), r(s.fadeOut), r(s.gainDb), s.fadeInShape, s.fadeOutShape]),
  );
}

export function useHeatwave() {
  const engineRef = useRef<EngineClient | null>(null);
  const engine = () => (engineRef.current ??= new EngineClient());

  const [tracks, setTracks] = useState<TrackItem[]>([]);
  // Latest track list for async callbacks (decoding finishes long after the click that started it).
  const tracksRef = useRef(tracks);
  useLayoutEffect(() => {
    tracksRef.current = tracks;
  }, [tracks]);
  const [settings, setSettings] = useState<PlanSettings>(DEFAULT_SETTINGS);
  const [mix, setMix] = useState<MixState>({ status: 'idle' });
  const [mp3, setMp3] = useState<ExportState>({ status: 'idle' });
  const [notice, setNotice] = useState<string | null>(null);
  const decodeQueue = useRef<Promise<void>>(Promise.resolve());
  const renderJob = useRef<RenderJob | null>(null);

  const updateTrack = useCallback((id: string, patch: Partial<TrackItem>) => {
    setTracks((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

  const addFiles = useCallback(
    (files: File[]) => {
      const audio = files.filter(isAudioFile);
      const skippedType = files.length - audio.length;
      const room = MAX_TRACKS - tracksRef.current.length;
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
        return { id: newId(), file, name: trackTitle(file.name), color, status: 'loading', windowStart: null };
      });
      setTracks((prev) => [...prev, ...items]);

      // Decode one file at a time to keep memory use predictable on phones.
      for (const item of items) {
        decodeQueue.current = decodeQueue.current.then(async () => {
          if (!tracksRef.current.some((t) => t.id === item.id)) return;
          try {
            const pcm = await decodeAudioFile(item.file);
            const analysis = await engine().addTrack(item.id, pcm);
            if (!tracksRef.current.some((t) => t.id === item.id)) {
              engine().removeTrack(item.id);
              return;
            }
            updateTrack(item.id, { status: 'ready', analysis });
          } catch (err) {
            updateTrack(item.id, { status: 'error', error: err instanceof Error ? err.message : String(err) });
          }
        });
      }
    },
    [updateTrack],
  );

  const removeTrack = useCallback((id: string) => {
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

  const setWindowStart = useCallback((id: string, windowStart: number | null) => updateTrack(id, { windowStart }), [updateTrack]);

  const updateSettings = useCallback((patch: Partial<PlanSettings>) => setSettings((s) => ({ ...s, ...patch })), []);

  const readyTracks = useMemo(() => tracks.filter((t) => t.status === 'ready' && t.analysis), [tracks]);
  const planInputs = useMemo(
    () => readyTracks.map((t) => ({ id: t.id, analysis: t.analysis!, windowStart: t.windowStart })),
    [readyTracks],
  );
  const plan = useMemo(() => planMix(planInputs, settings), [planInputs, settings]);
  const busy = tracks.some((t) => t.status === 'loading');
  const currentKey = useMemo(() => planKey(plan), [plan]);
  const isStale = mix.status === 'ready' && mix.key !== currentKey;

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
    const missing = mix.plan.segments.some((s) => !tracksRef.current.some((t) => t.id === s.id));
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

  // Free the mix's memory when the page goes away.
  useEffect(() => () => renderJob.current?.cancel(), []);

  // Which lengths can be reached with the current tracks.
  const naturalDuration = plan.naturalDuration;

  return {
    tracks,
    settings,
    plan,
    naturalDuration,
    busy,
    mix,
    isStale,
    mp3,
    notice,
    dismissNotice: () => setNotice(null),
    addFiles,
    removeTrack,
    moveTrack,
    setWindowStart,
    updateSettings,
    createMix,
    exportMp3,
  };
}
