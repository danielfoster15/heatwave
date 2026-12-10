/** Decoded audio: planar float channels (1 or 2) at a fixed sample rate. */
export interface PcmAudio {
  sampleRate: number;
  channels: Float32Array[];
}

/** Everything the planner and UI need to know about a track, computed once after decoding. */
export interface TrackAnalysis {
  sampleRate: number;
  /** Full decoded length, seconds. */
  duration: number;
  /** Integrated loudness of the whole track (LUFS, ITU-R BS.1770). -Infinity for silence. */
  loudness: number;
  /** Highest absolute sample value (linear, 1 = 0 dBFS). */
  peak: number;
  /** Where the music actually starts / ends once leading and trailing silence is ignored (seconds). */
  contentStart: number;
  contentEnd: number;
  /** K-weighted mean-square power per 100 ms hop, summed over channels. Lets us measure loudness of any excerpt. */
  hopPowers: Float32Array;
  /** Peak amplitude per bucket across the whole track, for drawing a waveform. */
  waveform: Float32Array;
}

export type LengthMode = { kind: 'full' } | { kind: 'target'; seconds: number };

export interface PlanSettings {
  mode: LengthMode;
  /** How long each song fades out before a transition, and the next one fades in, seconds. */
  fadeLength: number;
  /** Silence between one song fading out and the next fading in, seconds. */
  pause: number;
  /** Fade-out length used when the final track has to be cut short, seconds. */
  endFade: number;
  /** When the last track must be shortened, drop its beginning instead of its ending, so the set ends on the song's real ending. */
  keepLastEnding: boolean;
  /** Bring every track to the same loudness so nothing jumps out or drops away. */
  matchLoudness: boolean;
  /** Loudness every track is matched to (LUFS). */
  targetLufs: number;
}

export interface PlanTrackInput {
  id: string;
  analysis: TrackAnalysis;
  /** User override for where the used part of the track starts (seconds into the song). null = automatic. */
  windowStart: number | null;
  /** User-chosen in and out points (seconds into the song). null = the song's own start/end, minus silence. */
  trimStart: number | null;
  trimEnd: number | null;
}

export interface PlannedSegment {
  id: string;
  /** Excerpt of the source track that is used, seconds. */
  srcStart: number;
  srcEnd: number;
  /** Where the excerpt begins in the finished mix, seconds. */
  outStart: number;
  /** Fade lengths at the start and end of the excerpt, seconds. */
  fadeIn: number;
  fadeOut: number;
  /** Shape of the fades: fade-ins rise quickly (sine) so the next song arrives promptly; fade-outs ease away (S-curve). */
  fadeInShape: FadeShape;
  fadeOutShape: FadeShape;
  /** Gain applied to this track, dB. */
  gainDb: number;
  /** Loudness of the excerpt before gain, LUFS. */
  loudness: number;
  /** Range the excerpt start can be slid within, keeping its length (for the drag-to-choose UI), seconds. */
  windowMin: number;
  windowMax: number;
  /** True when part of the song (beyond silence) is left out, by fitting or by the user's trims. */
  isCut: boolean;
}

export type FadeShape = 'sine' | 'smooth';

export interface MixPlan {
  segments: PlannedSegment[];
  /** Exact length of the finished mix, seconds. */
  totalDuration: number;
  /** Length of the set if nothing were cut (all songs plus the pauses between them), seconds. */
  naturalDuration: number;
  /** False when the tracks are too short to reach the requested length. */
  feasible: boolean;
  /** How many seconds are missing to reach the requested length (0 when feasible). */
  shortfall: number;
}
