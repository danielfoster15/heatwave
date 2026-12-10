import type { MixPlan, TrackAnalysis } from '../engine/types';

export type ExportFormat = 'wav' | 'mp3';

export type WorkerRequest =
  | { type: 'add'; id: string; sampleRate: number; channels: Float32Array[] }
  | { type: 'remove'; id: string }
  | { type: 'render'; jobId: number; plan: MixPlan; format: ExportFormat }
  | { type: 'cancel'; jobId: number };

export type WorkerResponse =
  | { type: 'analysis'; id: string; analysis: TrackAnalysis }
  | { type: 'analysis-error'; id: string; message: string }
  | { type: 'progress'; jobId: number; progress: number }
  | { type: 'done'; jobId: number; blob: Blob }
  | { type: 'job-error'; jobId: number; message: string };
