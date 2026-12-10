import { describe, expect, it } from 'vitest';
import { PeakLimiter } from '../../src/engine/limiter';
import { Int16StereoConverter, wavHeader } from '../../src/engine/wav';
import { rng, SR } from './helpers';

describe('PeakLimiter', () => {
  it('holds random spikes under the ceiling while streaming in odd-sized chunks', () => {
    const rand = rng(42);
    const limiter = new PeakLimiter(SR, -1);
    const ceiling = Math.pow(10, -1 / 20);
    let max = 0;
    for (let chunk = 0; chunk < 50; chunk++) {
      const n = 1000 + Math.floor(rand() * 5000);
      const L = new Float32Array(n);
      const R = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        L[i] = (rand() - 0.5) * 0.6 + (rand() < 0.001 ? 4 * (rand() - 0.5) : 0);
        R[i] = (rand() - 0.5) * 0.6;
      }
      limiter.process(L, R);
      for (let i = 0; i < n; i++) max = Math.max(max, Math.abs(L[i]), Math.abs(R[i]));
    }
    expect(max).toBeLessThanOrEqual(ceiling + 1e-6);
  });

  it('delays the signal by its latency and leaves quiet audio unchanged', () => {
    const limiter = new PeakLimiter(SR, -1);
    const n = 4000;
    const L = new Float32Array(n).map((_, i) => 0.3 * Math.sin(i / 10));
    const input = L.slice();
    const R = L.slice();
    limiter.process(L, R);
    for (let i = limiter.latency; i < n; i++) expect(L[i]).toBeCloseTo(input[i - limiter.latency], 6);
  });
});

describe('WAV', () => {
  it('writes a valid 16-bit stereo header', () => {
    const v = new DataView(wavHeader(44100 * 60, 44100));
    const text = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
    expect(text(0)).toBe('RIFF');
    expect(text(8)).toBe('WAVE');
    expect(v.getUint16(22, true)).toBe(2);
    expect(v.getUint32(24, true)).toBe(44100);
    expect(v.getUint16(34, true)).toBe(16);
    expect(v.getUint32(40, true)).toBe(44100 * 60 * 4);
  });

  it('converts floats to dithered 16-bit, clamping overs', () => {
    const conv = new Int16StereoConverter();
    const out = conv.convert(new Float32Array([0, 0.5, 2]), new Float32Array([0, -0.5, -2]));
    expect(Math.abs(out[0])).toBeLessThanOrEqual(1);
    expect(Math.abs(out[2] - 16384)).toBeLessThanOrEqual(1);
    expect(Math.abs(out[3] + 16384)).toBeLessThanOrEqual(1);
    expect(out[4]).toBe(32767);
    expect(out[5]).toBe(-32768);
  });
});
