import { describe, expect, it } from 'vitest';
import { analyzeTrack } from '../../src/engine/analysis';
import { computeHopPowers, integratedLoudness } from '../../src/engine/loudness';
import { DEFAULT_SETTINGS, planMix } from '../../src/engine/plan';
import { renderMix } from '../../src/engine/render';
import type { PcmAudio, PlanSettings } from '../../src/engine/types';
import { sine, song, SR } from './helpers';

function render(sources: Record<string, PcmAudio>, settings: Partial<PlanSettings>) {
  const tracks = Object.entries(sources).map(([id, pcm]) => ({ id, analysis: analyzeTrack(pcm), windowStart: null, trimStart: null, trimEnd: null }));
  const plan = planMix(tracks, { ...DEFAULT_SETTINGS, ...settings });
  const chunksL: Float32Array[] = [];
  const chunksR: Float32Array[] = [];
  for (const _ of renderMix(plan, new Map(Object.entries(sources)), SR, (l, r) => {
    chunksL.push(l.slice());
    chunksR.push(r.slice());
  }));
  const join = (chunks: Float32Array[]) => {
    const out = new Float32Array(chunks.reduce((a, c) => a + c.length, 0));
    let o = 0;
    for (const c of chunks) {
      out.set(c, o);
      o += c.length;
    }
    return out;
  };
  return { plan, out: [join(chunksL), join(chunksR)] };
}

describe('renderMix', () => {
  it('produces exactly the planned number of samples', () => {
    const { plan, out } = render(
      { a: song(50, { seed: 1 }), b: song(40, { seed: 2 }), c: song(45, { seed: 3 }) },
      { mode: { kind: 'target', seconds: 100 }, fadeLength: 3 },
    );
    expect(plan.totalDuration).toBeCloseTo(100, 6);
    expect(out[0].length).toBe(100 * SR);
    expect(out[1].length).toBe(100 * SR);
  });

  it('never exceeds the -1 dBFS ceiling, even with large boosts', () => {
    const { out } = render(
      { a: song(30, { level: 0.9, seed: 4 }), b: song(30, { level: 0.02, seed: 5 }) },
      { mode: { kind: 'full' }, targetLufs: -6 },
    );
    const ceiling = Math.pow(10, -1 / 20) + 1e-6;
    let max = 0;
    for (const ch of out) for (const x of ch) max = Math.max(max, Math.abs(x));
    expect(max).toBeLessThanOrEqual(ceiling);
    expect(max).toBeGreaterThan(0.85);
  });

  it('passes quiet audio through untouched and in time', () => {
    const tone = sine(5, 440, 0.25);
    const { out } = render({ a: tone }, { mode: { kind: 'full' }, matchLoudness: false });
    // Middle of the track: no fades, no gain, no limiting → identical samples.
    for (let i = SR; i < 4 * SR; i += 997) expect(out[0][i]).toBeCloseTo(tone.channels[0][i], 6);
  });

  it('levels very different songs and leaves real silence between them', () => {
    const { plan, out } = render(
      {
        quiet: song(60, { level: 0.08, seed: 6, base: 98 }), // ≈ -28 LUFS, needs a +14 dB boost
        loud: song(60, { level: 0.7, seed: 7, base: 147 }),
        mid: song(60, { level: 0.2, seed: 8, base: 196 }),
      },
      { mode: { kind: 'full' }, fadeLength: 4, pause: 1 },
    );
    expect(plan.totalDuration).toBeCloseTo(182, 6);
    const hops = computeHopPowers(out, SR);
    // The body of every song (away from its fades) sits at the target loudness.
    for (const seg of plan.segments) {
      const from = Math.round((seg.outStart + seg.fadeIn + 1) / 0.1);
      const to = Math.round((seg.outStart + seg.srcEnd - seg.srcStart - seg.fadeOut - 1) / 0.1);
      expect(integratedLoudness(hops, from, to)).toBeCloseTo(-14, 0);
    }
    // The pause between songs is digital silence, a full second long.
    for (let i = 1; i < plan.segments.length; i++) {
      const prev = plan.segments[i - 1];
      const gapStart = Math.round((prev.outStart + prev.srcEnd - prev.srcStart) * SR);
      const gapEnd = Math.round(plan.segments[i].outStart * SR);
      expect(gapEnd - gapStart).toBe(SR);
      for (let f = gapStart; f < gapEnd; f++) {
        expect(out[0][f]).toBe(0);
        expect(out[1][f]).toBe(0);
      }
    }
  });

  it('fades out into the pause and back in after it', () => {
    const { plan, out } = render(
      { a: song(30, { level: 0.3, seed: 9 }), b: song(30, { level: 0.3, seed: 10 }) },
      { mode: { kind: 'full' }, fadeLength: 4, pause: 1, matchLoudness: false },
    );
    const rms = (fromSec: number, toSec: number) => {
      let acc = 0;
      const a = Math.round(fromSec * SR);
      const b = Math.round(toSec * SR);
      for (let i = a; i < b; i++) acc += out[0][i] ** 2;
      return Math.sqrt(acc / (b - a));
    };
    const bStart = plan.segments[1].outStart; // 31 s
    const body = rms(10, 20);
    expect(rms(30 - 0.5, 30)).toBeLessThan(body * 0.1); // last half-second of the fade-out: nearly gone
    expect(rms(26 - 0.5, 26)).toBeGreaterThan(body * 0.8); // just before the fade-out starts: full level
    expect(rms(bStart, bStart + 0.5)).toBeLessThan(body * 0.5); // fade-in starts low…
    expect(rms(bStart + 4.5, bStart + 5)).toBeGreaterThan(body * 0.8); // …and is back to full after 4 s
  });
});
