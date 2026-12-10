import { describe, expect, it } from 'vitest';
import { analyzeTrack } from '../../src/engine/analysis';
import { computeHopPowers, integratedLoudness, shortTermLoudness } from '../../src/engine/loudness';
import { DEFAULT_SETTINGS, planMix } from '../../src/engine/plan';
import { renderMix } from '../../src/engine/render';
import type { PcmAudio, PlanSettings } from '../../src/engine/types';
import { sine, song, SR } from './helpers';

function render(sources: Record<string, PcmAudio>, settings: Partial<PlanSettings>) {
  const tracks = Object.entries(sources).map(([id, pcm]) => ({ id, analysis: analyzeTrack(pcm), windowStart: null }));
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
      { mode: { kind: 'target', seconds: 100 }, crossfade: 6 },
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

  it('keeps the level steady across transitions between very different tracks', () => {
    const { plan, out } = render(
      {
        quiet: song(60, { level: 0.08, seed: 6, base: 98 }), // ≈ -28 LUFS, needs a +14 dB boost
        loud: song(60, { level: 0.7, seed: 7, base: 147 }),
        mid: song(60, { level: 0.2, seed: 8, base: 196 }),
      },
      { mode: { kind: 'full' }, crossfade: 8 },
    );
    const hops = computeHopPowers(out, SR);
    expect(integratedLoudness(hops)).toBeCloseTo(-14, 0);
    const st = shortTermLoudness(hops);
    // Skip the very start and end fades; everything in between stays within ±1.5 LU of the target.
    const from = 5;
    const to = st.length - Math.round(plan.segments[2].fadeOut / 0.1) - 30;
    let min = Infinity;
    let max = -Infinity;
    for (let i = from; i < to; i++) {
      min = Math.min(min, st[i]);
      max = Math.max(max, st[i]);
    }
    expect(max).toBeLessThan(-14 + 1.5);
    expect(min).toBeGreaterThan(-14 - 1.5);
  });
});
