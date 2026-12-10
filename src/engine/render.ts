import { PeakLimiter } from './limiter';
import type { FadeShape, MixPlan, PcmAudio } from './types';

export const OUTPUT_SAMPLE_RATE = 44100;
const CHUNK_FRAMES = 32768;

/** Receives the finished, limited stereo signal chunk by chunk. Arrays are only valid during the call. */
export type MixSink = (left: Float32Array, right: Float32Array) => void;

export interface RenderOptions {
  /** Limiter ceiling, dBFS. -1 leaves headroom for lossy encoding and inter-sample peaks. */
  ceilingDb?: number;
}

/** Gain of a fade-in at progress p (0..1). Fade-outs use the mirror image. */
function fadeCurve(shape: FadeShape, p: number): number {
  const s = Math.sin((p * Math.PI) / 2);
  return shape === 'equal-power' ? s : s * s;
}

interface FrameSegment {
  outStart: number;
  length: number;
  srcStart: number;
  fadeIn: number;
  fadeOut: number;
  fadeInShape: FadeShape;
  fadeOutShape: FadeShape;
  gain: number;
  left: Float32Array;
  right: Float32Array;
}

export function totalFrames(plan: MixPlan, sampleRate: number): number {
  return Math.round(plan.totalDuration * sampleRate);
}

/**
 * Mix the planned excerpts with their fades and gains, run the limiter, and stream the
 * result to `sink`. This is a generator that yields progress (0..1) after every chunk, so the
 * caller can report progress or stop early.
 */
export function* renderMix(
  plan: MixPlan,
  sources: ReadonlyMap<string, PcmAudio>,
  sampleRate: number,
  sink: MixSink,
  options: RenderOptions = {},
): Generator<number, void, void> {
  const total = totalFrames(plan, sampleRate);
  const segments: FrameSegment[] = plan.segments.map((seg) => {
    const pcm = sources.get(seg.id);
    if (!pcm) throw new Error(`Audio for track ${seg.id} is not loaded`);
    if (pcm.sampleRate !== sampleRate) {
      throw new Error(`Track ${seg.id} is ${pcm.sampleRate} Hz, expected ${sampleRate} Hz`);
    }
    const outStart = Math.round(seg.outStart * sampleRate);
    const outEnd = Math.round((seg.outStart + seg.srcEnd - seg.srcStart) * sampleRate);
    const length = Math.max(0, outEnd - outStart);
    return {
      outStart,
      length,
      srcStart: Math.round(seg.srcStart * sampleRate),
      fadeIn: Math.min(length, Math.round(seg.fadeIn * sampleRate)),
      fadeOut: Math.min(length, Math.round(seg.fadeOut * sampleRate)),
      fadeInShape: seg.fadeInShape,
      fadeOutShape: seg.fadeOutShape,
      gain: Math.pow(10, seg.gainDb / 20),
      left: pcm.channels[0],
      right: pcm.channels[1] ?? pcm.channels[0],
    };
  });

  const limiter = new PeakLimiter(sampleRate, options.ceilingDb ?? -1);
  const latency = limiter.latency;
  const end = total + latency;
  const left = new Float32Array(CHUNK_FRAMES);
  const right = new Float32Array(CHUNK_FRAMES);

  for (let pos = 0; pos < end; pos += CHUNK_FRAMES) {
    const frames = Math.min(CHUNK_FRAMES, end - pos);
    left.fill(0);
    right.fill(0);

    for (const seg of segments) {
      const from = Math.max(pos, seg.outStart);
      const to = Math.min(pos + frames, seg.outStart + seg.length, total);
      if (to <= from) continue;
      const { srcStart, fadeIn, fadeOut, length, gain, left: srcL, right: srcR } = seg;
      const srcLength = srcL.length;
      for (let t = from; t < to; t++) {
        const k = t - seg.outStart;
        const s = srcStart + k;
        if (s < 0 || s >= srcLength) continue;
        let env = gain;
        if (k < fadeIn) env *= fadeCurve(seg.fadeInShape, (k + 0.5) / fadeIn);
        const remaining = length - 1 - k;
        if (remaining < fadeOut) env *= fadeCurve(seg.fadeOutShape, (remaining + 0.5) / fadeOut);
        const i = t - pos;
        left[i] += srcL[s] * env;
        right[i] += srcR[s] * env;
      }
    }

    limiter.process(left, right, frames);

    // The limiter delays its output by `latency` frames: drop the delay at the start.
    const skip = Math.max(0, latency - pos);
    if (skip < frames) sink(left.subarray(skip, frames), right.subarray(skip, frames));
    yield Math.min(1, (pos + frames) / end);
  }
}
