import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DropZone } from './components/DropZone';
import { ImportButton } from './components/ImportButton';
import { ImportStatus } from './components/ImportStatus';
import { LengthPicker } from './components/LengthPicker';
import { Player } from './components/Player';
import { SetBar } from './components/SetBar';
import { SetLibrary } from './components/SetLibrary';
import { Timeline } from './components/Timeline';
import { TrackList } from './components/TrackList';
import { exportFormats, saveFile } from './platform/files';
import { storageUsage } from './storage/sets';
import { useHeatwave, type TrackItem } from './useHeatwave';
import { mixFileName } from './ui/format';
import { DownloadIcon, Logo, SparkIcon } from './ui/icons';

/** Plays the original file from a given point, so the user can hear which part of a song is used. */
function usePreview(beforeStart: () => void, liveIds: string[]) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const urls = useRef(new Map<string, string>());
  const [previewingId, setPreviewingId] = useState<string | null>(null);

  const stop = useCallback(() => {
    audio.current?.pause();
    setPreviewingId(null);
  }, []);

  const start = useCallback(
    (track: TrackItem, from: number) => {
      beforeStart();
      if (!audio.current) {
        audio.current = new Audio();
        audio.current.onended = () => setPreviewingId(null);
      }
      let url = urls.current.get(track.id);
      if (!url) {
        url = URL.createObjectURL(track.file);
        urls.current.set(track.id, url);
      }
      audio.current.src = `${url}#t=${from.toFixed(2)}`;
      void audio.current.play().catch(() => setPreviewingId(null));
      setPreviewingId(track.id);
    },
    [beforeStart],
  );

  // Let go of previews for songs that are no longer in the set.
  const idsKey = liveIds.join(',');
  useEffect(() => {
    const live = new Set(idsKey.split(','));
    for (const [id, url] of urls.current) {
      if (live.has(id)) continue;
      URL.revokeObjectURL(url);
      urls.current.delete(id);
    }
    setPreviewingId((current) => {
      if (current && !live.has(current)) {
        audio.current?.pause();
        return null;
      }
      return current;
    });
  }, [idsKey]);

  return { previewingId, start, stop };
}

export default function App() {
  const hw = useHeatwave();
  const { tracks, plan, mix, mp3, settings } = hw;
  const playerAudio = useRef<HTMLAudioElement | null>(null);
  const pausePlayer = useCallback(() => playerAudio.current?.pause(), []);
  const preview = usePreview(
    pausePlayer,
    tracks.map((t) => t.id),
  );
  const [showLibrary, setShowLibrary] = useState(false);
  const [usage, setUsage] = useState<number | null>(null);
  // Opening a different set (from the library, an import or Save set) puts the songs back in view.
  const openSetId = hw.openSet?.id ?? null;
  const [shownSetId, setShownSetId] = useState(openSetId);
  if (openSetId !== shownSetId) {
    setShownSetId(openSetId);
    setShowLibrary(false);
  }
  const importing = hw.importState.status === 'reading';
  const libraryVisible =
    hw.storageAvailable &&
    (showLibrary ||
      hw.importState.status === 'done' ||
      (!hw.restoring && tracks.length === 0 && hw.library.length > 0));
  useEffect(() => {
    if (libraryVisible) void storageUsage().then(setUsage);
  }, [libraryVisible, hw.library]);

  // Accept files dropped anywhere on the page (and stop the browser from opening them).
  const { addFiles } = hw;
  useEffect(() => {
    const over = (e: DragEvent) => e.preventDefault();
    const drop = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer?.files.length) addFiles(Array.from(e.dataTransfer.files));
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, [addFiles]);

  const trackMeta = useMemo(() => tracks.map(({ id, name, color }) => ({ id, name, color })), [tracks]);
  const hasPlan = plan.segments.length > 0;
  const canCreate = hasPlan && !hw.busy && (plan.feasible || settings.mode.kind === 'full');
  const errors = tracks.filter((t) => t.status === 'error').length;

  const [saveError, setSaveError] = useState<string | null>(null);
  const save = (blob: Blob, name: string) =>
    saveFile(blob, name).then(
      () => setSaveError(null),
      (err: unknown) => setSaveError(err instanceof Error ? err.message : String(err)),
    );
  const downloadWav = () => {
    if (mix.status === 'ready') void save(mix.blob, mixFileName(mix.plan.totalDuration, 'wav'));
  };
  const downloadMp3 = async () => {
    if (mix.status !== 'ready') return;
    const name = mixFileName(mix.plan.totalDuration, 'mp3');
    const blob = await hw.exportMp3();
    if (blob) await save(blob, name);
  };

  const createLabel = mix.status === 'ready' || mix.status === 'error' ? 'Update my set' : 'Create my set';

  return (
    <div className="app">
      <header className="app-header">
        <Logo width={44} height={44} />
        <div>
          <h1>heatwave</h1>
          <p>Smooth, perfectly timed music for your Aufguss.</p>
        </div>
      </header>

      <SetBar
        openSet={hw.openSet}
        saveState={hw.saveState}
        trackCount={tracks.length}
        libraryCount={hw.library.length}
        suggestedName={`Sauna set ${hw.library.length + 1}`}
        libraryOpen={libraryVisible}
        storageAvailable={hw.storageAvailable}
        onToggleLibrary={() => setShowLibrary(!libraryVisible)}
        onSaveAs={hw.saveAs}
        onRename={hw.renameOpenSet}
        onNew={() => {
          hw.newSet();
          setShowLibrary(false);
        }}
      />

      <main>
        <ImportStatus state={hw.importState} onResolve={hw.resolveImport} onDismiss={hw.dismissImport} />

        {libraryVisible && (
          <SetLibrary
            sets={hw.library}
            openSetId={hw.openSet?.id ?? null}
            hasUnsavedWork={hw.hasUnsavedWork}
            usage={usage}
            onOpen={(id) => {
              setShowLibrary(false);
              void hw.openSavedSet(id);
            }}
            onDelete={(id) => void hw.deleteSavedSet(id)}
            onExport={hw.exportSetFile}
            onImport={(file) => void hw.importSetFile(file)}
            importing={importing}
            onClose={tracks.length > 0 ? () => setShowLibrary(false) : undefined}
          />
        )}

        <section className="card" aria-labelledby="step-songs">
          <h2 id="step-songs">
            <span className="step">1</span> Songs, in playing order
          </h2>
          {tracks.length > 0 && (
            <TrackList
              tracks={tracks}
              plan={plan}
              previewingId={preview.previewingId}
              onMove={hw.moveTrack}
              onRemove={hw.removeTrack}
              onMoveWindow={hw.moveWindow}
              onTrim={hw.trimTrack}
              onReset={hw.resetTrack}
              onPreview={preview.start}
              onStopPreview={preview.stop}
            />
          )}
          <DropZone onFiles={hw.addFiles} compact={tracks.length > 0} />
          {tracks.length === 0 && (
            <p className="muted small center">
              Moving a set from another device?{' '}
              <ImportButton className="link" onFile={(file) => void hw.importSetFile(file)} disabled={importing}>
                Import a set file
              </ImportButton>
            </p>
          )}
          {tracks.length > 1 && <p className="muted small">Drag ⠿ to change the order.</p>}
          {hw.notice && (
            <p className="notice" role="status">
              {hw.notice}{' '}
              <button type="button" className="link" onClick={hw.dismissNotice}>
                OK
              </button>
            </p>
          )}
          {errors > 0 && (
            <p className="notice warn" role="status">
              {errors === 1 ? 'One file' : `${errors} files`} couldn't be read and {errors === 1 ? "isn't" : "aren't"} part of
              the set.
            </p>
          )}
        </section>

        <section className="card" aria-labelledby="step-length">
          <h2 id="step-length">
            <span className="step">2</span> Session length
          </h2>
          <LengthPicker
            settings={settings}
            plan={plan}
            trackCount={plan.segments.length}
            hasTrims={hw.hasTrims}
            onChange={hw.updateSettings}
            onResetTrims={hw.resetAllTrims}
          />
          {hasPlan && plan.segments.length > 0 && <Timeline plan={plan} tracks={trackMeta} />}
        </section>

        <section className="card mix-card" aria-labelledby="step-mix">
          <h2 id="step-mix">
            <span className="step">3</span> Your set
          </h2>

          {!hasPlan && <p className="muted">Add a few songs and your set will appear here.</p>}

          {hasPlan && (mix.status !== 'ready' || hw.isStale) && mix.status !== 'rendering' && (
            <>
              {hw.isStale && <p className="notice">You've made changes since this set was mixed.</p>}
              <button type="button" className="btn primary big" onClick={hw.createMix} disabled={!canCreate}>
                <SparkIcon /> {createLabel}
              </button>
              {hw.busy && <p className="muted small center">Waiting for the songs to finish loading…</p>}
            </>
          )}

          {mix.status === 'rendering' && (
            <div className="progress-block" role="status" aria-live="polite">
              <div className="progress-label">Mixing your set… {Math.round(mix.progress * 100)}%</div>
              <div className="progress">
                <div className="progress-fill" style={{ width: `${mix.progress * 100}%` }} />
              </div>
            </div>
          )}

          {mix.status === 'error' && <p className="notice warn">Mixing failed: {mix.message}</p>}

          {mix.status === 'ready' && (
            <>
              <Player url={mix.url} plan={mix.plan} tracks={mix.tracks} audioRef={playerAudio} onPlay={preview.stop} />
              <div className="downloads">
                {exportFormats.includes('wav') && (
                  <button type="button" className="btn secondary" onClick={downloadWav}>
                    <DownloadIcon /> WAV <small>{(mix.blob.size / 1e6).toFixed(0)} MB · best quality</small>
                  </button>
                )}
                {exportFormats.includes('mp3') && (
                  <button type="button" className="btn secondary" onClick={downloadMp3} disabled={mp3.status === 'encoding'}>
                    <DownloadIcon />
                    {mp3.status === 'encoding' ? (
                      <>
                        MP3 <small>encoding {Math.round(mp3.progress * 100)}%</small>
                      </>
                    ) : (
                      <>
                        MP3 <small>~{Math.round((mix.plan.totalDuration * 40) / 1e3)} MB · 320 kbps</small>
                      </>
                    )}
                  </button>
                )}
              </div>
              {mp3.status === 'error' && <p className="notice warn">{mp3.message}</p>}
              {saveError && <p className="notice warn">Couldn't save the file: {saveError}</p>}
            </>
          )}
        </section>
      </main>

      <footer className="app-footer">
        Everything happens on this device. Your music is never uploaded.
      </footer>
    </div>
  );
}
