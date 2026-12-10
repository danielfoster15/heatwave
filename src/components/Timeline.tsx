import { useRef, type CSSProperties, type PointerEvent } from 'react';
import type { MixPlan } from '../engine/types';
import type { TrackMeta } from '../useHeatwave';
import { formatTime } from '../ui/format';

interface Props {
  plan: MixPlan;
  tracks: TrackMeta[];
  /** Playback position, seconds. Omit for a static preview. */
  currentTime?: number;
  onSeek?(seconds: number): void;
}

/** The finished set laid out in time: one bar per song on alternating lanes, crossfades overlapping. */
export function Timeline({ plan, tracks, currentTime, onSeek }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const seeking = useRef(false);
  const total = plan.totalDuration;
  const meta = new Map(tracks.map((t) => [t.id, t]));
  if (total <= 0) return null;

  const tickStep = total > 20 * 60 ? 300 : total > 8 * 60 ? 120 : 60;
  const ticks: number[] = [];
  for (let t = 0; t <= total + 0.5; t += tickStep) ticks.push(t);

  const seekTo = (e: PointerEvent) => {
    const el = ref.current;
    if (!el || !onSeek) return;
    const rect = el.getBoundingClientRect();
    const x = Math.min(rect.width, Math.max(0, e.clientX - rect.left));
    onSeek((x / rect.width) * total);
  };

  return (
    <div className="timeline">
      <div
        ref={ref}
        className={`timeline-lanes ${onSeek ? 'seekable' : ''}`}
        onPointerDown={(e) => {
          if (!onSeek) return;
          seeking.current = true;
          (e.target as Element).setPointerCapture(e.pointerId);
          seekTo(e);
        }}
        onPointerMove={(e) => seeking.current && seekTo(e)}
        onPointerUp={() => (seeking.current = false)}
        onPointerCancel={() => (seeking.current = false)}
      >
        {plan.segments.map((seg, i) => {
          const length = seg.srcEnd - seg.srcStart;
          const fadeIn = (seg.fadeIn / length) * 100;
          const fadeOut = 100 - (seg.fadeOut / length) * 100;
          const style: CSSProperties = {
            left: `${(seg.outStart / total) * 100}%`,
            width: `${(length / total) * 100}%`,
            top: i % 2 === 0 ? 0 : '50%',
            background: meta.get(seg.id)?.color ?? '#888',
            maskImage: `linear-gradient(to right, transparent 0%, #000 ${fadeIn}%, #000 ${fadeOut}%, transparent 100%)`,
            WebkitMaskImage: `linear-gradient(to right, rgba(0,0,0,.15) 0%, #000 ${fadeIn}%, #000 ${fadeOut}%, rgba(0,0,0,.15) 100%)`,
          };
          return (
            <div key={seg.id} className="timeline-seg" style={style} title={meta.get(seg.id)?.name}>
              <span className="timeline-seg-label">{i + 1}</span>
            </div>
          );
        })}
        {currentTime !== undefined && (
          <div className="playhead" style={{ left: `${(Math.min(currentTime, total) / total) * 100}%` }} />
        )}
      </div>
      <div className="timeline-ticks" aria-hidden>
        {ticks.map((t, i) => {
          const at = t / total;
          // Keep the first and last labels inside the bar.
          const shift = i === 0 ? '0' : at > 0.96 ? '-100%' : '-50%';
          return (
            <span key={t} style={{ left: `${at * 100}%`, transform: `translateX(${shift})` }}>
              {formatTime(t)}
            </span>
          );
        })}
      </div>
    </div>
  );
}
