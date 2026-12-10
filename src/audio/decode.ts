import { OUTPUT_SAMPLE_RATE } from '../engine/render';
import type { PcmAudio } from '../engine/types';

type OfflineCtor = typeof OfflineAudioContext;

/**
 * Decode any audio file the browser understands (WAV, MP3, FLAC, OGG, AAC/M4A, …)
 * to planar float PCM at the mixing sample rate. The browser does the resampling.
 * Note: the browser takes ownership of `data` (it is detached afterwards).
 */
export async function decodeAudioBuffer(data: ArrayBuffer, sampleRate = OUTPUT_SAMPLE_RATE): Promise<PcmAudio> {
  const Ctor: OfflineCtor =
    window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext: OfflineCtor }).webkitOfflineAudioContext;
  const ctx = new Ctor(2, sampleRate, sampleRate);
  let buffer: AudioBuffer;
  try {
    buffer = await ctx.decodeAudioData(data);
  } catch {
    throw new Error("This browser can't read this file. Try WAV, MP3 or FLAC.");
  }
  if (buffer.length === 0) throw new Error('This file contains no audio.');
  const count = Math.min(2, buffer.numberOfChannels);
  const channels: Float32Array[] = [];
  for (let c = 0; c < count; c++) {
    const channel = new Float32Array(buffer.length);
    buffer.copyFromChannel(channel, c);
    channels.push(channel);
  }
  return { sampleRate: buffer.sampleRate, channels };
}
