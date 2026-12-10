import type { MixPlan, PlanSettings } from '../engine/types';
import { LENGTH_OPTIONS } from '../useHeatwave';
import { formatSpan, formatTime } from '../ui/format';

interface Props {
  settings: PlanSettings;
  plan: MixPlan;
  trackCount: number;
  onChange(patch: Partial<PlanSettings>): void;
}

export function LengthPicker({ settings, plan, trackCount, onChange }: Props) {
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
          <span className="segment-value">Full</span>
          <span className="segment-unit">{trackCount ? formatTime(natural) : 'length'}</span>
        </button>
      </div>

      {trackCount > 0 && <LengthSummary plan={plan} settings={settings} trackCount={trackCount} />}

      <label className="slider-row">
        <span className="slider-label">
          <span>Crossfade between songs</span>
          <strong>{settings.crossfade} s</strong>
        </span>
        <input
          type="range"
          min={2}
          max={16}
          step={1}
          value={settings.crossfade}
          onChange={(e) => onChange({ crossfade: Number(e.target.value) })}
        />
      </label>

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

function LengthSummary({ plan, settings, trackCount }: { plan: MixPlan; settings: PlanSettings; trackCount: number }) {
  if (!plan.feasible && settings.mode.kind === 'target') {
    return (
      <p className="summary warn" role="status">
        Your songs add up to <strong>{formatTime(plan.naturalDuration)}</strong> with crossfades —{' '}
        <strong>{formatSpan(plan.shortfall)}</strong> short of {settings.mode.seconds / 60} minutes. Add another song or
        choose <em>Full</em>.
      </p>
    );
  }
  const cut = plan.naturalDuration - plan.totalDuration;
  return (
    <p className="summary" role="status">
      <strong>{formatTime(plan.totalDuration)}</strong> set · {trackCount} {trackCount === 1 ? 'song' : 'songs'}
      {trackCount > 1 && ` · ${trackCount - 1} crossfade${trackCount > 2 ? 's' : ''}`}
      {cut > 1 && <> · {formatSpan(cut)} trimmed</>}
    </p>
  );
}
