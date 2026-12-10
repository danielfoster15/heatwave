import { fingerprint } from '../audio/fingerprint';
import { MAX_TRACKS, normalizeSettings } from '../engine/plan';
import type { PlanSettings } from '../engine/types';
import { TRACK_COLORS } from '../ui/format';
import type { SavedSet, SavedTrack } from './sets';
import { createZip, readZip, type ZipEntry } from './zip';

/**
 * Set files move a set between devices: one .zip holding the songs, unchanged, plus a small
 * JSON description of the set (order, trims, settings). Unzipping one gives the original
 * audio files back too.
 */

export const SET_FILE_EXTENSION = '.heatwave.zip';
export const SET_FILE_ACCEPT = '.zip,application/zip,application/x-zip-compressed';
const MANIFEST = 'heatwave-set.json';
const FORMAT = 'heatwave-set';
const VERSION = 1;

interface ManifestTrack extends SavedTrack {
  /** Path of the song inside the zip. */
  file: string;
  fileName: string;
  type: string;
}

interface Manifest {
  format: typeof FORMAT;
  version: number;
  exportedAt: string;
  set: Omit<SavedSet, 'tracks'> & { tracks: ManifestTrack[] };
}

/** A set read from a set file, ready to save on this device. */
export interface ImportedSet {
  /** The set's id on the device it came from, kept so importing it again is recognised. */
  id: string | null;
  name: string;
  createdAt: number;
  settings: PlanSettings;
  tracks: SavedTrack[];
  totalDuration: number;
  /** The songs, keyed by their fingerprint on this device. */
  files: Map<string, File>;
}

/** A problem with a set file, worded for the user. */
export class SetFileError extends Error {}

export const isSetFile = (file: File) => /\.zip$/i.test(file.name) || /zip/i.test(file.type);

function safeFileName(name: string): string {
  return Array.from(name, (ch) => (ch < ' ' ? ' ' : ch))
    .join('')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 100);
}

export const setFileName = (setName: string) => `${safeFileName(setName) || 'heatwave set'}${SET_FILE_EXTENSION}`;

/** "song.mp3" → "song (2).mp3" if that name is taken. */
function uniqueName(name: string, taken: Set<string>): string {
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  let candidate = name;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${stem} (${n})${ext}`;
  taken.add(candidate.toLowerCase());
  return candidate;
}

/** Packs a saved set and its songs into one set file. */
export async function buildSetFile(set: SavedSet, audio: ReadonlyMap<string, File>, now = new Date()): Promise<Blob> {
  const paths = new Map<string, string>();
  const taken = new Set<string>();
  const songs: { name: string; data: Blob }[] = [];
  const tracks: ManifestTrack[] = set.tracks.map((track) => {
    const file = audio.get(track.audioKey);
    if (!file) throw new SetFileError(`The audio for “${track.name}” is missing, so this set can't be exported.`);
    let path = paths.get(track.audioKey);
    if (!path) {
      path = `songs/${uniqueName(safeFileName(file.name) || 'song', taken)}`;
      paths.set(track.audioKey, path);
      songs.push({ name: path, data: file });
    }
    return { ...track, file: path, fileName: file.name, type: file.type };
  });

  const manifest: Manifest = {
    format: FORMAT,
    version: VERSION,
    exportedAt: now.toISOString(),
    set: { ...set, tracks },
  };
  const readme = [
    `heatwave set: “${set.name}”`,
    '',
    'This file holds a sauna set made with heatwave: its songs (in the songs folder)',
    'plus their order, trims and settings.',
    '',
    'To use it on another device, open heatwave there, go to My sets, tap Import',
    'and choose this file. You don’t need to unzip it.',
    '',
  ].join('\n');

  return createZip(
    [
      { name: MANIFEST, data: new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' }) },
      { name: 'README.txt', data: new Blob([readme], { type: 'text/plain' }) },
      ...songs,
    ],
    now,
  );
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isSha256 = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const seconds = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 86_400 ? v : null);
const color = (v: unknown, i: number) =>
  typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : TRACK_COLORS[i % TRACK_COLORS.length];

const notASetFile = () => new SetFileError("This file isn't a heatwave set file.");

/** Reads a set file, checking every song arrived intact. */
export async function readSetFile(file: Blob): Promise<ImportedSet> {
  let entries: ZipEntry[];
  try {
    entries = await readZip(file);
  } catch {
    throw notASetFile();
  }
  // The description may sit in a folder if the file was unzipped and zipped again.
  const manifestEntry = entries
    .filter((e) => (e.name === MANIFEST || e.name.endsWith(`/${MANIFEST}`)) && !e.name.startsWith('__MACOSX/'))
    .sort((a, b) => a.name.length - b.name.length)[0];
  if (!manifestEntry) throw notASetFile();
  const base = manifestEntry.name.slice(0, -MANIFEST.length);

  let raw: unknown;
  try {
    raw = JSON.parse(await (await manifestEntry.blob()).text());
  } catch {
    throw new SetFileError('This set file is damaged.');
  }
  if (!isRecord(raw) || raw.format !== FORMAT || !isRecord(raw.set)) throw notASetFile();
  if (typeof raw.version !== 'number' || raw.version > VERSION) {
    throw new SetFileError('This set was made with a newer version of heatwave. Update the app, then import it again.');
  }
  const set = raw.set;
  const rawTracks = Array.isArray(set.tracks) ? set.tracks : [];
  if (rawTracks.length === 0) throw new SetFileError('This set file has no songs in it.');
  if (rawTracks.length > MAX_TRACKS) {
    throw new SetFileError(`A set can hold up to ${MAX_TRACKS} songs, and this file has ${rawTracks.length}.`);
  }

  const byPath = new Map(entries.map((e) => [e.name, e]));
  const keyOfPath = new Map<string, string>();
  const files = new Map<string, File>();
  const tracks: SavedTrack[] = [];
  for (const [i, t] of rawTracks.entries()) {
    if (!isRecord(t) || typeof t.file !== 'string') throw new SetFileError('This set file is damaged.');
    const name = text(t.name, 200) || `Song ${i + 1}`;
    let audioKey = keyOfPath.get(t.file);
    if (!audioKey) {
      const entry = byPath.get(base + t.file);
      if (!entry) throw new SetFileError(`“${name}” is missing from this set file.`);
      let song: File;
      try {
        const fileName = text(t.fileName, 255) || t.file.split('/').pop() || name;
        song = new File([await entry.blob()], fileName, { type: text(t.type, 100) });
        audioKey = await fingerprint(await song.arrayBuffer(), song);
      } catch {
        throw new SetFileError(`“${name}” couldn't be read from this set file.`);
      }
      if (isSha256(t.audioKey) && isSha256(audioKey) && audioKey !== t.audioKey) {
        throw new SetFileError(`“${name}” is damaged in this set file.`);
      }
      keyOfPath.set(t.file, audioKey);
      files.set(audioKey, song);
    }
    tracks.push({
      audioKey,
      name,
      color: color(t.color, i),
      trimStart: seconds(t.trimStart),
      trimEnd: seconds(t.trimEnd),
      windowStart: seconds(t.windowStart),
    });
  }

  const created = Number(set.createdAt);
  return {
    id: typeof set.id === 'string' && /^[\w-]{1,64}$/.test(set.id) ? set.id : null,
    name: text(set.name, 80) || 'Imported set',
    createdAt: Number.isFinite(created) && created > 0 ? created : Date.now(),
    settings: normalizeSettings(set.settings),
    tracks,
    totalDuration: seconds(set.totalDuration) ?? 0,
    files,
  };
}

/** True when two versions of a set are the same: name, songs, trims and settings. */
export function sameSet(a: Pick<SavedSet, 'name' | 'settings' | 'tracks'>, b: Pick<SavedSet, 'name' | 'settings' | 'tracks'>) {
  const signature = (s: typeof a) =>
    JSON.stringify([
      s.name,
      normalizeSettings(s.settings),
      s.tracks.map((t) => [t.audioKey, t.name, t.color, t.trimStart, t.trimEnd, t.windowStart]),
    ]);
  return signature(a) === signature(b);
}
