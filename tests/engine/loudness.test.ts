import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeHopPowers, excerptLoudness, integratedLoudness } from '../../src/engine/loudness';
import { concat, song, sine, SR } from './helpers';

const lufs = (pcm: { channels: Float32Array[]; sampleRate: number }) =>
  integratedLoudness(computeHopPowers(pcm.channels, pcm.sampleRate));

function hasFfmpeg(): boolean {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** Integrated loudness measured by ffmpeg's EBU R128 meter, as an independent reference. */
function ffmpegLufs(pcm: { channels: Float32Array[] }): string {
  const dir = mkdtempSync(join(tmpdir(), 'heatwave-'));
  const [L, R] = pcm.channels;
  const interleaved = new Float32Array(L.length * 2);
  for (let i = 0; i < L.length; i++) {
    interleaved[2 * i] = L[i];
    interleaved[2 * i + 1] = R[i];
  }
  const file = join(dir, 'signal.f32');
  writeFileSync(file, Buffer.from(interleaved.buffer));
  const run = spawnSync(
    'ffmpeg',
    ['-hide_banner', '-nostats', '-f', 'f32le', '-ar', String(SR), '-ac', '2', '-i', file, '-af', 'ebur128=framelog=quiet', '-f', 'null', '-'],
    { encoding: 'utf8' },
  );
  return run.stderr; // ffmpeg prints its loudness summary on stderr
}

describe('loudness (BS.1770)', () => {
  it('reads a stereo 997 Hz sine at -23 dBFS as -23 LUFS (EBU Tech 3341 case)', () => {
    expect(lufs(sine(20, 997, Math.pow(10, -23 / 20)))).toBeCloseTo(-23, 1);
  });

  it('reads -33 dBFS as -33 LUFS', () => {
    expect(lufs(sine(20, 997, Math.pow(10, -33 / 20)))).toBeCloseTo(-33, 1);
  });

  it('ignores silence thanks to the absolute gate', () => {
    const music = song(20, { level: 0.2 });
    const padded = song(20, { level: 0.2, leadSilence: 15, tailSilence: 15 });
    // Blocks straddling the edges add a hair of difference; silence itself must not count.
    expect(Math.abs(lufs(padded) - lufs(music))).toBeLessThan(0.15);
  });

  it('measures excerpts independently', () => {
    const quiet = song(20, { level: 0.05, seed: 2 });
    const loud = song(20, { level: 0.5, seed: 3 });
    const both = concat(quiet, loud);
    const hops = computeHopPowers(both.channels, SR);
    expect(excerptLoudness(hops, 0, 20)).toBeCloseTo(lufs(quiet), 0);
    expect(excerptLoudness(hops, 20, 40)).toBeCloseTo(lufs(loud), 0);
  });

  it.skipIf(!hasFfmpeg())('matches ffmpeg ebur128 on a music-like signal', () => {
    const pcm = concat(song(15, { level: 0.1, seed: 4 }), song(15, { level: 0.4, seed: 5, base: 220 }));
    const report = ffmpegLufs(pcm);
    const match = /I:\s+(-?[\d.]+) LUFS/.exec(report);
    expect(match).not.toBeNull();
    expect(lufs(pcm)).toBeCloseTo(Number(match![1]), 1);
  });
});
