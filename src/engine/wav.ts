/** 16-bit PCM WAV writing with TPDF dither. */

export function wavHeader(frames: number, sampleRate: number, channels = 2): ArrayBuffer {
  const bytesPerSample = 2;
  const dataSize = frames * channels * bytesPerSample;
  const buffer = new ArrayBuffer(44);
  const v = new DataView(buffer);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) v.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  v.setUint32(4, 36 + dataSize, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  v.setUint32(16, 16, true); // fmt chunk size
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * channels * bytesPerSample, true);
  v.setUint16(32, channels * bytesPerSample, true);
  v.setUint16(34, 16, true);
  ascii(36, 'data');
  v.setUint32(40, dataSize, true);
  return buffer;
}

/** Converts float stereo chunks to interleaved 16-bit samples with triangular dither. */
export class Int16StereoConverter {
  private seed = 0x9e3779b9;

  private random(): number {
    // xorshift32 → [0, 1)
    let x = this.seed;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.seed = x >>> 0;
    return this.seed / 4294967296;
  }

  convert(left: Float32Array, right: Float32Array): Int16Array<ArrayBuffer> {
    const frames = left.length;
    const out = new Int16Array(frames * 2);
    for (let i = 0; i < frames; i++) {
      out[2 * i] = this.quantize(left[i]);
      out[2 * i + 1] = this.quantize(right[i]);
    }
    return out;
  }

  private quantize(x: number): number {
    const dither = this.random() - this.random(); // TPDF, ±1 LSB
    const v = Math.round(x * 32767 + dither);
    return v > 32767 ? 32767 : v < -32768 ? -32768 : v;
  }
}
