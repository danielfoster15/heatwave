import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, MAX_TRACKS } from '../../src/engine/plan';
import { buildSetFile, readSetFile, sameSet, setFileName } from '../../src/storage/setFile';
import type { SavedSet } from '../../src/storage/sets';
import { createZip, readZip } from '../../src/storage/zip';

const work = mkdtempSync(join(tmpdir(), 'heatwave-setfile-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

function song(name: string, seed: number, size = 4000) {
  const data = new Uint8Array(size).map((_, i) => (i * seed + seed * 31) & 0xff);
  return { key: sha(data), file: new File([data], name, { type: 'audio/mpeg' }), data };
}

const a = song('01 Calm Birch.mp3', 3);
const b = song('song.mp3', 5);
const c = song('song.mp3', 9); // a different song with the same file name

function makeSet(overrides: Partial<SavedSet> = {}): SavedSet {
  return {
    id: 'sabc123',
    name: 'Friday Aufguss',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_100_000,
    settings: { ...DEFAULT_SETTINGS, mode: { kind: 'full' }, pause: 2.5, fadeLength: 6 },
    totalDuration: 684.3,
    tracks: [
      { audioKey: a.key, name: 'Calm Birch', color: '#ff8a3d', trimStart: 12.5, trimEnd: 190, windowStart: null },
      { audioKey: b.key, name: 'Song B', color: '#ffcf5a', trimStart: null, trimEnd: null, windowStart: 30 },
      { audioKey: c.key, name: 'Song C', color: '#ff5f7e', trimStart: null, trimEnd: 100, windowStart: null },
      { audioKey: a.key, name: 'Calm Birch again', color: '#b48cff', trimStart: null, trimEnd: null, windowStart: null },
    ],
    ...overrides,
  };
}
const audio = new Map([a, b, c].map((s) => [s.key, s.file]));

/** A zip holding a hand-written description (and optionally songs), for hostile inputs. */
async function zipWith(manifest: unknown, songs: Record<string, Uint8Array<ArrayBuffer>> = {}) {
  return createZip([
    { name: 'heatwave-set.json', data: new Blob([JSON.stringify(manifest)]) },
    ...Object.entries(songs).map(([name, data]) => ({ name, data: new Blob([data]) })),
  ]);
}

describe('set files', () => {
  it('round-trips a set: order, names, trims, settings and the songs themselves', async () => {
    const set = makeSet();
    const imported = await readSetFile(await buildSetFile(set, audio));
    expect(imported.id).toBe(set.id);
    expect(imported.name).toBe('Friday Aufguss');
    expect(imported.createdAt).toBe(set.createdAt);
    expect(imported.totalDuration).toBe(684.3);
    expect(imported.settings).toEqual(set.settings);
    expect(imported.tracks).toEqual(set.tracks);
    expect(sameSet(imported, set)).toBe(true);
    expect([...imported.files.keys()].sort()).toEqual([a.key, b.key, c.key].sort());
    for (const s of [a, b, c]) {
      const file = imported.files.get(s.key)!;
      expect(file.name).toBe(s.file.name);
      expect(file.type).toBe('audio/mpeg');
      expect(await bytesOf(file)).toEqual(s.data);
    }
  });

  it('stores a song used twice only once, and keeps same-named songs apart', async () => {
    const entries = await readZip(await buildSetFile(makeSet(), audio));
    expect(entries.map((e) => e.name)).toEqual([
      'heatwave-set.json',
      'README.txt',
      'songs/01 Calm Birch.mp3',
      'songs/song.mp3',
      'songs/song (2).mp3',
    ]);
  });

  it('still imports after being unzipped and zipped again (compressed, inside a folder)', async () => {
    const original = join(work, 'original.zip');
    writeFileSync(original, await bytesOf(await buildSetFile(makeSet(), audio)));
    const folder = join(work, 'Friday Aufguss');
    expect(spawnSync('unzip', ['-o', '-q', original, '-d', folder]).status).toBe(0);
    const rezipped = join(work, 'rezipped.zip');
    expect(spawnSync('zip', ['-r', '-9', '-q', rezipped, 'Friday Aufguss'], { cwd: work }).status).toBe(0);

    const imported = await readSetFile(new Blob([readFileSync(rezipped)]));
    expect(imported.tracks).toEqual(makeSet().tracks);
    expect(await bytesOf(imported.files.get(c.key)!)).toEqual(c.data);
  });

  it('notices a damaged song', async () => {
    const bytes = await bytesOf(await buildSetFile(makeSet(), audio));
    const at = bytes.findIndex((_, i) => b.data.every((v, j) => j > 32 || bytes[i + j] === v));
    expect(at).toBeGreaterThan(0);
    bytes[at + 1000] ^= 0xff;
    await expect(readSetFile(new Blob([bytes]))).rejects.toThrow('“Song B” is damaged in this set file.');
  });

  it('says so when a file is not a set file', async () => {
    await expect(readSetFile(new Blob(['hello']))).rejects.toThrow("isn't a heatwave set file");
    const otherZip = await createZip([{ name: 'photo.jpg', data: new Blob([new Uint8Array(10)]) }]);
    await expect(readSetFile(otherZip)).rejects.toThrow("isn't a heatwave set file");
    await expect(readSetFile(await zipWith({ format: 'something-else', set: {} }))).rejects.toThrow("isn't a heatwave set file");
  });

  it('asks for an update when the file comes from a newer version', async () => {
    const file = await zipWith({ format: 'heatwave-set', version: 2, set: { tracks: [] } });
    await expect(readSetFile(file)).rejects.toThrow(/newer version of heatwave/);
  });

  it('rejects sets with missing songs or too many songs', async () => {
    const track = { file: 'songs/x.mp3', name: 'Lost song' };
    await expect(readSetFile(await zipWith({ format: 'heatwave-set', version: 1, set: { tracks: [track] } }))).rejects.toThrow(
      '“Lost song” is missing from this set file.',
    );
    const many = Array.from({ length: MAX_TRACKS + 1 }, () => track);
    await expect(readSetFile(await zipWith({ format: 'heatwave-set', version: 1, set: { tracks: many } }))).rejects.toThrow(
      /up to 8 songs/,
    );
    await expect(readSetFile(await zipWith({ format: 'heatwave-set', version: 1, set: { tracks: [] } }))).rejects.toThrow(/no songs/);
  });

  it('makes odd or hostile values safe', async () => {
    const file = await zipWith(
      {
        format: 'heatwave-set',
        version: 1,
        set: {
          id: '../../not-an-id',
          name: 42,
          createdAt: 'yesterday',
          totalDuration: -5,
          settings: { mode: { kind: 'target', seconds: 'long' }, fadeLength: 999, pause: -3, matchLoudness: 'yes', targetLufs: 0 },
          tracks: [{ file: 'songs/a.mp3', color: 'red; background: url(x)', trimStart: -2, trimEnd: Infinity, windowStart: '5' }],
        },
      },
      { 'songs/a.mp3': a.data },
    );
    const imported = await readSetFile(file);
    expect(imported.id).toBeNull();
    expect(imported.name).toBe('Imported set');
    expect(imported.totalDuration).toBe(0);
    expect(imported.settings).toEqual({
      ...DEFAULT_SETTINGS,
      mode: { kind: 'target', seconds: 720 },
      fadeLength: 15,
      pause: 0,
      targetLufs: -6,
    });
    expect(imported.tracks).toEqual([
      { audioKey: a.key, name: 'Song 1', color: '#ff8a3d', trimStart: null, trimEnd: null, windowStart: null },
    ]);
    expect(imported.files.get(a.key)?.name).toBe('a.mp3');
  });

  it('names files after the set, safely', () => {
    expect(setFileName('Friday Aufguss')).toBe('Friday Aufguss.heatwave.zip');
    expect(setFileName('Sauna: 15/12 "late"')).toBe('Sauna 15 12 late.heatwave.zip');
    expect(setFileName('...')).toBe('heatwave set.heatwave.zip');
  });

  it('tells versions of a set apart', () => {
    const set = makeSet();
    expect(sameSet(set, { ...set, updatedAt: 1 } as SavedSet)).toBe(true);
    expect(sameSet(set, { ...set, name: 'Other' })).toBe(false);
    expect(sameSet(set, { ...set, settings: { ...set.settings, pause: 1 } })).toBe(false);
    expect(sameSet(set, { ...set, tracks: set.tracks.slice(1) })).toBe(false);
  });
});
