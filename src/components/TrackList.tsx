import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { CSSProperties, ReactNode } from 'react';
import type { MixPlan, PlannedSegment } from '../engine/types';
import type { TrackItem } from '../useHeatwave';
import { formatTime } from '../ui/format';
import { CloseIcon, GripIcon, PlayIcon, StopIcon } from '../ui/icons';
import { Waveform } from './Waveform';

interface Props {
  tracks: TrackItem[];
  plan: MixPlan;
  previewingId: string | null;
  onMove(fromId: string, toId: string): void;
  onRemove(id: string): void;
  onMoveWindow(id: string, start: number): void;
  onTrim(id: string, edge: 'start' | 'end', value: number): void;
  onReset(id: string): void;
  onPreview(track: TrackItem, from: number): void;
  onStopPreview(): void;
}

export function TrackList({
  tracks,
  plan,
  previewingId,
  onMove,
  onRemove,
  onMoveWindow,
  onTrim,
  onReset,
  onPreview,
  onStopPreview,
}: Props) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const segmentById = new Map(plan.segments.map((s) => [s.id, s]));

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over && active.id !== over.id) onMove(String(active.id), String(over.id));
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={tracks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
        <ol className="track-list">
          {tracks.map((track, index) => (
            <TrackCard
              key={track.id}
              track={track}
              index={index}
              segment={segmentById.get(track.id)}
              previewing={previewingId === track.id}
              onRemove={() => onRemove(track.id)}
              onMoveWindow={(start) => onMoveWindow(track.id, start)}
              onTrim={(edge, value) => onTrim(track.id, edge, value)}
              onReset={() => onReset(track.id)}
              onPreview={(from) => onPreview(track, from)}
              onStopPreview={onStopPreview}
            />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}

interface CardProps {
  track: TrackItem;
  index: number;
  segment?: PlannedSegment;
  previewing: boolean;
  onRemove(): void;
  onMoveWindow(start: number): void;
  onTrim(edge: 'start' | 'end', value: number): void;
  onReset(): void;
  onPreview(from: number): void;
  onStopPreview(): void;
}

function TrackCard({ track, index, segment, previewing, onRemove, onMoveWindow, onTrim, onReset, onPreview, onStopPreview }: CardProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: track.id,
  });
  const { analysis } = track;
  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
    '--track-color': track.color,
  } as CSSProperties;

  let detail: ReactNode = null;
  if (track.status === 'loading') detail = <span className="muted">Reading the audio…</span>;
  else if (track.status === 'error') detail = <span className="error-text">{track.error}</span>;
  else if (analysis && segment) {
    const used = segment.srcEnd - segment.srcStart;
    detail = segment.isCut ? (
      <>
        Plays <strong>{formatTime(used)}</strong> of {formatTime(analysis.duration)} ({formatTime(segment.srcStart)}–
        {formatTime(segment.srcEnd)})
      </>
    ) : (
      <>
        Plays in full · <strong>{formatTime(used)}</strong>
      </>
    );
  }

  const gain = segment && Math.abs(segment.gainDb) >= 0.5 ? segment.gainDb : null;
  const customised = track.trimStart !== null || track.trimEnd !== null || track.windowStart !== null;

  return (
    <li ref={setNodeRef} style={style} className={`track-card ${isDragging ? 'dragging' : ''} ${track.status}`}>
      <div className="track-head">
        <button
          type="button"
          className="icon-btn grip"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Move ${track.name}. Use arrow keys or drag to reorder.`}
        >
          <GripIcon />
        </button>
        <span className="track-number">{index + 1}</span>
        <div className="track-title">
          <span className="track-name" title={track.name}>
            {track.name}
          </span>
          <span className="track-detail">{detail}</span>
        </div>
        {track.status === 'ready' && segment && (
          <button
            type="button"
            className={`icon-btn preview ${previewing ? 'active' : ''}`}
            aria-label={previewing ? 'Stop preview' : `Preview ${track.name}`}
            onClick={() => (previewing ? onStopPreview() : onPreview(segment.srcStart))}
          >
            {previewing ? <StopIcon width={18} height={18} /> : <PlayIcon width={18} height={18} />}
          </button>
        )}
        <button type="button" className="icon-btn" aria-label={`Remove ${track.name}`} onClick={onRemove}>
          <CloseIcon width={20} height={20} />
        </button>
      </div>

      {track.status === 'loading' && <div className="track-loading" aria-hidden />}

      {analysis && (
        <>
          <Waveform
            analysis={analysis}
            segment={segment}
            color={track.color}
            name={track.name}
            onMove={onMoveWindow}
            onTrim={onTrim}
          />
          <div className="track-foot">
            <span className="chip">{Number.isFinite(analysis.loudness) ? `${analysis.loudness.toFixed(1)} LUFS` : 'silent'}</span>
            {gain !== null && (
              <span className="chip" title="Level change applied so this track matches the others">
                {gain > 0 ? '+' : ''}
                {gain.toFixed(1)} dB
              </span>
            )}
            {segment && (
              <span className="hint">
                {customised ? (
                  <button type="button" className="link" onClick={onReset}>
                    Reset this song
                  </button>
                ) : segment.windowMax - segment.windowMin > 0.05 ? (
                  'Drag the edges to trim, the middle to move'
                ) : (
                  'Drag the edges to trim'
                )}
              </span>
            )}
          </div>
        </>
      )}
    </li>
  );
}
