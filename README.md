# heatwave

Music set tool for sauna masters. Give it 3–4 songs, put them in order, pick a
session length (12, 13, 14 or 15 minutes, or the full length), and it builds
one continuous track. Between songs it fades out, pauses for a second and fades
the next song in. It trims the songs to fit the time exactly and keeps every song
at the same volume. Play it in the app
or download it as WAV or MP3.

Everything runs on the device. Songs are never uploaded, and once the app has
been opened once it also works offline (saunas rarely have good Wi‑Fi). Sets
you save, songs included, are stored on the device too.

## Using it

1. **Add songs.** Drop files on the page or tap to choose them. Any format the
   browser can decode works: MP3, WAV, FLAC, OGG/Opus, M4A/AAC (Safari/Chrome).
2. **Set the order.** Drag the ⠿ handle (touch: press and hold). Keyboard:
   focus the handle, Space, arrow keys, Space.
3. **Pick the length.** 12–15 min or *Full*. A length your songs can't reach is
   greyed out, and the app tells you how much music is missing.
4. **Optional: trim by hand.** Each song's waveform has a box around the part
   that plays. Drag the box's **edges** to trim the start or end (keyboard: focus
   a handle, ←/→ = 1 s, Shift = 5 s). The first time you do, every song keeps
   exactly what it plays now and the length switches to **Custom**: the set
   becomes as long as your trims add up to, e.g. 12:37. Drag the **middle** of the
   box to move it, e.g. to the chorus instead of the intro. *Reset this song* and
   *Undo all trims* put things back.
5. **Create my set**, then press play or download it. The big clock shows the
   time *remaining*, and the timeline shows which song is on.
6. **Save it.** Name the set and tap *Save set*. Everything is stored on this
   device: the songs themselves, their order, trims and all settings. After that,
   changes save automatically. *My sets* lists your sets to open or delete, and
   the app reopens your last set on launch with its mix rebuilt and ready to play.
7. **Move it to another device.** In *My sets*, tap *Export* on a set: you get one
   file (e.g. `Friday Aufguss.heatwave.zip`) with the songs, order, trims and
   settings. Where the device can, *Send to a device…* opens the share sheet
   (AirDrop and so on). On the other device, tap *My sets → Import* (or *Import a
   set file* on an empty screen, or just drop the file on the page). If that set
   is already there in a different version, you choose *Replace mine* or *Keep
   both*.

   A set file is a normal zip, so unzipping it gives you the original songs back
   (in `songs/`), next to `heatwave-set.json`, which describes the set. Each song
   is checked against its fingerprint when importing, so a damaged file is caught
   rather than silently imported.

## How the mixing works

All of this lives in [`src/engine`](src/engine), plain TypeScript with no
browser dependencies (unit-tested in Node, reusable in a native app).

| Step | What happens | File |
| --- | --- | --- |
| Analysis | Measures each song's loudness the way broadcasters do (ITU‑R BS.1770 / EBU R128 LUFS), finds leading/trailing silence, and draws the waveform. | `analysis.ts`, `loudness.ts` |
| Fitting | Removes exactly the time needed to hit the target (songs + pauses). Longer songs give up more; every song keeps at least a minute. Earlier songs are cut at the end; the last song is entered later so the set **ends on its real ending** (optional). | `plan.ts` |
| Loudness | Measures the loudness of the *part that's actually used* and turns every song to the same level (−14 LUFS by default, −11 with "Louder"). | `plan.ts` |
| Transitions | Each song fades out, then 1 s of true silence, then the next song fades in (fade 4 s and pause 1 s by default, both adjustable). Leading/trailing silence in the files is removed first, so the pause is exactly what you set. The set starts on the first song's natural beginning and, if the last song isn't cut, ends on its natural ending. | `plan.ts`, `render.ts` |
| Safety | A look‑ahead peak limiter at −1 dBFS catches anything the level matching pushed too high, so nothing clips. | `limiter.ts` |
| Output | 44.1 kHz 16‑bit WAV (dithered) or 320 kbps MP3 (LAME compiled to WebAssembly). | `wav.ts`, `worker/engine.worker.ts` |

In a test mix of four songs ranging from −25.6 to −7.5 LUFS (an 18 dB spread),
every song came out at −14.0 LUFS on ffmpeg's EBU R128 meter, with no
clipping and an exact length.

## Tech stack

- **Vite + React + TypeScript**: a single interactive screen with heavy client-side processing.
- **Web Audio `decodeAudioData`** for decoding all formats; mixing runs in a **Web Worker** so the UI stays smooth.
- **@dnd-kit** for drag-and-drop that works with mouse, touch and keyboard.
- **vite-plugin-pwa**: installable to the home screen, works offline.
- **IndexedDB** for saved sets: audio files are stored once each by content fingerprint, so a song used in several sets takes space once. The app asks the browser to keep this storage persistent.
- **Vitest** for the engine and storage tests (including a check against ffmpeg's loudness meter when ffmpeg is installed).

### Android and iOS (next step)

The plan is [Capacitor](https://capacitorjs.com): it packages this same web app
as a native Android/iOS app, and the Web Audio code keeps working inside it
(React Native couldn't run it). Roughly:

```bash
npm i @capacitor/core @capacitor/cli @capacitor/android @capacitor/ios
npx cap init heatwave com.example.heatwave --web-dir dist
npm run build && npx cap add android && npx cap add ios
```

The only piece that needs a native version is saving and sharing files (the
finished mix and set files): [`src/platform/files.ts`](src/platform/files.ts)
is the single place to swap in a share sheet / Filesystem-plugin implementation. Until then, the PWA can
already be installed on phones from the browser ("Add to Home Screen").

## Development

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # engine unit tests
npm run typecheck
npm run lint
npm run build      # production build in dist/ (static files, host anywhere)
```

## Project layout

```
src/
  engine/        loudness, analysis, planning, limiter, renderer, WAV (pure TS)
  worker/        Web Worker that holds decoded audio, analyses, renders, encodes MP3
  audio/         browser decoding + the main-thread client for the worker
  platform/      how finished files are saved (swap per platform)
  storage/       saved sets in IndexedDB (songs stored once, shared between sets),
                 set files for moving sets between devices (a small zip reader/writer)
  components/    SetBar, SetLibrary, DropZone, TrackList, Waveform, LengthPicker, Timeline, Player
  useHeatwave.ts app state: tracks, settings, plan, mix
tests/          Vitest tests (engine + storage)
```

## Ideas for later

- Phrase‑aware cuts (detect tempo/phrases so a fade starts at the end of a musical phrase).
- Optional crossfade mode as an alternative transition style.
- Per‑song volume nudge and fade length.
- Sync sets between devices automatically (would need an account and a server; set files work without one).
