import type { ImportState } from '../useHeatwave';

interface Props {
  state: ImportState;
  onResolve(choice: 'replace' | 'copy' | 'cancel'): void;
  onDismiss(): void;
}

const savedOn = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Progress and questions while a set file is imported. */
export function ImportStatus({ state, onResolve, onDismiss }: Props) {
  if (state.status === 'idle') return null;

  if (state.status === 'reading') {
    return (
      <p className="notice import-status" role="status" aria-live="polite">
        {state.fileName ? `Importing “${state.fileName}”…` : 'Importing…'}
      </p>
    );
  }

  if (state.status === 'conflict') {
    const { incoming, existing } = state;
    return (
      <div className="confirm-row import-status" role="alertdialog" aria-label="This set is already on this device">
        <span>
          <strong>“{existing.name}”</strong> is already on this device (last changed {savedOn(existing.updatedAt)}), and this
          file has a different version{incoming.name !== existing.name ? `, called “${incoming.name}”` : ''}.
        </span>
        <button type="button" className="btn primary small" onClick={() => onResolve('replace')}>
          Replace mine
        </button>
        <button type="button" className="btn secondary small" onClick={() => onResolve('copy')}>
          Keep both
        </button>
        <button type="button" className="btn secondary small" onClick={() => onResolve('cancel')}>
          Cancel
        </button>
      </div>
    );
  }

  return (
    <p className={`notice import-status ${state.status === 'error' ? 'warn' : ''}`} role="status">
      {state.status === 'error' ? `Couldn't import the set. ${state.message}` : state.message}{' '}
      <button type="button" className="link" onClick={onDismiss}>
        OK
      </button>
    </p>
  );
}
