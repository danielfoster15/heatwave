import { excerptLoudness } from './loudness';
import type { MixPlan, PlanSettings, PlanTrackInput, PlannedSegment } from './types';

/** Each track keeps at least this much (or all of it, if shorter) when the set has to be shortened. */
export const MIN_KEEP_SECONDS = 60;
export const MAX_CROSSFADE_SECONDS = 20;
/** Fade used when the mix starts part-way into a song. */
const MID_SONG_FADE_IN = 3;
/** Tiny fades where a song starts/ends naturally, only to avoid clicks. */
const CLICK_GUARD_IN = 0.02;
const CLICK_GUARD_OUT = 0.3;
const MAX_BOOST_DB = 15;
const MAX_CUT_DB = -30;

export const DEFAULT_SETTINGS: PlanSettings = {
  mode: { kind: 'target', seconds: 12 * 60 },
  crossfade: 8,
  endFade: 10,
  keepLastEnding: true,
  matchLoudness: true,
  targetLufs: -14,
};

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** Crossfade between track i and i+1: the requested length, but never more than a third of either excerpt. */
function crossfades(lengths: number[], requested: number): number[] {
  const x = Math.max(0, Math.min(requested, MAX_CROSSFADE_SECONDS));
  const out: number[] = [];
  for (let i = 0; i + 1 < lengths.length; i++) {
    out.push(Math.min(x, lengths[i] / 3, lengths[i + 1] / 3));
  }
  return out;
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

export function planMix(tracks: PlanTrackInput[], settings: PlanSettings): MixPlan {
  if (tracks.length === 0) {
    return { segments: [], totalDuration: 0, naturalDuration: 0, feasible: true, shortfall: 0 };
  }

  const contentLengths = tracks.map((t) => Math.max(0, t.analysis.contentEnd - t.analysis.contentStart));
  const naturalFades = crossfades(contentLengths, settings.crossfade);
  const naturalDuration = sum(contentLengths) - sum(naturalFades);

  let used = contentLengths.slice();
  let fades = naturalFades;
  let feasible = true;
  let shortfall = 0;

  if (settings.mode.kind === 'target') {
    const target = settings.mode.seconds;
    if (naturalDuration < target - 0.01) {
      feasible = false;
      shortfall = target - naturalDuration;
    } else {
      // Crossfade lengths depend on excerpt lengths; a couple of passes settle them.
      for (let pass = 0; pass < 4; pass++) {
        const excess = sum(contentLengths) - sum(fades) - target;
        const cuts = allocateCuts(contentLengths, excess);
        used = contentLengths.map((L, i) => L - cuts[i]);
        const next = crossfades(used, settings.crossfade);
        if (next.every((x, i) => Math.abs(x - fades[i]) < 1e-9)) break;
        fades = next;
      }
      // Absorb floating-point residue in the last track so the length is exact.
      const total = sum(used) - sum(fades);
      used[used.length - 1] += target - total;
    }
  }

  const last = tracks.length - 1;
  const segments: PlannedSegment[] = [];
  let cursor = 0;
  tracks.forEach((track, i) => {
    const { analysis } = track;
    const length = used[i];
    const windowMin = analysis.contentStart;
    const windowMax = Math.max(windowMin, analysis.contentEnd - length);

    let srcStart: number;
    if (track.windowStart !== null) {
      srcStart = Math.min(windowMax, Math.max(windowMin, track.windowStart));
    } else if (i === last && last > 0 && settings.keepLastEnding) {
      srcStart = windowMax; // drop the beginning, keep the real ending
    } else {
      srcStart = windowMin;
    }
    const srcEnd = srcStart + length;
    const startsMidSong = srcStart > analysis.contentStart + 0.5;
    const endsMidSong = srcEnd < analysis.contentEnd - 0.5;

    const fadeIn =
      i > 0 ? fades[i - 1] : startsMidSong ? Math.min(MID_SONG_FADE_IN, length / 4) : CLICK_GUARD_IN;
    const fadeOut =
      i < last ? fades[i] : endsMidSong ? Math.min(settings.endFade, length / 3) : CLICK_GUARD_OUT;

    let loudness = excerptLoudness(analysis.hopPowers, srcStart, srcEnd);
    if (!Number.isFinite(loudness)) loudness = analysis.loudness;
    const gainDb =
      settings.matchLoudness && Number.isFinite(loudness)
        ? Math.max(MAX_CUT_DB, Math.min(MAX_BOOST_DB, settings.targetLufs - loudness))
        : 0;

    segments.push({
      id: track.id,
      srcStart,
      srcEnd,
      outStart: cursor,
      fadeIn,
      fadeOut,
      fadeInShape: i > 0 ? 'equal-power' : 'smooth',
      fadeOutShape: i < last ? 'equal-power' : 'smooth',
      gainDb,
      loudness,
      windowMin,
      windowMax,
      isCut: length < contentLengths[i] - 0.5,
    });
    cursor += length - (i < last ? fades[i] : 0);
  });

  return {
    segments,
    totalDuration: cursor,
    naturalDuration,
    feasible,
    shortfall,
  };
}
