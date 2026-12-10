/**
 * Transparent look-ahead peak limiter (stereo-linked), streaming.
 *
 * The gain needed for every sample is computed `lookahead` samples before that sample is
 * output, held for the look-ahead window and smoothed with a moving average of the same
 * length, so gain reduction ramps in smoothly and is fully in place when the peak arrives.
 * This guarantees no output sample exceeds the ceiling. Release is exponential.
 */
export class PeakLimiter {
  private readonly ceiling: number;
  private readonly lookahead: number;
  private readonly releaseCoef: number;
  // Delay line for the audio.
  private readonly delayL: Float32Array;
  private readonly delayR: Float32Array;
  // Monotonic deque (sliding minimum of the required gain over lookahead+1 samples).
  private readonly dqIndex: Float64Array;
  private readonly dqValue: Float64Array;
  private dqHead = 0;
  private dqSize = 0;
  // Moving average of the held gain.
  private readonly avgBuf: Float64Array;
  private avgSum: number;
  private gain = 1;
  private n = 0;

  constructor(sampleRate: number, ceilingDb = -1, lookaheadMs = 5, releaseMs = 150) {
    this.ceiling = Math.pow(10, ceilingDb / 20);
    this.lookahead = Math.max(1, Math.round((sampleRate * lookaheadMs) / 1000));
    this.releaseCoef = 1 - Math.exp(-1 / ((sampleRate * releaseMs) / 1000));
    this.delayL = new Float32Array(this.lookahead);
    this.delayR = new Float32Array(this.lookahead);
    this.dqIndex = new Float64Array(this.lookahead + 2);
    this.dqValue = new Float64Array(this.lookahead + 2);
    this.avgBuf = new Float64Array(this.lookahead).fill(1);
    this.avgSum = this.lookahead;
  }

  /** Delay introduced by the limiter, in samples. */
  get latency(): number {
    return this.lookahead;
  }

  /**
   * Process `frames` samples in place. Output is delayed by `latency` samples:
   * the first `latency` outputs of a stream are the (silent) initial delay contents.
   */
  process(left: Float32Array, right: Float32Array, frames = left.length): void {
    const { ceiling, lookahead, releaseCoef, delayL, delayR, dqIndex, dqValue, avgBuf } = this;
    const cap = dqIndex.length;
    const window = lookahead + 1;
    let { dqHead, dqSize, avgSum, gain, n } = this;

    for (let i = 0; i < frames; i++, n++) {
      const xl = left[i];
      const xr = right[i];
      const al = xl < 0 ? -xl : xl;
      const ar = xr < 0 ? -xr : xr;
      const peak = al > ar ? al : ar;
      const required = peak > ceiling ? ceiling / peak : 1;

      // Sliding minimum over the last `window` samples.
      while (dqSize > 0 && dqValue[(dqHead + dqSize - 1) % cap] >= required) dqSize--;
      const tail = (dqHead + dqSize) % cap;
      dqIndex[tail] = n;
      dqValue[tail] = required;
      dqSize++;
      while (dqIndex[dqHead] <= n - window) {
        dqHead = (dqHead + 1) % cap;
        dqSize--;
      }
      const held = dqValue[dqHead];

      // Moving average over `lookahead` samples.
      const slot = n % lookahead;
      avgSum += held - avgBuf[slot];
      avgBuf[slot] = held;
      const smoothed = avgSum / lookahead;

      // Exponential release, never above the smoothed target (keeps the guarantee).
      const released = gain + (1 - gain) * releaseCoef;
      gain = smoothed < released ? smoothed : released;

      const outL = delayL[slot];
      const outR = delayR[slot];
      delayL[slot] = xl;
      delayR[slot] = xr;
      left[i] = outL * gain;
      right[i] = outR * gain;
    }

    this.dqHead = dqHead;
    this.dqSize = dqSize;
    this.avgSum = avgSum;
    this.gain = gain;
    this.n = n;
  }
}
