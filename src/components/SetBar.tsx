import { useState, type FormEvent } from 'react';
import type { OpenSetInfo, SaveState } from '../useHeatwave';
import { PlusIcon } from '../ui/icons';

interface Props {
  openSet: OpenSetInfo | null;
  saveState: SaveState;
  trackCount: number;
  libraryCount: number;
  suggestedName: string;
  libraryOpen: boolean;
  storageAvailable: boolean;
  onToggleLibrary(): void;
  onSaveAs(name: string): void;
  onRename(name: string): void;
  onNew(): void;
}

/** The current set's name and save state, plus My sets / New. */
export function SetBar(props: Props) {
  const { openSet, saveState, trackCount, libraryCount, libraryOpen, storageAvailable } = props;
  const [confirmNew, setConfirmNew] = useState(false);
  const unsaved = !openSet && trackCount > 0;

  const startNew = () => {
    if (unsaved) setConfirmNew(true);
    else props.onNew();
  };

  return (
    <div className="setbar">
      <div className="setbar-main">
        {!storageAvailable ? (
          <span className="muted small">Saving sets isn't available in this browser.</span>
        ) : openSet ? (
          <>
            <SetNameInput key={openSet.id} name={openSet.name} onRename={props.onRename} />
            <SaveBadge state={saveState} />
          </>
        ) : trackCount > 0 ? (
          <SaveForm suggestedName={props.suggestedName} onSave={props.onSaveAs} />
        ) : (
          <span className="setbar-title">New set</span>
        )}
      </div>
      {storageAvailable && (
        <div className="setbar-actions">
          <button type="button" className="btn secondary small" onClick={props.onToggleLibrary} aria-expanded={libraryOpen}>
            My sets{libraryCount > 0 && <span className="count">{libraryCount}</span>}
          </button>
          {(openSet || trackCount > 0) && (
            <button type="button" className="btn secondary small" onClick={startNew}>
              <PlusIcon width={18} height={18} /> New
            </button>
          )}
        </div>
      )}
      {confirmNew && (
        <div className="confirm-row" role="alertdialog" aria-label="Start a new set?">
          <span>These songs aren't saved. Start a new set anyway?</span>
          <button
            type="button"
            className="btn danger small"
            onClick={() => {
              setConfirmNew(false);
              props.onNew();
            }}
          >
            Discard
          </button>
          <button type="button" className="btn secondary small" onClick={() => setConfirmNew(false)}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}

function SaveForm({ suggestedName, onSave }: { suggestedName: string; onSave(name: string): void }) {
  const [name, setName] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave(name.trim() || suggestedName);
  };
  return (
    <form className="save-form" onSubmit={submit}>
      <input
        className="text-input"
        value={name}
        placeholder={suggestedName}
        onChange={(e) => setName(e.target.value)}
        aria-label="Name for this set"
        maxLength={80}
      />
      <button type="submit" className="btn primary small">
        Save set
      </button>
    </form>
  );
}

function SetNameInput({ name, onRename }: { name: string; onRename(name: string): void }) {
  const [draft, setDraft] = useState(name);
  const commit = () => {
    if (draft.trim()) onRename(draft);
    else setDraft(name);
  };
  return (
    <input
      className="text-input set-name"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setDraft(name);
          requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
        }
      }}
      aria-label="Set name (tap to rename)"
      maxLength={80}
    />
  );
}

function SaveBadge({ state }: { state: SaveState }) {
  if (state.status === 'saving') return <span className="save-badge">Saving…</span>;
  if (state.status === 'saved') return <span className="save-badge ok">✓ Saved on this device</span>;
  if (state.status === 'error') return <span className="save-badge warn">{state.message}</span>;
  return null;
}
