import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import type { MixPlan } from '../engine/types';
import type { TrackMeta } from '../useHeatwave';
import { formatTime } from '../ui/format';
import { PauseIcon, PlayIcon } from '../ui/icons';
import { Timeline } from './Timeline';

interface Props {
  url: string;
  plan: MixPlan;
  tracks: TrackMeta[];
  audioRef: RefObject<HTMLAudioElement | null>;
  onPlay(): void;
}

/** Which song is "on" at time t: the switch happens halfway through the pause between two songs. */
function currentIndex(plan: MixPlan, t: number): number {
  let index = 0;
  plan.segments.forEach((seg, i) => {
    if (i === 0) return;
    const prev = plan.segments[i - 1];
    const prevEnd = prev.outStart + prev.srcEnd - prev.srcStart;
    if (t >= (prevEnd + seg.outStart) / 2) index = i;
  });
  return index;
}

export function Player({ url, plan, tracks, audioRef, onPlay }: Props) {
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const raf = useRef(0);
  const total = plan.totalDuration;

  // Smooth clock while playing.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const tick = () => {
      setTime(audio.currentTime);
      raf.current = requestAnimationFrame(tick);
    };
    if (playing) raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [playing, audioRef]);

  // Lock-screen / notification controls on phones.
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: `Sauna set · ${formatTime(total)}`,
      artist: tracks.map((t) => t.name).join(' → '),
      album: 'heatwave',
    });
    const audio = audioRef.current;
    navigator.mediaSession.setActionHandler('play', () => audio?.play());
    navigator.mediaSession.setActionHandler('pause', () => audio?.pause());
    navigator.mediaSession.setActionHandler('seekto', (d) => {
      if (audio && d.seekTime !== undefined) audio.currentTime = d.seekTime;
    });
  }, [tracks, total, audioRef]);

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      onPlay();
      void audio.play();
    } else audio.pause();
  };

  const seek = (t: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = Math.min(total, Math.max(0, t));
    setTime(audio.currentTime);
  };

  const now = tracks.find((t) => t.id === plan.segments[currentIndex(plan, time)]?.id);
  const nowIndex = currentIndex(plan, time);

  return (
    <div className="player">
      <audio
        ref={audioRef}
        src={url}
        preload="auto"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={(e) => !playing && setTime(e.currentTarget.currentTime)}
        onSeeked={(e) => setTime(e.currentTarget.currentTime)}
      />
      <div className="player-main">
        <button type="button" className="play-btn" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? <PauseIcon width={30} height={30} /> : <PlayIcon width={30} height={30} />}
        </button>
        <div className="player-clock">
          <div className="clock-remaining" aria-label="Time remaining">
            −{formatTime(total - time)}
          </div>
          <div className="clock-sub">
            {formatTime(time)} of {formatTime(total)}
          </div>
        </div>
        {now && (
          <div className="now-playing" style={{ '--track-color': now.color } as CSSProperties}>
            <span className="now-label">Now · {nowIndex + 1}</span>
            <span className="now-name">{now.name}</span>
          </div>
        )}
      </div>
      <Timeline plan={plan} tracks={tracks} currentTime={time} onSeek={seek} />
    </div>
  );
}
