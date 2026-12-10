/**
 * Loudness measurement following ITU-R BS.1770-4 / EBU R128:
 * K-weighting, 400 ms blocks with 75 % overlap, absolute (-70 LUFS) and relative (-10 LU) gating.
 *
 * We keep the K-weighted power of every 100 ms hop so the loudness of any excerpt of a
 * track can be measured later without touching the audio again.
 */

export const HOP_SECONDS = 0.1;
const HOPS_PER_BLOCK = 4; // 400 ms blocks, 100 ms step
const ABSOLUTE_GATE = -70;
const RELATIVE_GATE = -10;

interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/** K-weighting filter pair (high-shelf "pre-filter" + RLB high-pass) for any sample rate. */
export function kWeightingFilters(sampleRate: number): [Biquad, Biquad] {
  // Coefficients derived as in libebur128, valid for arbitrary sample rates.
  let f0 = 1681.974450955533;
  const G = 3.999843853973347;
  let Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / sampleRate);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const shelf: Biquad = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };

  f0 = 38.13547087602444;
  Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / sampleRate);
  a0 = 1 + K / Q + K * K;
  const highpass: Biquad = {
    b0: 1,
    b1: -2,
    b2: 1,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  return [shelf, highpass];
}

export function hopLength(sampleRate: number): number {
  return Math.round(sampleRate * HOP_SECONDS);
}

/**
 * K-weighted mean-square power of each complete 100 ms hop, summed over channels
 * (channel weight 1.0 for left/right). A mono track is counted as dual-mono, because
 * the mixer plays it on both speakers.
 */
export function computeHopPowers(channels: Float32Array[], sampleRate: number): Float32Array {
  const hop = hopLength(sampleRate);
  const frames = channels[0]?.length ?? 0;
  const hopCount = Math.floor(frames / hop);
  const out = new Float64Array(hopCount);
  const [s, h] = kWeightingFilters(sampleRate);
  const channelWeight = channels.length === 1 ? 2 : 1;

  for (const data of channels.slice(0, 2)) {
    // Direct form II transposed, both stages, double-precision state.
    let s1 = 0;
    let s2 = 0;
    let h1 = 0;
    let h2 = 0;
    let hopIndex = 0;
    let acc = 0;
    let inHop = 0;
    const limit = hopCount * hop;
    for (let i = 0; i < limit; i++) {
      const x = data[i];
      const y1 = s.b0 * x + s1;
      s1 = s.b1 * x - s.a1 * y1 + s2;
      s2 = s.b2 * x - s.a2 * y1;
      const y2 = h.b0 * y1 + h1;
      h1 = h.b1 * y1 - h.a1 * y2 + h2;
      h2 = h.b2 * y1 - h.a2 * y2;
      acc += y2 * y2;
      if (++inHop === hop) {
        out[hopIndex++] += (acc / hop) * channelWeight;
        acc = 0;
        inHop = 0;
      }
    }
  }
  return Float32Array.from(out);
}

function powerToLufs(power: number): number {
  return power > 0 ? -0.691 + 10 * Math.log10(power) : -Infinity;
}

/**
 * Gated integrated loudness (LUFS) of the hops in [startHop, endHop).
 * Returns -Infinity when the range is silent or shorter than one 400 ms block.
 */
export function integratedLoudness(
  hopPowers: Float32Array,
  startHop = 0,
  endHop = hopPowers.length,
): number {
  const start = Math.max(0, Math.floor(startHop));
  const end = Math.min(hopPowers.length, Math.floor(endHop));
  const blockCount = end - start - HOPS_PER_BLOCK + 1;
  if (blockCount <= 0) return -Infinity;

  const blocks = new Float64Array(blockCount);
  let running = 0;
  for (let i = start; i < start + HOPS_PER_BLOCK - 1; i++) running += hopPowers[i];
  for (let b = 0; b < blockCount; b++) {
    running += hopPowers[start + b + HOPS_PER_BLOCK - 1];
    blocks[b] = running / HOPS_PER_BLOCK;
    running -= hopPowers[start + b];
  }

  const absThreshold = Math.pow(10, (ABSOLUTE_GATE + 0.691) / 10);
  let sum = 0;
  let count = 0;
  for (const z of blocks) {
    if (z > absThreshold) {
      sum += z;
      count++;
    }
  }
  if (count === 0) return -Infinity;

  const relThreshold = (sum / count) * Math.pow(10, RELATIVE_GATE / 10);
  sum = 0;
  count = 0;
  for (const z of blocks) {
    if (z > absThreshold && z > relThreshold) {
      sum += z;
      count++;
    }
  }
  return count === 0 ? -Infinity : powerToLufs(sum / count);
}

/** Integrated loudness of an excerpt given in seconds. */
export function excerptLoudness(hopPowers: Float32Array, startSec: number, endSec: number): number {
  return integratedLoudness(hopPowers, startSec / HOP_SECONDS, endSec / HOP_SECONDS);
}

/** Short-term loudness (3 s sliding window, no gating) for every hop; useful for checking a finished mix. */
export function shortTermLoudness(hopPowers: Float32Array, windowHops = 30): Float32Array {
  const out = new Float32Array(Math.max(0, hopPowers.length - windowHops + 1));
  let running = 0;
  for (let i = 0; i < hopPowers.length; i++) {
    running += hopPowers[i];
    if (i >= windowHops) running -= hopPowers[i - windowHops];
    if (i >= windowHops - 1) out[i - windowHops + 1] = powerToLufs(running / windowHops);
  }
  return out;
}
