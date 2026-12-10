import { describe, expect, it } from 'vitest';
import { HOP_SECONDS } from '../../src/engine/loudness';
import { allocateCuts, DEFAULT_SETTINGS, planMix } from '../../src/engine/plan';
import type { PlanSettings, PlanTrackInput, TrackAnalysis } from '../../src/engine/types';

/** A fake analysis with constant loudness, without generating audio. */
function track(id: string, seconds: number, opts: { loudness?: number; start?: number; end?: number } = {}): PlanTrackInput {
  const { loudness = -14, start = 0, end = seconds } = opts;
  const hops = Math.floor(seconds / HOP_SECONDS);
  const power = Math.pow(10, (loudness + 0.691) / 10);
  const analysis: TrackAnalysis = {
    sampleRate: 44100,
    duration: seconds,
    loudness,
    peak: 0.9,
    contentStart: start,
    contentEnd: end,
    hopPowers: new Float32Array(hops).fill(power),
    waveform: new Float32Array(10),
  };
  return { id, analysis, windowStart: null, trimStart: null, trimEnd: null };
}

const minutes = (m: number) => m * 60;
const settings = (overrides: Partial<PlanSettings> = {}): PlanSettings => ({ ...DEFAULT_SETTINGS, ...overrides });

describe('planMix', () => {
  it('keeps everything in full-length mode: fade out, 1 s of silence, fade in', () => {
    const plan = planMix([track('a', 200), track('b', 180), track('c', 240)], settings({ mode: { kind: 'full' } }));
    expect(plan.totalDuration).toBeCloseTo(200 + 180 + 240 + 2 * 1, 6);
    expect(plan.segments.map((s) => s.outStart)).toEqual([0, 201, 382]);
    expect(plan.segments.every((s) => !s.isCut)).toBe(true);
    const [a, b, c] = plan.segments;
    expect(a.fadeOut).toBe(4);
    expect(b.fadeIn).toBe(4);
    expect(b.fadeOut).toBe(4);
    expect(c.fadeIn).toBe(4);
    // Songs never overlap: the next one starts exactly one pause after the previous ends.
    expect(b.outStart - (a.outStart + a.srcEnd - a.srcStart)).toBeCloseTo(1, 9);
    expect(c.outStart - (b.outStart + b.srcEnd - b.srcStart)).toBeCloseTo(1, 9);
  });

  it('uses the chosen pause and fade lengths', () => {
    const plan = planMix(
      [track('a', 200), track('b', 180)],
      settings({ mode: { kind: 'full' }, pause: 2.5, fadeLength: 6 }),
    );
    const [a, b] = plan.segments;
    expect(b.outStart - (a.srcEnd - a.srcStart)).toBeCloseTo(2.5, 9);
    expect(a.fadeOut).toBe(6);
    expect(b.fadeIn).toBe(6);
    expect(plan.totalDuration).toBeCloseTo(382.5, 9);
  });

  for (const target of [12, 13, 14, 15]) {
    it(`hits exactly ${target} minutes`, () => {
      const plan = planMix(
        [track('a', 250), track('b', 300), track('c', 210), track('d', 280)],
        settings({ mode: { kind: 'target', seconds: minutes(target) } }),
      );
      expect(plan.feasible).toBe(true);
      expect(plan.totalDuration).toBeCloseTo(minutes(target), 6);
      const last = plan.segments[3];
      expect(last.outStart + last.srcEnd - last.srcStart).toBeCloseTo(minutes(target), 6);
    });
  }

  it('cuts the ends of earlier tracks and the start of the last one', () => {
    const plan = planMix(
      [track('a', 240, { start: 1, end: 238 }), track('b', 240), track('c', 240), track('d', 240, { end: 236 })],
      settings({ mode: { kind: 'target', seconds: minutes(12) } }),
    );
    const [a, b, , d] = plan.segments;
    expect(a.srcStart).toBe(1); // first track starts at the top (after silence)
    expect(a.srcEnd).toBeLessThan(238);
    expect(b.srcStart).toBe(0);
    expect(d.srcEnd).toBeCloseTo(236, 6); // last track ends on its real ending
    expect(d.srcStart).toBeGreaterThan(0);
    expect(a.fadeIn).toBeLessThan(0.1); // the set starts on the song's natural beginning
    expect(b.fadeIn).toBe(4);
    expect(d.fadeIn).toBe(4);
    expect(d.fadeOut).toBeLessThan(1); // and ends on its natural ending
  });

  it('fades the set out when the last track keeps its start instead', () => {
    const plan = planMix(
      [track('a', 240), track('b', 240), track('c', 240), track('d', 240)],
      settings({ mode: { kind: 'target', seconds: minutes(12) }, keepLastEnding: false }),
    );
    const d = plan.segments[3];
    expect(d.srcStart).toBe(0);
    expect(d.fadeOut).toBe(10);
  });

  it('takes more from long tracks and protects short ones', () => {
    const plan = planMix(
      [track('short', 120), track('long', 480), track('mid', 300)],
      settings({ mode: { kind: 'target', seconds: minutes(12) } }),
    );
    const kept = plan.segments.map((s) => s.srcEnd - s.srcStart);
    const removed = [120, 480, 300].map((L, i) => L - kept[i]);
    expect(removed[1]).toBeGreaterThan(removed[2]);
    expect(removed[2]).toBeGreaterThan(removed[0]);
    expect(kept[0]).toBeGreaterThanOrEqual(100);
    expect(plan.totalDuration).toBeCloseTo(720, 6);
  });

  it('reports a shortfall when the tracks are too short', () => {
    const plan = planMix([track('a', 180), track('b', 180), track('c', 180)], settings({ mode: { kind: 'target', seconds: minutes(12) } }));
    expect(plan.feasible).toBe(false);
    expect(plan.shortfall).toBeCloseTo(720 - (540 + 2), 6);
    expect(plan.totalDuration).toBeCloseTo(540 + 2, 6);
  });

  it('matches loudness to the target', () => {
    const plan = planMix(
      [track('quiet', 300, { loudness: -22 }), track('loud', 300, { loudness: -7 })],
      settings({ mode: { kind: 'full' } }),
    );
    expect(plan.segments[0].gainDb).toBeCloseTo(8, 1);
    expect(plan.segments[1].gainDb).toBeCloseTo(-7, 1);
    const off = planMix([track('quiet', 300, { loudness: -22 })], settings({ matchLoudness: false, mode: { kind: 'full' } }));
    expect(off.segments[0].gainDb).toBe(0);
  });

  it('respects a chosen excerpt position, kept inside the song', () => {
    const tracks = [track('a', 600), track('b', 600)];
    tracks[0].windowStart = 100;
    tracks[1].windowStart = 9999;
    const plan = planMix(tracks, settings({ mode: { kind: 'target', seconds: minutes(12) } }));
    const [a, b] = plan.segments;
    expect(a.srcStart).toBe(100);
    expect(a.fadeIn).toBeGreaterThan(1); // starts mid-song, so it fades in
    expect(b.srcEnd).toBeCloseTo(600, 6);
    expect(b.srcStart).toBe(b.windowMax);
  });

  it('shortens fades for very short tracks', () => {
    const plan = planMix([track('a', 9), track('b', 300)], settings({ mode: { kind: 'full' } }));
    expect(plan.segments[0].fadeOut).toBeCloseTo(3, 6);
    expect(plan.segments[1].fadeIn).toBe(4);
  });

  it('handles a single track', () => {
    const plan = planMix([track('a', 900)], settings({ mode: { kind: 'target', seconds: minutes(12) } }));
    expect(plan.totalDuration).toBeCloseTo(720, 6);
    expect(plan.segments[0].srcStart).toBe(0);
    expect(plan.segments[0].fadeOut).toBe(10);
  });
});

describe('user trims', () => {
  it('plays exactly the trimmed parts in full/custom mode', () => {
    const tracks = [track('a', 200), track('b', 180), track('c', 240)];
    tracks[0].trimEnd = 150;
    tracks[1].trimStart = 20;
    tracks[1].trimEnd = 120;
    const plan = planMix(tracks, settings({ mode: { kind: 'full' } }));
    const [a, b, c] = plan.segments;
    expect([a.srcStart, a.srcEnd]).toEqual([0, 150]);
    expect([b.srcStart, b.srcEnd]).toEqual([20, 120]);
    expect([c.srcStart, c.srcEnd]).toEqual([0, 240]);
    expect(plan.totalDuration).toBeCloseTo(150 + 100 + 240 + 2, 9);
    expect(a.isCut && b.isCut && !c.isCut).toBe(true);
  });

  it('lets a trimmed part slide anywhere in the song, but not an untrimmed one', () => {
    const tracks = [track('a', 200), track('b', 180)];
    tracks[0].trimStart = 30;
    tracks[0].trimEnd = 90;
    const [a, b] = planMix(tracks, settings({ mode: { kind: 'full' } })).segments;
    expect([a.windowMin, a.windowMax]).toEqual([0, 140]);
    expect(b.windowMax - b.windowMin).toBe(0);
  });

  it('fits a target length inside the trims', () => {
    const tracks = [track('a', 400), track('b', 400)];
    tracks[0].trimStart = 50;
    tracks[0].trimEnd = 350;
    const plan = planMix(tracks, settings({ mode: { kind: 'target', seconds: 600 } }));
    const [a, b] = plan.segments;
    expect(plan.totalDuration).toBeCloseTo(600, 6);
    expect(a.srcStart).toBe(50);
    expect(a.srcEnd).toBeLessThanOrEqual(350);
    expect(b.srcEnd).toBeCloseTo(400, 6);
  });

  it('reports a shortfall when trims make the set too short for the target', () => {
    const tracks = [track('a', 400), track('b', 400)];
    tracks[0].trimEnd = 100;
    tracks[1].trimEnd = 100;
    const plan = planMix(tracks, settings({ mode: { kind: 'target', seconds: 720 } }));
    expect(plan.feasible).toBe(false);
    expect(plan.shortfall).toBeCloseTo(720 - 201, 6);
  });

  it('keeps a trimmed part at least 10 s long and inside the file', () => {
    const t = track('a', 200);
    t.trimStart = 195;
    t.trimEnd = 190;
    const [a] = planMix([t], settings({ mode: { kind: 'full' } })).segments;
    expect(a.srcEnd).toBeLessThanOrEqual(200);
    expect(a.srcEnd - a.srcStart).toBeCloseTo(10, 9);
  });
});

describe('allocateCuts', () => {
  it('shares the cut by room above the 60 s minimum', () => {
    expect(allocateCuts([60, 160, 260], 150)).toEqual([0, 50, 100]);
  });
  it('removes nothing when nothing needs removing', () => {
    expect(allocateCuts([100, 200], 0)).toEqual([0, 0]);
  });
});
