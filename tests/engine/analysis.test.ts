import { describe, expect, it } from 'vitest';
import { analyzeTrack, WAVEFORM_BUCKETS } from '../../src/engine/analysis';
import { song } from './helpers';

describe('analyzeTrack', () => {
  it('finds where the music starts and ends', () => {
    const a = analyzeTrack(song(30, { leadSilence: 2, tailSilence: 3 }));
    expect(a.duration).toBeCloseTo(35, 3);
    expect(a.contentStart).toBeGreaterThan(1.7);
    expect(a.contentStart).toBeLessThanOrEqual(2);
    expect(a.contentEnd).toBeGreaterThanOrEqual(32);
    expect(a.contentEnd).toBeLessThan(32.4);
  });

  it('keeps tracks without silence whole', () => {
    const a = analyzeTrack(song(30));
    expect(a.contentStart).toBe(0);
    expect(a.contentEnd).toBeCloseTo(30, 3);
  });

  it('reports peak, loudness and a waveform', () => {
    const a = analyzeTrack(song(10, { level: 0.5 }));
    expect(a.peak).toBeGreaterThan(0.4);
    expect(a.peak).toBeLessThanOrEqual(1);
    expect(a.loudness).toBeLessThan(0);
    expect(a.loudness).toBeGreaterThan(-20);
    expect(a.waveform.length).toBe(WAVEFORM_BUCKETS);
    expect(Math.max(...a.waveform)).toBeCloseTo(a.peak, 5);
  });
});
