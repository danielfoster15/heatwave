/** 754.2 → "12:34" */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const whole = Math.round(seconds);
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** 75 → "1 min 15 s", 40 → "40 s" */
export function formatSpan(seconds: number): string {
  const whole = Math.ceil(seconds);
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  if (m === 0) return `${s} s`;
  return s === 0 ? `${m} min` : `${m} min ${s} s`;
}

export function trackTitle(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || fileName;
}

export function mixFileName(totalSeconds: number, ext: string): string {
  const m = Math.floor(Math.round(totalSeconds) / 60);
  const s = Math.round(totalSeconds) % 60;
  return `heatwave-set-${m}m${s ? String(s).padStart(2, '0') + 's' : ''}.${ext}`;
}

export const TRACK_COLORS = ['#ff8a3d', '#ffcf5a', '#ff5f7e', '#b48cff', '#45d0c0', '#6fb7ff', '#f39bf0', '#9be15d'];
