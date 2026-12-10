/// <reference lib="webworker" />
/**
 * Runs all heavy audio work off the main thread: track analysis, mixing and encoding.
 * Decoded audio lives here (transferred in once), so the UI thread never holds it.
 */
import { createEncoder } from 'wasm-media-encoders';
import mp3WasmUrl from 'wasm-media-encoders/wasm/mp3?url';
import { analyzeTrack } from '../engine/analysis';
import { OUTPUT_SAMPLE_RATE, renderMix, totalFrames, type MixSink } from '../engine/render';
import type { MixPlan, PcmAudio } from '../engine/types';
import { Int16StereoConverter, wavHeader } from '../engine/wav';
import type { ExportFormat, WorkerRequest, WorkerResponse } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

const sources = new Map<string, PcmAudio>();
const cancelled = new Set<number>();

const post = (message: WorkerResponse) => self.postMessage(message);
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  switch (msg.type) {
    case 'add': {
      try {
        const pcm: PcmAudio = { sampleRate: msg.sampleRate, channels: msg.channels };
        sources.set(msg.id, pcm);
        post({ type: 'analysis', id: msg.id, analysis: analyzeTrack(pcm) });
      } catch (err) {
        post({ type: 'analysis-error', id: msg.id, message: String(err) });
      }
      break;
    }
    case 'remove':
      sources.delete(msg.id);
      break;
    case 'cancel':
      cancelled.add(msg.jobId);
      break;
    case 'render':
      void runJob(msg.jobId, msg.plan, msg.format);
      break;
  }
};

interface Output {
  sink: MixSink;
  finish(): Blob;
}

function wavOutput(plan: MixPlan): Output {
  const parts: BlobPart[] = [wavHeader(totalFrames(plan, OUTPUT_SAMPLE_RATE), OUTPUT_SAMPLE_RATE)];
  const converter = new Int16StereoConverter();
  return {
    sink: (left, right) => parts.push(converter.convert(left, right)),
    finish: () => new Blob(parts, { type: 'audio/wav' }),
  };
}

async function mp3Output(): Promise<Output> {
  const encoder = await createEncoder('audio/mpeg', mp3WasmUrl);
  // Constant bitrate keeps duration and seeking exact in every player.
  encoder.configure({ sampleRate: OUTPUT_SAMPLE_RATE, channels: 2, bitrate: 320 });
  const parts: BlobPart[] = [];
  return {
    sink: (left, right) => {
      const bytes = encoder.encode([left, right]);
      if (bytes.length) parts.push(bytes.slice());
    },
    finish: () => {
      const tail = encoder.finalize();
      if (tail.length) parts.push(tail.slice());
      return new Blob(parts, { type: 'audio/mpeg' });
    },
  };
}

async function runJob(jobId: number, plan: MixPlan, format: ExportFormat) {
  try {
    const output = format === 'mp3' ? await mp3Output() : wavOutput(plan);
    let lastYield = performance.now();
    for (const progress of renderMix(plan, sources, OUTPUT_SAMPLE_RATE, output.sink)) {
      if (performance.now() - lastYield > 50) {
        post({ type: 'progress', jobId, progress });
        await nextTask(); // lets a 'cancel' message in
        lastYield = performance.now();
      }
      if (cancelled.has(jobId)) {
        cancelled.delete(jobId);
        return;
      }
    }
    post({ type: 'done', jobId, blob: output.finish() });
  } catch (err) {
    post({ type: 'job-error', jobId, message: err instanceof Error ? err.message : String(err) });
  }
}
