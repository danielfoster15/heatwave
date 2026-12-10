import type { MixPlan, PlanSettings } from '../engine/types';
import { LENGTH_OPTIONS } from '../useHeatwave';
import { formatSpan, formatTime } from '../ui/format';

interface Props {
  settings: PlanSettings;
  plan: MixPlan;
  trackCount: number;
  /** Songs have been trimmed by hand: "Full" becomes "Custom" (the trimmed parts, as they are). */
  hasTrims: boolean;
  onChange(patch: Partial<PlanSettings>): void;
  onResetTrims(): void;
}

export function LengthPicker({ settings, plan, trackCount, hasTrims, onChange, onResetTrims }: Props) {
  const natural = plan.naturalDuration;
  const selected = settings.mode.kind === 'full' ? 'full' : settings.mode.seconds / 60;

  return (
    <div className="length-picker">
      <div className="segmented" role="radiogroup" aria-label="Session length">
        {LENGTH_OPTIONS.map((minutes) => {
          const reachable = trackCount === 0 || natural >= minutes * 60 - 0.01;
          return (
            <button
              key={minutes}
              type="button"
              role="radio"
              aria-checked={selected === minutes}
              className={`segment ${selected === minutes ? 'selected' : ''} ${reachable ? '' : 'unreachable'}`}
              onClick={() => onChange({ mode: { kind: 'target', seconds: minutes * 60 } })}
            >
              <span className="segment-value">{minutes}</span>
              <span className="segment-unit">min</span>
            </button>
          );
        })}
        <button
          type="button"
          role="radio"
          aria-checked={selected === 'full'}
          className={`segment full ${selected === 'full' ? 'selected' : ''}`}
          onClick={() => onChange({ mode: { kind: 'full' } })}
        >
          <span className="segment-value">{hasTrims ? 'Custom' : 'Full'}</span>
          <span className="segment-unit">{trackCount ? formatTime(natural) : 'length'}</span>
        </button>
      </div>

      {trackCount > 0 && <LengthSummary plan={plan} settings={settings} trackCount={trackCount} hasTrims={hasTrims} />}
      {hasTrims && (
        <p className="muted small">
          You've trimmed songs by hand, so the set is as long as your trims add up to.{' '}
          <button type="button" className="link" onClick={onResetTrims}>
            Undo all trims
          </button>
        </p>
      )}

      <div className="transition-settings">
        <p className="transition-caption">Between songs: fade out, pause, fade in</p>
        <label className="slider-row">
          <span className="slider-label">
            <span>Fade out / fade in</span>
            <strong>{settings.fadeLength} s</strong>
          </span>
          <input
            type="range"
            min={1}
            max={10}
            step={1}
            value={settings.fadeLength}
            onChange={(e) => onChange({ fadeLength: Number(e.target.value) })}
          />
        </label>
        <label className="slider-row">
          <span className="slider-label">
            <span>Pause between songs</span>
            <strong>{settings.pause === 0 ? 'none' : `${settings.pause} s`}</strong>
          </span>
          <input
            type="range"
            min={0}
            max={5}
            step={0.5}
            value={settings.pause}
            onChange={(e) => onChange({ pause: Number(e.target.value) })}
          />
        </label>
      </div>

      <details className="more-options">
        <summary>More options</summary>
        <label className="toggle-row">
          <input
            type="checkbox"
            checked={settings.matchLoudness}
            onChange={(e) => onChange({ matchLoudness: e.target.checked })}
          />
          <span>
            <strong>Even out loudness</strong>
            <small>Bring every song to the same level so nothing jumps out or drops away.</small>
          </span>
        </label>
        <label className="toggle-row">
          <input
            type="checkbox"
            checked={settings.targetLufs > -13}
            disabled={!settings.matchLoudness}
            onChange={(e) => onChange({ targetLufs: e.target.checked ? -11 : -14 })}
          />
          <span>
            <strong>Louder overall</strong>
            <small>Aim for −11 LUFS instead of the standard −14. Handy for small speakers.</small>
          </span>
        </label>
        <label className="toggle-row">
          <input
            type="checkbox"
            checked={settings.keepLastEnding}
            onChange={(e) => onChange({ keepLastEnding: e.target.checked })}
          />
          <span>
            <strong>End on the last song's real ending</strong>
            <small>If the last song must be shortened, skip into it instead of fading it out early.</small>
          </span>
        </label>
        <label className="slider-row">
          <span className="slider-label">
            <span>Final fade-out</span>
            <strong>{settings.endFade} s</strong>
            <small>Used when the set has to end part-way through a song.</small>
          </span>
          <input
            type="range"
            min={3}
            max={20}
            step={1}
            value={settings.endFade}
            onChange={(e) => onChange({ endFade: Number(e.target.value) })}
          />
        </label>
      </details>
    </div>
  );
}

function LengthSummary({
  plan,
  settings,
  trackCount,
  hasTrims,
}: {
  plan: MixPlan;
  settings: PlanSettings;
  trackCount: number;
  hasTrims: boolean;
}) {
  if (!plan.feasible && settings.mode.kind === 'target') {
    return (
      <p className="summary warn" role="status">
        Your songs add up to <strong>{formatTime(plan.naturalDuration)}</strong>
        {trackCount > 1 && settings.pause > 0 ? ' including the pauses' : ''} —{' '}
        <strong>{formatSpan(plan.shortfall)}</strong> short of {settings.mode.seconds / 60} minutes. Add another song
        {hasTrims ? ', undo some trims,' : ''} or choose <em>{hasTrims ? 'Custom' : 'Full'}</em>.
      </p>
    );
  }
  const cut = plan.naturalDuration - plan.totalDuration;
  return (
    <p className="summary" role="status">
      <strong>{formatTime(plan.totalDuration)}</strong> set · {trackCount} {trackCount === 1 ? 'song' : 'songs'}
      {cut > 1 && <> · {formatSpan(cut)} trimmed</>}
    </p>
  );
}
