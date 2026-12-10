import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { crc32, createZip, readZip, ZipFormatError } from '../../src/storage/zip';

const work = mkdtempSync(join(tmpdir(), 'heatwave-zip-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const random = (n: number, seed = 1) => {
  const out = new Uint8Array(n);
  let x = seed;
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
};
const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const run = (cmd: string, args: string[], cwd = work) => spawnSync(cmd, args, { cwd, encoding: 'utf8' });

describe('zip', () => {
  it('computes the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    const data = random(1000);
    expect(crc32(data.subarray(400), crc32(data.subarray(0, 400)))).toBe(crc32(data));
  });

  it('reads back what it writes: names, folders, empty and binary files', async () => {
    const song = random(300_000);
    const zip = await createZip([
      { name: 'info.json', data: new Blob(['{"a":1}']) },
      { name: 'songs/Aufguss – Birke.mp3', data: new Blob([song]) },
      { name: 'empty.txt', data: new Blob([]) },
    ]);
    const entries = await readZip(zip);
    expect(entries.map((e) => e.name)).toEqual(['info.json', 'songs/Aufguss – Birke.mp3', 'empty.txt']);
    expect(entries.map((e) => e.size)).toEqual([7, 300_000, 0]);
    expect(await (await entries[0].blob()).text()).toBe('{"a":1}');
    expect(await bytesOf(await entries[1].blob())).toEqual(song);
    expect((await entries[2].blob()).size).toBe(0);
  });

  it('writes archives that standard unzip tools accept', async () => {
    const song = random(50_000, 7);
    const zip = await createZip([
      { name: 'heatwave-set.json', data: new Blob(['{}']) },
      { name: 'songs/Calm Birch.mp3', data: new Blob([song]) },
    ]);
    const path = join(work, 'made-here.zip');
    writeFileSync(path, await bytesOf(zip));
    const test = run('unzip', ['-t', path]);
    expect(test.status, test.stdout + test.stderr).toBe(0);
    expect(test.stdout).toMatch(/No errors detected/);
    const out = join(work, 'extracted');
    expect(run('unzip', ['-o', '-q', path, '-d', out]).status).toBe(0);
    expect(new Uint8Array(readFileSync(join(out, 'songs', 'Calm Birch.mp3')))).toEqual(song);
  });

  it('reads deflated archives made by the zip tool, including folders', async () => {
    const dir = join(work, 'rezip', 'My set', 'songs');
    mkdirSync(dir, { recursive: true });
    const text = 'heatwave '.repeat(5000); // compresses well, so zip really deflates it
    const song = random(20_000, 3);
    writeFileSync(join(work, 'rezip', 'My set', 'notes.txt'), text);
    writeFileSync(join(dir, 'song.flac'), song);
    const made = run('zip', ['-r', '-9', '-q', join(work, 'rezipped.zip'), 'My set'], join(work, 'rezip'));
    expect(made.status, made.stderr).toBe(0);

    const zip = new Blob([readFileSync(join(work, 'rezipped.zip'))]);
    const entries = await readZip(zip);
    const names = entries.map((e) => e.name).sort();
    expect(names).toEqual(['My set/notes.txt', 'My set/songs/song.flac']); // folder entries are skipped
    const notes = entries.find((e) => e.name.endsWith('notes.txt'))!;
    expect(zip.size).toBeLessThan(text.length); // it was compressed
    expect(await (await notes.blob()).text()).toBe(text);
    const flac = entries.find((e) => e.name.endsWith('song.flac'))!;
    expect(await bytesOf(await flac.blob())).toEqual(song);
  });

  it('rejects files that are not zips', async () => {
    await expect(readZip(new Blob(['definitely not a zip file']))).rejects.toBeInstanceOf(ZipFormatError);
    await expect(readZip(new Blob([]))).rejects.toBeInstanceOf(ZipFormatError);
  });
});
