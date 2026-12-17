import { beforeEach, describe, expect, it } from 'vitest';
import { installFakeChrome } from './helpers/fakeChrome';
import { DEFAULT_EMBED_MODEL, DEFAULT_TEXT_MODEL } from '../src/lib/gemini';
import {
  EMBEDDINGS_KEY, SETTINGS_KEY, cacheGet, cacheKey, cachePut, loadEmbeddings, loadSettings,
  putEmbedding, removeEmbedding, saveSettings,
} from '../src/lib/geminiStore';
import { decodeVector, encodeVector } from '../src/lib/semantic';
import { removeSaved } from '../src/lib/boxStore';

let fake: ReturnType<typeof installFakeChrome>;
beforeEach(() => { fake = installFakeChrome([], ''); });

describe('settings', () => {
  it('defaults to off with default models', async () => {
    expect(await loadSettings()).toEqual({
      enabled: false, apiKey: '', textModel: DEFAULT_TEXT_MODEL, embedModel: DEFAULT_EMBED_MODEL,
    });
  });
  it('trims the key and model names on save', async () => {
    const s = await saveSettings({ apiKey: '  AIza-abc\n', textModel: ' m1 ' });
    expect(s.apiKey).toBe('AIza-abc');
    expect((fake.storage.local.data[SETTINGS_KEY] as { apiKey: string }).apiKey).toBe('AIza-abc');
    expect((await loadSettings()).textModel).toBe('m1');
  });
});

describe('cache', () => {
  it('round-trips and builds keys', async () => {
    const k = cacheKey('r1', 'tags');
    expect(k).toBe('r1|tags|');
    expect(cacheKey('r1', 'swap', 'egg')).toBe('r1|swap|egg');
    expect(await cacheGet(k)).toBeUndefined();
    await cachePut(k, { a: 1 });
    expect(await cacheGet(k)).toEqual({ a: 1 });
  });
  it('evicts the oldest beyond 200', async () => {
    for (let i = 0; i < 201; i++) await cachePut(`k${i}`, i);
    expect(await cacheGet('k0')).toBeUndefined();
    expect(await cacheGet('k1')).toBe(1);
    expect(await cacheGet('k200')).toBe(200);
  });
});

describe('embeddings', () => {
  it('skips entries from other models', async () => {
    await putEmbedding('a', 'm1', [1, 2]);
    await putEmbedding('b', 'm2', [3, 4]);
    const m = await loadEmbeddings('m2');
    expect([...m.keys()]).toEqual(['b']);
    expect([...m.get('b')!]).toEqual([3, 4]);
  });
  it('removes one entry', async () => {
    await putEmbedding('a', 'm1', [1]);
    await removeEmbedding('a');
    expect((await loadEmbeddings('m1')).size).toBe(0);
  });
  it('encodes vectors as base64 strings', () => {
    expect(typeof encodeVector([0.5, -1])).toBe('string');
    expect([...decodeVector(encodeVector([0.5, -1]))]).toEqual([0.5, -1]);
  });
  it('removeSaved also removes the embedding', async () => {
    await putEmbedding('x', 'm1', [1]);
    await removeSaved('x');
    expect(EMBEDDINGS_KEY in fake.storage.local.data).toBe(true);
    expect((await loadEmbeddings('m1')).size).toBe(0);
  });
});

describe('serialised writes', () => {
  it('two concurrent putEmbedding calls both persist', async () => {
    await Promise.all([putEmbedding('a', 'm', [1, 2]), putEmbedding('b', 'm', [3, 4])]);
    const got = await loadEmbeddings('m');
    expect([...got.keys()].sort()).toEqual(['a', 'b']);
  });
  it('concurrent cachePut calls all persist', async () => {
    await Promise.all([cachePut('k1', 1), cachePut('k2', 2), cachePut('k3', 3)]);
    expect([await cacheGet('k1'), await cacheGet('k2'), await cacheGet('k3')]).toEqual([1, 2, 3]);
  });
});
