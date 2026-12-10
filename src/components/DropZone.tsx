import { useRef, useState, type DragEvent } from 'react';
import { ACCEPT_ATTR } from '../useHeatwave';
import { MusicIcon, PlusIcon } from '../ui/icons';

interface Props {
  onFiles(files: File[]): void;
  compact: boolean;
  disabled?: boolean;
}

export function DropZone({ onFiles, compact, disabled }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setOver(false);
    if (!disabled) onFiles(Array.from(event.dataTransfer.files));
  };

  return (
    <div
      className={`dropzone ${compact ? 'compact' : ''} ${over ? 'over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
    >
      <input
        ref={input}
        type="file"
        multiple
        accept={ACCEPT_ATTR}
        hidden
        onChange={(e) => {
          onFiles(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
      {compact ? (
        <button type="button" className="btn ghost add-more" onClick={() => input.current?.click()} disabled={disabled}>
          <PlusIcon /> Add another track
        </button>
      ) : (
        <button type="button" className="dropzone-button" onClick={() => input.current?.click()} disabled={disabled}>
          <span className="dropzone-icon">
            <MusicIcon width={28} height={28} />
          </span>
          <span className="dropzone-title">Add your songs</span>
          <span className="dropzone-hint">Drop 3–4 audio files here, or tap to choose · MP3, WAV, FLAC, OGG, M4A</span>
        </button>
      )}
    </div>
  );
}
