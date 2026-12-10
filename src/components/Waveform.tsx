import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { PlannedSegment, TrackAnalysis } from '../engine/types';

interface Props {
  analysis: TrackAnalysis;
  segment?: PlannedSegment;
  color: string;
  /** Called with a new excerpt start (seconds) while the user drags the highlighted part. */
  onWindowChange?(start: number): void;
  label: string;
}

/**
 * The whole song as a waveform, with the part that ends up in the mix highlighted
 * (fades drawn as ramps). When the song is shortened, drag sideways to choose which part plays.
 */
export function Waveform({ analysis, segment, color, onWindowChange, label }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const drag = useRef<{ x: number; start: number } | null>(null);
  const movable = !!segment && !!onWindowChange && segment.windowMax - segment.windowMin > 0.05;

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const c = canvas.current;
    if (!c || width === 0) return;
    const dpr = window.devicePixelRatio || 1;
    const height = 56;
    c.width = width * dpr;
    c.height = height * dpr;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const { waveform, duration } = analysis;
    const peak = Math.max(1e-6, ...waveform);
    const bar = 2;
    const gap = 1;
    const mid = height / 2;
    for (let x = 0; x < width; x += bar + gap) {
      const t = ((x + bar / 2) / width) * duration;
      const b = Math.min(waveform.length - 1, Math.floor((x / width) * waveform.length));
      const amp = Math.max(1.5, (waveform[b] / peak) * (height / 2 - 3));
      let alpha = 0;
      if (segment && t >= segment.srcStart && t <= segment.srcEnd) {
        alpha = 1;
        const intoFade = (t - segment.srcStart) / Math.max(1e-6, segment.fadeIn);
        const outOfFade = (segment.srcEnd - t) / Math.max(1e-6, segment.fadeOut);
        alpha = Math.max(0.25, Math.min(1, intoFade, outOfFade));
      }
      ctx.fillStyle = alpha > 0 ? color : 'rgba(255, 240, 230, 0.16)';
      ctx.globalAlpha = alpha > 0 ? alpha : 1;
      ctx.fillRect(x, mid - amp, bar, amp * 2);
    }
    ctx.globalAlpha = 1;
  }, [analysis, segment, color, width]);

  const toSeconds = (px: number) => (px / Math.max(1, width)) * analysis.duration;

  const onPointerDown = (e: PointerEvent) => {
    if (!movable || !segment) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, start: segment.srcStart };
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!drag.current || !segment || !onWindowChange) return;
    const next = drag.current.start + toSeconds(e.clientX - drag.current.x);
    onWindowChange(Math.min(segment.windowMax, Math.max(segment.windowMin, next)));
  };
  const onPointerUp = () => {
    drag.current = null;
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (!movable || !segment || !onWindowChange) return;
    const step = e.shiftKey ? 15 : 5;
    let next: number | null = null;
    if (e.key === 'ArrowLeft') next = segment.srcStart - step;
    if (e.key === 'ArrowRight') next = segment.srcStart + step;
    if (e.key === 'Home') next = segment.windowMin;
    if (e.key === 'End') next = segment.windowMax;
    if (next !== null) {
      e.preventDefault();
      onWindowChange(Math.min(segment.windowMax, Math.max(segment.windowMin, next)));
    }
  };

  const left = segment ? (segment.srcStart / analysis.duration) * 100 : 0;
  const span = segment ? ((segment.srcEnd - segment.srcStart) / analysis.duration) * 100 : 0;

  return (
    <div
      ref={wrap}
      className={`waveform ${movable ? 'movable' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
      tabIndex={movable ? 0 : -1}
      role={movable ? 'slider' : 'img'}
      aria-label={label}
      aria-valuemin={movable ? Math.round(segment!.windowMin) : undefined}
      aria-valuemax={movable ? Math.round(segment!.windowMax) : undefined}
      aria-valuenow={movable ? Math.round(segment!.srcStart) : undefined}
    >
      <canvas ref={canvas} style={{ width: '100%', height: 56 }} />
      {segment && (
        <div className="waveform-window" style={{ left: `${left}%`, width: `${span}%`, borderColor: color }} />
      )}
    </div>
  );
}
