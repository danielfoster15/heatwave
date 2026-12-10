import { useState } from 'react';
import type { SavedSet } from '../storage/sets';
import { formatTime } from '../ui/format';
import { CloseIcon } from '../ui/icons';

interface Props {
  sets: SavedSet[];
  openSetId: string | null;
  hasUnsavedWork: boolean;
  usage: number | null;
  onOpen(id: string): void;
  onDelete(id: string): void;
  onClose?(): void;
}

const savedOn = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** Saved sets on this device: open one, or delete it. */
export function SetLibrary({ sets, openSetId, hasUnsavedWork, usage, onOpen, onDelete, onClose }: Props) {
  const [confirm, setConfirm] = useState<{ id: string; kind: 'open' | 'delete' } | null>(null);

  return (
    <section className="card library" aria-labelledby="library-title">
      <div className="library-head">
        <h2 id="library-title">My sets</h2>
        {onClose && (
          <button type="button" className="icon-btn" aria-label="Close My sets" onClick={onClose}>
            <CloseIcon width={20} height={20} />
          </button>
        )}
      </div>

      {sets.length === 0 ? (
        <p className="muted">No saved sets yet. Add your songs, then tap Save set: songs, order, trims and settings are all kept.</p>
      ) : (
        <ul className="library-list">
          {sets.map((set) => {
            const isOpen = set.id === openSetId;
            const asking = confirm?.id === set.id ? confirm.kind : null;
            return (
              <li key={set.id} className={`library-item ${isOpen ? 'current' : ''}`}>
                <div className="library-info">
                  <span className="library-name">{set.name}</span>
                  <span className="library-meta">
                    {set.tracks.length} {set.tracks.length === 1 ? 'song' : 'songs'} · {formatTime(set.totalDuration)} ·{' '}
                    {savedOn(set.updatedAt)}
                  </span>
                </div>
                {asking === 'delete' ? (
                  <div className="confirm-row inline">
                    <span>Delete this set?</span>
                    <button
                      type="button"
                      className="btn danger small"
                      onClick={() => {
                        setConfirm(null);
                        onDelete(set.id);
                      }}
                    >
                      Delete
                    </button>
                    <button type="button" className="btn secondary small" onClick={() => setConfirm(null)}>
                      Cancel
                    </button>
                  </div>
                ) : asking === 'open' ? (
                  <div className="confirm-row inline">
                    <span>Your current songs aren't saved.</span>
                    <button
                      type="button"
                      className="btn primary small"
                      onClick={() => {
                        setConfirm(null);
                        onOpen(set.id);
                      }}
                    >
                      Open anyway
                    </button>
                    <button type="button" className="btn secondary small" onClick={() => setConfirm(null)}>
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div className="library-actions">
                    {isOpen ? (
                      <span className="chip">Open now</span>
                    ) : (
                      <button
                        type="button"
                        className="btn primary small"
                        onClick={() => (hasUnsavedWork ? setConfirm({ id: set.id, kind: 'open' }) : onOpen(set.id))}
                      >
                        Open
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn secondary small"
                      aria-label={`Delete ${set.name}`}
                      onClick={() => setConfirm({ id: set.id, kind: 'delete' })}
                    >
                      Delete
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="muted small">
        Saved on this device only{usage !== null && usage > 0 ? ` · ${(usage / 1e6).toFixed(0)} MB used` : ''}.
      </p>
    </section>
  );
}
