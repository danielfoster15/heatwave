import { useState } from 'react';
import { canShareFile, saveFile, shareFile } from '../platform/files';
import type { SavedSet } from '../storage/sets';
import { formatTime } from '../ui/format';
import { CloseIcon } from '../ui/icons';
import { ImportButton } from './ImportButton';

interface Props {
  sets: SavedSet[];
  openSetId: string | null;
  hasUnsavedWork: boolean;
  usage: number | null;
  onOpen(id: string): void;
  onDelete(id: string): void;
  onExport(id: string): Promise<File>;
  onImport(file: File): void;
  importing: boolean;
  onClose?(): void;
}

type ExportStatus =
  | { id: string; status: 'working' }
  | { id: string; status: 'done'; file: File; shareable: boolean }
  | { id: string; status: 'error'; message: string };

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

const savedOn = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** Saved sets on this device: open, export or delete one, or import one from another device. */
export function SetLibrary(props: Props) {
  const { sets, openSetId, hasUnsavedWork, usage, onOpen, onDelete, onClose } = props;
  const [confirm, setConfirm] = useState<{ id: string; kind: 'open' | 'delete' } | null>(null);
  const [exporting, setExporting] = useState<ExportStatus | null>(null);

  const exportSet = async (id: string) => {
    setExporting({ id, status: 'working' });
    try {
      const file = await props.onExport(id);
      await saveFile(file, file.name);
      setExporting({ id, status: 'done', file, shareable: canShareFile(file) });
    } catch (err) {
      setExporting({ id, status: 'error', message: errorText(err) });
    }
  };

  const share = (file: File) =>
    shareFile(file).catch((err: unknown) =>
      setExporting((current) => (current ? { id: current.id, status: 'error', message: errorText(err) } : current)),
    );

  return (
    <section className="card library" aria-labelledby="library-title">
      <div className="library-head">
        <h2 id="library-title">My sets</h2>
        <div className="library-head-actions">
          <ImportButton className="btn secondary small" onFile={props.onImport} disabled={props.importing}>
            Import
          </ImportButton>
          {onClose && (
            <button type="button" className="icon-btn" aria-label="Close My sets" onClick={onClose}>
              <CloseIcon width={20} height={20} />
            </button>
          )}
        </div>
      </div>

      {sets.length === 0 ? (
        <p className="muted">
          No saved sets yet. Add your songs, then tap Save set: songs, order, trims and settings are all kept. Made a set on
          another device? Export it there, then tap Import here.
        </p>
      ) : (
        <ul className="library-list">
          {sets.map((set) => {
            const isOpen = set.id === openSetId;
            const asking = confirm?.id === set.id ? confirm.kind : null;
            const exportStatus = exporting?.id === set.id ? exporting : null;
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
                      aria-label={`Export ${set.name}`}
                      onClick={() => void exportSet(set.id)}
                      disabled={exportStatus?.status === 'working'}
                    >
                      {exportStatus?.status === 'working' ? 'Exporting…' : 'Export'}
                    </button>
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
                {exportStatus?.status === 'done' && (
                  <div className="export-note" role="status">
                    <span>
                      ✓ Saved <strong>{exportStatus.file.name}</strong> ({(exportStatus.file.size / 1e6).toFixed(0)} MB), with
                      all its songs. On your other device, open heatwave and tap My sets → Import.
                    </span>
                    {exportStatus.shareable && (
                      <button type="button" className="btn secondary small" onClick={() => void share(exportStatus.file)}>
                        Send to a device…
                      </button>
                    )}
                    <button type="button" className="link" onClick={() => setExporting(null)}>
                      OK
                    </button>
                  </div>
                )}
                {exportStatus?.status === 'error' && (
                  <div className="export-note warn" role="status">
                    <span>Couldn't export this set: {exportStatus.message}</span>
                    <button type="button" className="link" onClick={() => setExporting(null)}>
                      OK
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="muted small">
        Saved on this device{usage !== null && usage > 0 ? ` · ${(usage / 1e6).toFixed(0)} MB used` : ''}. To move a set to
        another phone or computer, Export it here and Import it there.
      </p>
    </section>
  );
}
