import { computeHopPowers, hopLength, integratedLoudness, HOP_SECONDS } from './loudness';
import type { PcmAudio, TrackAnalysis } from './types';

export const WAVEFORM_BUCKETS = 600;

/** Levels (dBFS RMS over 100 ms) below which the start/end of a track counts as silence. */
const LEAD_SILENCE_DB = -50;
const TAIL_SILENCE_DB = -45;
/** Never trim more than this share of a track from either side, in case the whole song is quiet. */
const MAX_TRIM_SHARE = 0.25;

function toDb(meanSquare: number): number {
  return meanSquare > 0 ? 10 * Math.log10(meanSquare) : -Infinity;
}

export function analyzeTrack(pcm: PcmAudio): TrackAnalysis {
  const { sampleRate } = pcm;
  const channels = pcm.channels.slice(0, 2);
  const frames = channels[0]?.length ?? 0;
  const duration = frames / sampleRate;

  const hopPowers = computeHopPowers(channels, sampleRate);
  const loudness = integratedLoudness(hopPowers);

  // Unweighted RMS per hop (for silence detection), peak, and waveform buckets in one pass.
  const hop = hopLength(sampleRate);
  const hopCount = Math.ceil(frames / hop);
  const hopMeanSquare = new Float64Array(hopCount);
  const waveform = new Float32Array(WAVEFORM_BUCKETS);
  const bucketSize = frames / WAVEFORM_BUCKETS;
  let peak = 0;
  for (const data of channels) {
    for (let h = 0; h < hopCount; h++) {
      const from = h * hop;
      const to = Math.min(frames, from + hop);
      let acc = 0;
      for (let i = from; i < to; i++) {
        const x = data[i];
        acc += x * x;
        const a = x < 0 ? -x : x;
        if (a > peak) peak = a;
      }
      hopMeanSquare[h] += acc / (to - from) / channels.length;
    }
    if (frames > 0) {
      for (let b = 0; b < WAVEFORM_BUCKETS; b++) {
        const from = Math.floor(b * bucketSize);
        const to = Math.max(from + 1, Math.min(frames, Math.floor((b + 1) * bucketSize)));
        let m = 0;
        for (let i = from; i < to; i++) {
          const a = Math.abs(data[i]);
          if (a > m) m = a;
        }
        if (m > waveform[b]) waveform[b] = m;
      }
    }
  }

  // Leading/trailing silence. The threshold follows the track's loudness a little, so very quiet
  // recordings don't get chopped, but never goes above the absolute thresholds.
  const relative = Number.isFinite(loudness) ? loudness : -60;
  const leadThreshold = Math.min(LEAD_SILENCE_DB, relative - 35);
  const tailThreshold = Math.min(TAIL_SILENCE_DB, relative - 30);
  const maxTrimHops = Math.floor((hopCount * MAX_TRIM_SHARE));

  let first = 0;
  while (first < maxTrimHops && toDb(hopMeanSquare[first]) < leadThreshold) first++;
  let last = hopCount - 1;
  while (hopCount - 1 - last < maxTrimHops && last > first && toDb(hopMeanSquare[last]) < tailThreshold) last--;

  // Back off one hop at the start so a soft attack isn't clipped; keep a little air at the end.
  let contentStart = Math.max(0, (first - 1) * HOP_SECONDS);
  let contentEnd = Math.min(duration, (last + 2) * HOP_SECONDS);
  if (contentEnd - contentStart < Math.min(5, duration)) {
    contentStart = 0;
    contentEnd = duration;
  }

  return {
    sampleRate,
    duration,
    loudness,
    peak,
    contentStart,
    contentEnd,
    hopPowers,
    waveform,
  };
}
