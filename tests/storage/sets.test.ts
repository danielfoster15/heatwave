import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../src/engine/plan';
import { SetStore, type SavedSet } from '../../src/storage/sets';

const file = (name: string, bytes: number) => new File([new Uint8Array(bytes).fill(7)], name, { type: 'audio/mpeg' });

function set(id: string, keys: string[]): SavedSet {
  return {
    id,
    name: `Set ${id}`,
    createdAt: 1,
    updatedAt: Number(id.replace(/\D/g, '')) || 1,
    settings: { ...DEFAULT_SETTINGS, pause: 2 },
    totalDuration: 720,
    tracks: keys.map((k, i) => ({ audioKey: k, name: `song ${k}`, color: '#fff', trimStart: i === 0 ? 5 : null, trimEnd: null, windowStart: null })),
  };
}

describe('SetStore', () => {
  it('saves and reloads a set with its audio, order, trims and settings', async () => {
    const store = (await SetStore.open())!;
    const files = new Map([
      ['a', file('a.mp3', 1000)],
      ['b', file('b.mp3', 2000)],
    ]);
    await store.save(set('s1', ['a', 'b']), files);

    const again = (await SetStore.open())!; // fresh connection, like reopening the app
    const loaded = await again.get('s1');
    expect(loaded?.tracks.map((t) => t.audioKey)).toEqual(['a', 'b']);
    expect(loaded?.tracks[0].trimStart).toBe(5);
    expect(loaded?.settings.pause).toBe(2);
    const audio = await again.loadAudio(['a', 'b']);
    expect(audio.get('a')?.size).toBe(1000);
    expect(audio.get('b')?.name).toBe('b.mp3');
  });

  it('stores shared songs once and deletes audio only when no set needs it', async () => {
    const store = (await SetStore.open())!;
    const files = new Map([
      ['x', file('x.flac', 10)],
      ['y', file('y.flac', 10)],
      ['z', file('z.flac', 10)],
    ]);
    await store.save(set('s2', ['x', 'y']), files);
    await store.save(set('s3', ['y', 'z']), files);
    expect((await store.list()).map((s) => s.id)).toContain('s3');

    await store.delete('s2');
    let audio = await store.loadAudio(['x', 'y', 'z']);
    expect([...audio.keys()].sort()).toEqual(['y', 'z']); // x was only in s2

    await store.delete('s3');
    audio = await store.loadAudio(['y', 'z']);
    expect(audio.size).toBe(0);
  });

  it('lists the most recently saved sets first', async () => {
    const store = (await SetStore.open())!;
    await store.save(set('s10', ['p']), new Map([['p', file('p.wav', 5)]]));
    await store.save(set('s20', ['p']), new Map());
    const ids = (await store.list()).map((s) => s.id);
    expect(ids.indexOf('s20')).toBeLessThan(ids.indexOf('s10'));
  });

  it('refuses to save a set whose audio it does not have', async () => {
    const store = (await SetStore.open())!;
    await expect(store.save(set('s4', ['missing']), new Map())).rejects.toThrow(/not available/);
  });
});

describe('SetStore space', () => {
  it('frees a song once the set that used it no longer does', async () => {
    const store = (await SetStore.open())!;
    const files = new Map([
      ['m', file('m.mp3', 10)],
      ['n', file('n.mp3', 10)],
      ['o', file('o.mp3', 10)],
    ]);
    await store.save(set('s30', ['m', 'n']), files);
    await store.save(set('s31', ['o']), files);
    await store.save(set('s30', ['n']), new Map()); // song m removed from the set (n is already stored)
    const audio = await store.loadAudio(['m', 'n', 'o']);
    expect([...audio.keys()].sort()).toEqual(['n', 'o']);
  });

  it('keeps everything as it was when a save fails', async () => {
    const store = (await SetStore.open())!;
    await store.save(set('s40', ['q']), new Map([['q', file('q.mp3', 10)]]));
    await expect(store.save(set('s40', ['r']), new Map())).rejects.toThrow(/not available/);
    expect((await store.get('s40'))?.tracks.map((t) => t.audioKey)).toEqual(['q']);
    expect((await store.loadAudio(['q'])).size).toBe(1);
  });
});
