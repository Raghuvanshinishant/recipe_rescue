// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import { yoastGraph } from './fixtures/pages';
import { installFakeChrome, settle } from './helpers/fakeChrome';
import { installFakeGemini } from './helpers/fakeGemini';
import { EMBEDDINGS_KEY, SETTINGS_KEY } from '../src/lib/geminiStore';
import { ai, backfill, cancelBackfill } from '../src/sidepanel/ai';
import { renderSettings } from '../src/sidepanel/aiViews';

// Final fix wave: behaviour through the real panel.

let fake: ReturnType<typeof installFakeChrome>;
let gemini: ReturnType<typeof installFakeGemini>;
const app = () => document.getElementById('app') as HTMLElement;
const text = () => app().textContent ?? '';
const button = (label: string | RegExp) => {
  const found = [...app().querySelectorAll('button')].find((b) =>
    typeof label === 'string' ? b.textContent?.trim() === label : label.test(b.textContent ?? ''),
  );
  if (!found) throw new Error(`no button ${label}; buttons: ${[...app().querySelectorAll('button')].map((b) => b.textContent).join(' | ')}`);
  return found;
};
const click = async (label: string | RegExp) => {
  button(label).click();
  await settle();
};
const useGemini = () => app().querySelector('#ai-enabled') as HTMLInputElement;
const tick = async (on: boolean) => {
  useGemini().checked = on;
  useGemini().dispatchEvent(new Event('change'));
  await settle();
};
const typeKey = async (value: string) => {
  const input = app().querySelector('input[type="password"]') as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event('change'));
  await settle();
};
const bar = () => app().querySelector('.ai-bar.error');
const fire = async (url = 'https://example.com/dal') => {
  fake.scripting.executeScript.mockResolvedValueOnce([{ result: { url, blocks: [yoastGraph] } }] as any);
  (fake.tabs.onActivated as unknown as { fire(x: unknown): void }).fire({});
  await settle();
};
const generateCalls = () => gemini.calls.filter((c) => c.url.includes(':streamGenerateContent'));
const saved = (id: string, name: string, savedAt: number) => ({
  id, savedAt, notes: '', tags: [], recipe: { name, ingredients: ['1 cup rice'], steps: [{ text: 'Cook.' }], origin: 'jsonld' },
});

beforeAll(async () => {
  document.body.innerHTML = '<main id="app"></main>';
  fake = installFakeChrome([yoastGraph], 'https://example.com/dal');
  fake.storage.local.data[SETTINGS_KEY] = { enabled: true, apiKey: 'k', textModel: 'm', embedModel: 'e' };
  fake.storage.local.data['recipe:r1'] = saved('r1', 'One', 3);
  fake.storage.local.data['recipe:r2'] = saved('r2', 'Two', 2);
  fake.storage.local.data['recipe:r3'] = saved('r3', 'Three', 1);
  gemini = installFakeGemini();
  await import('../src/sidepanel/main');
  await settle();
});

describe('item 1: the error bar does not go stale', () => {
  it('the repro: Change → Vegan with Gemini off, then switch Gemini on', async () => {
    await click('⚙');
    await tick(false);
    await click('This page');
    await click('Vegan');
    expect(bar()?.textContent).toContain('Gemini is off');
    await click('⚙');
    await tick(true);
    expect(bar()).toBeNull();
  });

  it('setEnabled and setKey clear it even without a tab change', async () => {
    ai.error = 'old';
    ai.errorCode = 'other';
    await tick(false);
    expect(ai.error).toBeUndefined();
    expect(ai.errorCode).toBeUndefined();
    await tick(true);
    ai.error = 'old';
    ai.errorCode = 'off';
    await typeKey('k2');
    expect(ai.error).toBeUndefined();
    expect(ai.errorCode).toBeUndefined();
  });

  it('a tab change clears it', async () => {
    ai.error = 'old';
    ai.errorCode = 'other';
    await click('This page');
    expect(bar()).toBeNull();
  });

  it('a new page view clears it', async () => {
    ai.error = 'old';
    ai.errorCode = 'other';
    await fire('https://example.com/other-dal');
    expect(ai.error).toBeUndefined();
  });

  it('the ✕ Dismiss button removes the bar', async () => {
    await click('⚙');
    await tick(false);
    await click('This page');
    await click('Vegan');
    expect(bar()).not.toBeNull();
    (app().querySelector('.ai-bar.error [aria-label="Dismiss"]') as HTMLButtonElement).click();
    await settle();
    expect(bar()).toBeNull();
    expect(ai.error).toBeUndefined();
  });
});

describe('item 9: swap hint', () => {
  it('is hidden with Gemini off and shown with it on', async () => {
    expect(app().querySelector('.change-menu')?.textContent).not.toContain('⇄');
    await click('⚙');
    await tick(true);
    await click('This page');
    expect(app().querySelector('.change-menu')?.textContent).toContain('To swap an ingredient, tap ⇄');
  });
});

describe('items 2, 10, 16: back-fill', () => {
  it('item 10: two calls in the same tick make one run', async () => {
    gemini.clearQueue();
    const before = generateCalls().length;
    void backfill();
    void backfill();
    await settle();
    expect(generateCalls().length - before).toBe(1);
    cancelBackfill();
    await settle();
    expect(ai.backfill?.running).toBe(false);
  });

  it('item 2: unticking Use Gemini stops a running back-fill; no more fetches', async () => {
    await click('⚙');
    await click('Tag and index my saved recipes'); // no reply queued: the call waits
    expect(ai.backfill?.running).toBe(true);
    expect(text()).toContain('Indexing 0 of 3…');
    const before = gemini.calls.length;
    gemini.reply({ tags: ['a'] });
    gemini.replyEmbeddings([[1, 0, 0]]);
    await tick(false);
    expect(ai.backfill?.running).toBe(false);
    expect(gemini.calls.length).toBe(before);
    await settle();
    expect(gemini.calls.length).toBe(before);
    gemini.clearQueue();
  });

  it('item 2: progress and Cancel show while it runs, even when Gemini is not ready', () => {
    const state = { settings: { ...ai.settings, enabled: false }, backfill: { running: true, done: 1, total: 3 } } as typeof ai;
    const nodes = renderSettings(state, { setEnabled() {}, setKey() {}, setModels() {}, otherModel() {}, checkKey() {}, openKeyPage() {}, backfill() {}, cancelBackfill() {} });
    const html = nodes.map((n) => n.textContent).join('');
    expect(html).toContain('Indexing 1 of 3…');
    expect(html).toContain('Cancel');
  });

  it('item 16: a blocked answer is skipped like a bad one', async () => {
    await tick(true);
    await fake.storage.local.set({ [EMBEDDINGS_KEY]: {} });
    await settle();
    gemini.clearQueue();
    gemini.replyRaw({ promptFeedback: { blockReason: 'SAFETY' } });
    gemini.reply({ tags: ['b'] });
    gemini.replyEmbeddings([[1, 0, 0]]);
    gemini.reply({ tags: ['c'] });
    gemini.replyEmbeddings([[0, 1, 0]]);
    await click('Tag and index my saved recipes');
    await settle();
    expect(text()).toContain('Done — 2 recipes indexed, 1 skipped.');
  });
});

describe('item 12: Gemini finds merged into a name-based chip', () => {
  it('gets the ✨ prefix and the Gemini note', async () => {
    await click('This page');
    gemini.clearQueue();
    gemini.reply({ finds: [{ index: 1, allergen: 'dairy', reason: 'Often contains butter.' }] });
    await click('✨ Check hidden allergens');
    const dairy = [...app().querySelectorAll('.chip')].find((c) => c.textContent?.includes('Dairy'));
    expect(dairy?.textContent?.startsWith('✨')).toBe(true);
    expect(text()).toContain("✨ marks allergens Gemini found inside compound ingredients.");
  });
});

describe('item 4: stacked versions and allergens', () => {
  const hindi = {
    name: 'दाल चावल',
    servings: 4,
    ingredients: [{ text: '1 cup तुअर दाल' }, { text: '3 cups पानी' }, { text: '½ tsp हल्दी' }, { text: '2 tbsp घी' }, { text: 'नमक' }],
    steps: [{ text: 'दाल धोएँ।' }],
  };
  it('Low-oil on a Hindi version says allergens were not checked', async () => {
    await fire('https://example.com/dal-2');
    gemini.clearQueue();
    gemini.reply(hindi);
    await click('हिन्दी');
    expect(text()).not.toContain('Allergens not checked');
    gemini.reply({ ...hindi, name: 'दाल चावल (कम तेल)' });
    await click('Low-oil');
    expect(text()).toContain('Allergens not checked for this language.');
    expect(text()).not.toContain('No common allergens spotted');
  });
});

describe('items 13 and 15: stale work is cancelled', () => {
  it('item 13: opening another page aborts a running call', async () => {
    await fire('https://example.com/dal-3');
    gemini.clearQueue();
    await click('Vegan'); // nothing queued: waits
    expect(app().querySelector('.ai-bar')?.textContent).toContain('Asking Gemini');
    await fire('https://example.com/dal-4');
    expect(app().querySelector('.ai-bar')).toBeNull();
  });

  it('item 13: the same page again does not abort it', async () => {
    gemini.clearQueue();
    await click('Vegetarian');
    expect(app().querySelector('.ai-bar')?.textContent).toContain('Asking Gemini');
    await fire('https://example.com/dal-4');
    expect(app().querySelector('.ai-bar')?.textContent).toContain('Asking Gemini');
    await click('Cancel');
  });

  it('item 15: entering cook mode drops a late version answer', async () => {
    gemini.clearQueue();
    await click('Vegan');
    expect(app().querySelector('.ai-bar')).not.toBeNull();
    await click('👩‍🍳 Cook mode');
    expect(app().querySelector('.ai-bar')).toBeNull();
    expect(app().querySelector('.version-bar')).toBeNull();
    await click(/Exit/);
  });
});

describe('item 3: version cache follows the ingredient lines', () => {
  const answer = (name: string) => ({ name, servings: 4, ingredients: [{ text: '1 cup toor dal' }], steps: [{ text: 'Cook.' }] });
  it('the same id with edited ingredients is not served from the cache', async () => {
    await fire('https://example.com/dal-5');
    gemini.clearQueue();
    gemini.reply(answer('Vegan one'));
    await click('Vegan');
    expect(app().querySelector('h1')?.textContent).toBe('Vegan one');
    const calls = generateCalls().length;
    await click('↩ Original');
    await fire('https://example.com/dal-5'); // same page, same lines: cached
    await click('Vegan');
    expect(generateCalls().length).toBe(calls);
    await click('↩ Original');
    const edited = yoastGraph.replace('3 cups water', '4 cups water');
    fake.scripting.executeScript.mockResolvedValueOnce([{ result: { url: 'https://example.com/dal-5#edited', blocks: [edited] } }] as any);
    (fake.tabs.onActivated as unknown as { fire(x: unknown): void }).fire({});
    await settle();
    gemini.reply(answer('Vegan two'));
    await click('Vegan');
    expect(generateCalls().length).toBe(calls + 1);
    expect(app().querySelector('h1')?.textContent).toBe('Vegan two');
  });
});

describe('item 14: the search box keeps focus after Enter', () => {
  it('re-render from a meaning search does not drop focus', async () => {
    await fake.storage.local.set({ [EMBEDDINGS_KEY]: { r1: { model: ai.settings.embedModel, v: 'AAAAAAAAAAAAAAAA' } } });
    await click(/^Recipe box/);
    const search = app().querySelector('input.search') as HTMLInputElement;
    search.focus();
    search.value = 'light';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    (app().querySelector('input.search') as HTMLInputElement).focus();
    gemini.clearQueue();
    gemini.replyEmbeddings([[1, 0, 0]]);
    app().querySelector('input.search')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(document.activeElement).toBe(app().querySelector('input.search'));
  });
});
