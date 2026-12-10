import { excerptLoudness } from './loudness';
import type { LengthMode, MixPlan, PlanSettings, PlanTrackInput, PlannedSegment } from './types';

/** Most songs one set can hold. */
export const MAX_TRACKS = 8;
/** Each track keeps at least this much (or all of it, if shorter) when the set has to be shortened. */
export const MIN_KEEP_SECONDS = 60;
export const MAX_FADE_SECONDS = 15;
export const MAX_PAUSE_SECONDS = 10;
/** Shortest excerpt a user can trim a song down to. */
export const MIN_TRIM_SECONDS = 10;
/** Tiny fades where the set starts or ends on a song's natural start/end, only to avoid clicks. */
const CLICK_GUARD_IN = 0.02;
const CLICK_GUARD_OUT = 0.3;
const MAX_BOOST_DB = 15;
const MAX_CUT_DB = -30;

export const DEFAULT_SETTINGS: PlanSettings = {
  mode: { kind: 'target', seconds: 12 * 60 },
  fadeLength: 4,
  pause: 1,
  endFade: 10,
  keepLastEnding: true,
  matchLoudness: true,
  targetLufs: -14,
};

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/**
 * Settings read from storage or a set file, made safe: missing or out-of-range values fall
 * back to the defaults or the nearest allowed value.
 */
export function normalizeSettings(raw: unknown): PlanSettings {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  const num = (v: unknown, fallback: number, lo: number, hi: number) =>
    typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : fallback;
  const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);
  const m = (s.mode && typeof s.mode === 'object' ? s.mode : {}) as Record<string, unknown>;
  const mode: LengthMode =
    m.kind === 'full'
      ? { kind: 'full' }
      : m.kind === 'target'
        ? { kind: 'target', seconds: num(m.seconds, 12 * 60, 60, 3 * 3600) }
        : d.mode;
  return {
    mode,
    fadeLength: num(s.fadeLength, d.fadeLength, 0, MAX_FADE_SECONDS),
    pause: num(s.pause, d.pause, 0, MAX_PAUSE_SECONDS),
    endFade: num(s.endFade, d.endFade, 0, 2 * MAX_FADE_SECONDS),
    keepLastEnding: bool(s.keepLastEnding, d.keepLastEnding),
    matchLoudness: bool(s.matchLoudness, d.matchLoudness),
    targetLufs: num(s.targetLufs, d.targetLufs, -30, -6),
  };
}

/**
 * Decide how many seconds to remove from each track to shed `excess` seconds in total.
 * Longer tracks give up more: removal is shared in proportion to how much of each track
 * lies above its minimum keep length, so short songs stay (nearly) whole.
 */
export function allocateCuts(lengths: number[], excess: number): number[] {
  if (excess <= 0) return lengths.map(() => 0);
  const floors = lengths.map((L) => Math.min(L, MIN_KEEP_SECONDS));
  const room = lengths.map((L, i) => L - floors[i]);
  const roomSum = sum(room);
  if (roomSum >= excess) return room.map((r) => (excess * r) / roomSum);
  // Not enough room above the minimums (lots of tracks): take all of it, then shrink every track evenly.
  const remaining = excess - roomSum;
  const floorSum = sum(floors);
  const share = Math.min(remaining / floorSum, 0.95);
  return lengths.map((_, i) => room[i] + floors[i] * share);
}

/** The part of a song that may be used: the user's trims, or the song minus leading/trailing silence. */
export function trackBounds(track: PlanTrackInput): [number, number] {
  const { contentStart, contentEnd, duration } = track.analysis;
  const minLength = Math.min(MIN_TRIM_SECONDS, duration);
  let lo = clamp(track.trimStart ?? contentStart, 0, duration);
  let hi = clamp(track.trimEnd ?? contentEnd, 0, duration);
  if (hi - lo < minLength) {
    hi = Math.min(duration, lo + minLength);
    lo = Math.max(0, hi - minLength);
  }
  return [lo, hi];
}

/**
 * Lay the songs out one after another: each transition is a fade-out, a short silence,
 * then a fade-in. In a target mode, songs are shortened so the whole set lasts exactly
 * the requested time.
 */
export function planMix(tracks: PlanTrackInput[], settings: PlanSettings): MixPlan {
  if (tracks.length === 0) {
    return { segments: [], totalDuration: 0, naturalDuration: 0, feasible: true, shortfall: 0 };
  }

  const pause = clamp(settings.pause, 0, MAX_PAUSE_SECONDS);
  const fade = clamp(settings.fadeLength, 0, MAX_FADE_SECONDS);
  const pauses = pause * (tracks.length - 1);
  const bounds = tracks.map(trackBounds);
  const available = bounds.map(([lo, hi]) => hi - lo);
  const naturalDuration = sum(available) + pauses;

  let used = available.slice();
  let feasible = true;
  let shortfall = 0;

  if (settings.mode.kind === 'target') {
    const target = settings.mode.seconds;
    if (naturalDuration < target - 0.01) {
      feasible = false;
      shortfall = target - naturalDuration;
    } else {
      const cuts = allocateCuts(available, naturalDuration - target);
      used = available.map((L, i) => L - cuts[i]);
      // Absorb floating-point residue in the last track so the length is exact.
      used[used.length - 1] += target - (sum(used) + pauses);
    }
  }

  const last = tracks.length - 1;
  const segments: PlannedSegment[] = [];
  let cursor = 0;
  tracks.forEach((track, i) => {
    const { analysis } = track;
    const length = used[i];
    const [lo, hi] = bounds[i];
    const trimmed = track.trimStart !== null || track.trimEnd !== null;

    let srcStart: number;
    let windowMin: number;
    let windowMax: number;
    if (settings.mode.kind === 'full') {
      // Custom/full length: exactly the trimmed part. A trimmed part can be slid anywhere in the song.
      srcStart = lo;
      windowMin = trimmed ? 0 : lo;
      windowMax = trimmed ? Math.max(0, analysis.duration - length) : lo;
    } else {
      windowMin = lo;
      windowMax = Math.max(lo, hi - length);
      if (track.windowStart !== null) {
        srcStart = clamp(track.windowStart, windowMin, windowMax);
      } else if (i === last && last > 0 && settings.keepLastEnding) {
        srcStart = windowMax; // drop the beginning, keep the real ending
      } else {
        srcStart = windowMin;
      }
    }
    const srcEnd = srcStart + length;
    const startsMidSong = srcStart > analysis.contentStart + 0.5;
    const endsMidSong = srcEnd < analysis.contentEnd - 0.5;
    const maxFade = length / 3;

    // Between songs: always fade. At the very start/end of the set: fade only if we're
    // entering or leaving a song part-way through; otherwise let it start/end naturally.
    const fadeIn = Math.min(maxFade, i > 0 || startsMidSong ? fade : CLICK_GUARD_IN);
    const fadeOut = Math.min(maxFade, i < last ? fade : endsMidSong ? settings.endFade : CLICK_GUARD_OUT);

    let loudness = excerptLoudness(analysis.hopPowers, srcStart, srcEnd);
    if (!Number.isFinite(loudness)) loudness = analysis.loudness;
    const gainDb =
      settings.matchLoudness && Number.isFinite(loudness)
        ? clamp(settings.targetLufs - loudness, MAX_CUT_DB, MAX_BOOST_DB)
        : 0;

    segments.push({
      id: track.id,
      srcStart,
      srcEnd,
      outStart: cursor,
      fadeIn,
      fadeOut,
      fadeInShape: 'sine',
      fadeOutShape: 'smooth',
      gainDb,
      loudness,
      windowMin,
      windowMax,
      isCut: length < analysis.contentEnd - analysis.contentStart - 0.5,
    });
    cursor += length + (i < last ? pause : 0);
  });

  return {
    segments,
    totalDuration: cursor,
    naturalDuration,
    feasible,
    shortfall,
  };
}
