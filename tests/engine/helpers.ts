import type { PcmAudio } from '../../src/engine/types';

export const SR = 44100;

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function sine(seconds: number, freq: number, amplitude: number, channels = 2): PcmAudio {
  const n = Math.round(seconds * SR);
  const data = new Float32Array(n);
  for (let i = 0; i < n; i++) data[i] = amplitude * Math.sin((2 * Math.PI * freq * i) / SR);
  return { sampleRate: SR, channels: Array.from({ length: channels }, () => data.slice()) };
}

/**
 * A crude "song": a few harmonics with a slow beat-like amplitude pulse and some noise,
 * so it has realistic dynamics. Optional silence before/after.
 */
export function song(
  seconds: number,
  opts: { level?: number; seed?: number; base?: number; leadSilence?: number; tailSilence?: number } = {},
): PcmAudio {
  const { level = 0.3, seed = 1, base = 110, leadSilence = 0, tailSilence = 0 } = opts;
  const rand = rng(seed);
  const n = Math.round((seconds + leadSilence + tailSilence) * SR);
  const start = Math.round(leadSilence * SR);
  const stop = n - Math.round(tailSilence * SR);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = start; i < stop; i++) {
    const t = i / SR;
    const pulse = 0.6 + 0.4 * Math.abs(Math.sin(Math.PI * 2 * t)); // 120 bpm-ish swell
    const tone =
      Math.sin(2 * Math.PI * base * t) +
      0.5 * Math.sin(2 * Math.PI * base * 2.01 * t) +
      0.25 * Math.sin(2 * Math.PI * base * 3.02 * t);
    const noise = (rand() - 0.5) * 0.3;
    L[i] = level * pulse * (tone / 1.75 + noise);
    R[i] = level * pulse * (tone / 1.75 - noise);
  }
  return { sampleRate: SR, channels: [L, R] };
}

export function concat(...parts: PcmAudio[]): PcmAudio {
  const total = parts.reduce((a, p) => a + p.channels[0].length, 0);
  const out = [new Float32Array(total), new Float32Array(total)];
  let offset = 0;
  for (const p of parts) {
    out[0].set(p.channels[0], offset);
    out[1].set(p.channels[1] ?? p.channels[0], offset);
    offset += p.channels[0].length;
  }
  return { sampleRate: SR, channels: out };
}
