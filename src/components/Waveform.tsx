import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { MIN_TRIM_SECONDS } from '../engine/plan';
import type { PlannedSegment, TrackAnalysis } from '../engine/types';
import { formatTime } from '../ui/format';

type Edge = 'start' | 'end';

interface Props {
  analysis: TrackAnalysis;
  segment?: PlannedSegment;
  color: string;
  name: string;
  /** Slide the highlighted part, keeping its length. */
  onMove?(start: number): void;
  /** Move one edge of the highlighted part (trim). */
  onTrim?(edge: Edge, value: number): void;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/**
 * The whole song as a waveform, with the part that ends up in the mix boxed and highlighted
 * (fades drawn as ramps). Drag the box's edges to trim; drag its middle to move it.
 */
export function Waveform({ analysis, segment, color, name, onMove, onTrim }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const drag = useRef<{ kind: 'move' | Edge; x: number; value: number } | null>(null);
  const [activeEdge, setActiveEdge] = useState<Edge | null>(null);
  const movable = !!segment && !!onMove && segment.windowMax - segment.windowMin > 0.05;
  const { duration } = analysis;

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

    const { waveform } = analysis;
    const peak = Math.max(1e-6, ...waveform);
    const bar = 2;
    const gap = 1;
    const mid = height / 2;
    for (let x = 0; x < width; x += bar + gap) {
      const t = ((x + bar / 2) / width) * duration;
      const b = Math.min(waveform.length - 1, Math.floor((x / width) * waveform.length));
      const amp = Math.max(1.5, (waveform[b] / peak) * (height / 2 - 5));
      let alpha = 0;
      if (segment && t >= segment.srcStart && t <= segment.srcEnd) {
        const intoFade = (t - segment.srcStart) / Math.max(1e-6, segment.fadeIn);
        const outOfFade = (segment.srcEnd - t) / Math.max(1e-6, segment.fadeOut);
        alpha = Math.max(0.25, Math.min(1, intoFade, outOfFade));
      }
      ctx.fillStyle = alpha > 0 ? color : 'rgba(255, 240, 230, 0.16)';
      ctx.globalAlpha = alpha > 0 ? alpha : 1;
      ctx.fillRect(x, mid - amp, bar, amp * 2);
    }
    ctx.globalAlpha = 1;
  }, [analysis, segment, color, width, duration]);

  const toSeconds = (px: number) => (px / Math.max(1, width)) * duration;

  const edgeLimits = (edge: Edge): [number, number] => {
    if (!segment) return [0, duration];
    const min = Math.min(MIN_TRIM_SECONDS, duration);
    return edge === 'start' ? [0, Math.max(0, segment.srcEnd - min)] : [Math.min(duration, segment.srcStart + min), duration];
  };

  const applyEdge = (edge: Edge, value: number) => {
    const [lo, hi] = edgeLimits(edge);
    onTrim?.(edge, clamp(value, lo, hi));
  };

  const applyMove = (start: number) => {
    if (segment) onMove?.(clamp(start, segment.windowMin, segment.windowMax));
  };

  // Dragging the middle of the box.
  const onBodyDown = (e: PointerEvent) => {
    if (!movable || !segment) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = { kind: 'move', x: e.clientX, value: segment.srcStart };
  };

  // Dragging an edge.
  const onEdgeDown = (edge: Edge) => (e: PointerEvent) => {
    if (!segment || !onTrim) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = { kind: edge, x: e.clientX, value: edge === 'start' ? segment.srcStart : segment.srcEnd };
    setActiveEdge(edge);
  };

  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const next = d.value + toSeconds(e.clientX - d.x);
    if (d.kind === 'move') applyMove(next);
    else applyEdge(d.kind, next);
  };

  const endDrag = () => {
    drag.current = null;
    setActiveEdge(null);
  };

  const onBodyKey = (e: KeyboardEvent) => {
    if (!movable || !segment) return;
    const step = e.shiftKey ? 15 : 5;
    const next =
      e.key === 'ArrowLeft' ? segment.srcStart - step
      : e.key === 'ArrowRight' ? segment.srcStart + step
      : e.key === 'Home' ? segment.windowMin
      : e.key === 'End' ? segment.windowMax
      : null;
    if (next === null) return;
    e.preventDefault();
    applyMove(next);
  };

  const onEdgeKey = (edge: Edge) => (e: KeyboardEvent) => {
    if (!segment || !onTrim) return;
    const step = e.shiftKey ? 5 : 1;
    const current = edge === 'start' ? segment.srcStart : segment.srcEnd;
    const [lo, hi] = edgeLimits(edge);
    const next =
      e.key === 'ArrowLeft' ? current - step
      : e.key === 'ArrowRight' ? current + step
      : e.key === 'Home' ? lo
      : e.key === 'End' ? hi
      : null;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation(); // don't also move the whole box
    applyEdge(edge, next);
  };

  const left = segment ? (segment.srcStart / duration) * 100 : 0;
  const right = segment ? (segment.srcEnd / duration) * 100 : 0;

  return (
    <div
      ref={wrap}
      className={`waveform ${movable ? 'movable' : ''}`}
      style={{ '--track-color': color } as CSSProperties}
      onPointerDown={onBodyDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onBodyKey}
      tabIndex={movable ? 0 : -1}
      role={movable ? 'slider' : 'img'}
      aria-label={movable ? `Move the part of ${name} that plays` : `Waveform of ${name}`}
      aria-valuemin={movable ? Math.round(segment!.windowMin) : undefined}
      aria-valuemax={movable ? Math.round(segment!.windowMax) : undefined}
      aria-valuenow={movable ? Math.round(segment!.srcStart) : undefined}
      aria-valuetext={movable ? `Starts at ${formatTime(segment!.srcStart)}` : undefined}
    >
      <canvas ref={canvas} style={{ width: '100%', height: 56 }} />
      {segment && (
        <>
          <div className="waveform-window" style={{ left: `${left}%`, width: `${right - left}%` }} />
          {onTrim &&
            (['start', 'end'] as const).map((edge) => {
              const value = edge === 'start' ? segment.srcStart : segment.srcEnd;
              const [lo, hi] = edgeLimits(edge);
              return (
                <div
                  key={edge}
                  className={`trim-handle ${edge} ${activeEdge === edge ? 'active' : ''}`}
                  style={{ left: `${edge === 'start' ? left : right}%` }}
                  onPointerDown={onEdgeDown(edge)}
                  onKeyDown={onEdgeKey(edge)}
                  tabIndex={0}
                  role="slider"
                  aria-label={`${edge === 'start' ? 'Start' : 'End'} of ${name}`}
                  aria-valuemin={Math.round(lo)}
                  aria-valuemax={Math.round(hi)}
                  aria-valuenow={Math.round(value)}
                  aria-valuetext={formatTime(value)}
                >
                  {activeEdge === edge && <span className="trim-time">{formatTime(value)}</span>}
                </div>
              );
            })}
        </>
      )}
    </div>
  );
}
