import type { MixPlan, PcmAudio, TrackAnalysis } from '../engine/types';
import type { ExportFormat, WorkerRequest, WorkerResponse } from '../worker/protocol';

export interface RenderJob {
  promise: Promise<Blob>;
  cancel(): void;
}

/** Main-thread handle on the audio worker. */
export class EngineClient {
  private readonly worker: Worker;
  private nextJobId = 1;
  private readonly analyses = new Map<string, { resolve(a: TrackAnalysis): void; reject(e: Error): void }>();
  private readonly jobs = new Map<
    number,
    { resolve(b: Blob): void; reject(e: Error): void; onProgress?(p: number): void }
  >();

  constructor() {
    this.worker = new Worker(new URL('../worker/engine.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => this.handle(event.data);
  }

  private send(message: WorkerRequest, transfer: Transferable[] = []) {
    this.worker.postMessage(message, transfer);
  }

  private handle(msg: WorkerResponse) {
    switch (msg.type) {
      case 'analysis':
        this.analyses.get(msg.id)?.resolve(msg.analysis);
        this.analyses.delete(msg.id);
        break;
      case 'analysis-error':
        this.analyses.get(msg.id)?.reject(new Error(msg.message));
        this.analyses.delete(msg.id);
        break;
      case 'progress':
        this.jobs.get(msg.jobId)?.onProgress?.(msg.progress);
        break;
      case 'done':
        this.jobs.get(msg.jobId)?.resolve(msg.blob);
        this.jobs.delete(msg.jobId);
        break;
      case 'job-error':
        this.jobs.get(msg.jobId)?.reject(new Error(msg.message));
        this.jobs.delete(msg.jobId);
        break;
    }
  }

  /** Hands the decoded audio to the worker (it is transferred, not copied) and analyses it. */
  addTrack(id: string, pcm: PcmAudio): Promise<TrackAnalysis> {
    return new Promise((resolve, reject) => {
      this.analyses.set(id, { resolve, reject });
      this.send(
        { type: 'add', id, sampleRate: pcm.sampleRate, channels: pcm.channels },
        pcm.channels.map((c) => c.buffer as ArrayBuffer),
      );
    });
  }

  removeTrack(id: string) {
    this.send({ type: 'remove', id });
  }

  render(plan: MixPlan, format: ExportFormat, onProgress?: (p: number) => void): RenderJob {
    const jobId = this.nextJobId++;
    const promise = new Promise<Blob>((resolve, reject) => {
      this.jobs.set(jobId, { resolve, reject, onProgress });
    });
    this.send({ type: 'render', jobId, plan, format });
    return {
      promise,
      cancel: () => {
        this.send({ type: 'cancel', jobId });
        this.jobs.get(jobId)?.reject(new DOMException('Cancelled', 'AbortError'));
        this.jobs.delete(jobId);
      },
    };
  }
}
