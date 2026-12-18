// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import { yoastGraph } from './fixtures/pages';
import { installFakeChrome, settle } from './helpers/fakeChrome';
import { installFakeGemini } from './helpers/fakeGemini';
import { EMBEDDINGS_KEY, loadEmbeddings } from '../src/lib/geminiStore';
import { DEFAULT_EMBED_MODEL } from '../src/lib/gemini';
import { encodeVector } from '../src/lib/semantic';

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
const tagCalls = () => gemini.calls.filter((c) => c.url.includes(':streamGenerateContent'));
const embedCalls = () => gemini.calls.filter((c) => c.url.includes(':batchEmbedContents'));
const search = () => app().querySelector('input.search') as HTMLInputElement;
const typeQuery = async (q: string) => {
  search().value = q;
  search().dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
};
const enter = async () => {
  search().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await settle();
};

function savedRecipe(id: string, name: string, ingredients: string[], savedAt: number, tags: string[] = []) {
  return {
    id,
    savedAt,
    notes: '',
    tags,
    recipe: { name, ingredients, steps: [{ text: 'Cook.' }], origin: 'json-ld' },
  };
}

beforeAll(async () => {
  document.body.innerHTML = '<main id="app"></main>';
  fake = installFakeChrome([yoastGraph], 'https://example.com/dal');
  gemini = installFakeGemini();
  await import('../src/sidepanel/main');
  await settle();
});

const turnOn = async () => {
  await click('⚙');
  const toggle = app().querySelector('#ai-enabled') as HTMLInputElement;
  toggle.checked = true;
  toggle.dispatchEvent(new Event('change'));
  await settle();
  const key = app().querySelector('input[type="password"]') as HTMLInputElement;
  key.value = 'k';
  key.dispatchEvent(new Event('change'));
  await settle();
  await click('This page');
};
const storedTags = () => (Object.entries(fake.storage.local.data).find(([k]) => k.startsWith('recipe:')) ?? [])[1] as { tags: string[] } | undefined;
const deleteFirstFromBox = async () => {
  await click(/^Recipe box/);
  await click(/^🗑/);
  await click('Delete');
  await click('This page');
};
const vec = (...n: number[]) => encodeVector(n);

describe('Gemini off', () => {
  it('☆ Save makes no request', async () => {
    await click('☆ Save');
    expect(gemini.calls.length).toBe(0);
    expect(text()).toContain('★ Saved');
    await deleteFirstFromBox();
  });
});

describe('tags on save', () => {
  it('☆ Save sends one tag call and one embed call and shows the tags', async () => {
    await turnOn();
    gemini.reply({ tags: ['Indian', 'north indian', 'dinner', 'dal'] });
    gemini.replyEmbeddings([[1, 0, 0]]);
    await click('☆ Save');
    await settle();
    expect(tagCalls().length).toBe(1);
    expect(embedCalls().length).toBe(1);
    expect(JSON.stringify(tagCalls()[0]?.body)).toContain('Weeknight Dal');
    expect(text()).toContain('#indian');
    expect(text()).toContain('#north indian');
    expect(text()).toContain('#dal');
    expect([...(await loadEmbeddings(DEFAULT_EMBED_MODEL)).keys()].length).toBe(1);
    expect(app().querySelector('.ai-bar')).toBeNull();
  });

  it('keeps tags the person added and merges the new ones in', async () => {
    const input = app().querySelector('input.tag-input') as HTMLInputElement;
    input.value = 'Family';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(text()).toContain('#family');
    await fake.storage.local.set({ [EMBEDDINGS_KEY]: {} }); // forces a re-index
    gemini.reply({ tags: ['dal', 'weeknight'] });
    gemini.replyEmbeddings([[1, 0, 0]]);
    await click('+ Shopping list');
    await settle();
    expect(storedTags()?.tags).toEqual(['indian', 'north indian', 'dinner', 'dal', 'family', 'weeknight']);
  });

  it('a failed tag call shows a short hint and the recipe stays saved', async () => {
    await deleteFirstFromBox();
    gemini.replyStatus(500, {});
    await click('☆ Save');
    await settle();
    expect(text()).toContain("Couldn't tag");
    expect(text()).toContain('★ Saved');
    expect(embedCalls().length).toBe(2);
    expect(app().querySelector('.ai-bar')).toBeNull();
  });
});

describe('search by meaning', () => {
  it('typing sends nothing; Enter embeds the query and lists similar recipes under the word results', async () => {
    await fake.storage.local.set({
      'recipe:rraita': savedRecipe('rraita', 'Cucumber Raita', ['1 cucumber', '1 cup curd'], 2, ['side']),
      'recipe:rchicken': savedRecipe('rchicken', 'Butter Chicken', ['500 g chicken'], 3),
      [EMBEDDINGS_KEY]: {
        rraita: { model: DEFAULT_EMBED_MODEL, v: vec(0, 1, 0) },
        rchicken: { model: DEFAULT_EMBED_MODEL, v: vec(1, 0, 0) },
      },
    });
    await settle();
    await click(/^Recipe box/);
    expect(search().placeholder).toBe('Search names, notes, tags… · Enter to search by meaning');
    const before = gemini.calls.length;
    await typeQuery('paneer');
    await typeQuery('something light');
    expect(gemini.calls.length).toBe(before);
    await typeQuery('');
    await enter();
    expect(gemini.calls.length).toBe(before);

    await typeQuery('something light');
    gemini.replyEmbeddings([[0, 1, 0]]);
    await enter();
    expect(gemini.calls.length).toBe(before + 1);
    expect(text()).toContain('Similar recipes');
    expect(text()).toContain('Cucumber Raita');
    expect(text()).not.toContain('Butter Chicken');
  });

  it('skips recipes the word search already shows, and caches the query for the session', async () => {
    await typeQuery('dal');
    const before = gemini.calls.length;
    gemini.replyEmbeddings([[1, 0, 0]]);
    await enter();
    expect(gemini.calls.length).toBe(before + 1);
    const similar = app().querySelector('.similar') as HTMLElement;
    expect(similar.textContent).toContain('Butter Chicken');
    expect(similar.textContent).not.toContain('Weeknight Dal');
    await enter();
    expect(gemini.calls.length).toBe(before + 1);
  });
});

describe('back-fill', () => {
  const run = async () => {
    await click('⚙');
    await click('Tag and index my saved recipes');
    await settle();
  };

  it('stops at the first quota error and keeps what was indexed', async () => {
    await fake.storage.local.set({ [EMBEDDINGS_KEY]: {} });
    gemini.reply({ tags: ['a'] });
    gemini.replyEmbeddings([[1, 0, 0]]);
    gemini.reply({ tags: ['b'] });
    gemini.replyStatus(429, {});
    await run();
    expect(text()).toContain("Stopped at 1 of 3: Gemini's free limit — try again in a minute.");
    expect((await loadEmbeddings(DEFAULT_EMBED_MODEL)).size).toBe(1);
  });

  it('a second run skips what is indexed and finishes', async () => {
    gemini.reply({ tags: ['b'] });
    gemini.replyEmbeddings([[0, 1, 0]]);
    gemini.reply({ tags: ['c'] });
    gemini.replyEmbeddings([[0, 0, 1]]);
    await click('Tag and index my saved recipes');
    await settle();
    expect(text()).toContain('Done — 3 recipes indexed.');
    expect((await loadEmbeddings(DEFAULT_EMBED_MODEL)).size).toBe(3);
  });

  it('shows progress with Cancel, and Cancel stops it', async () => {
    await fake.storage.local.set({ [EMBEDDINGS_KEY]: {} });
    await settle();
    await click('Tag and index my saved recipes'); // no reply queued: waits
    expect(text()).toContain('Indexing 0 of 3…');
    await click('Cancel');
    expect(text()).not.toContain('Indexing 0 of 3…');
    expect(text()).toContain('Tag and index my saved recipes');
  });
});

describe('back-fill skips an unreadable answer', () => {
  it('a bad-answer for one recipe is skipped and the run goes on', async () => {
    await fake.storage.local.set({ [EMBEDDINGS_KEY]: {} });
    await settle();
    gemini.reply({ tags: ['a'] });
    gemini.replyEmbeddings([[1, 0, 0]]);
    gemini.reply({ tags: [] }); // malformed: no usable tags
    gemini.reply({ tags: ['c'] });
    gemini.replyEmbeddings([[0, 0, 1]]);
    await click('Tag and index my saved recipes');
    await settle();
    expect(text()).toContain('Done — 2 recipes indexed, 1 skipped.');
    expect((await loadEmbeddings(DEFAULT_EMBED_MODEL)).size).toBe(2);
  });
});

describe('offline', () => {
  it('meaning search and tag-on-save are off: no requests, no status, no hint', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    try {
      await deleteFirstFromBox();
      const before = gemini.calls.length;
      await click('☆ Save');
      await settle();
      expect(gemini.calls.length).toBe(before);
      expect(text()).not.toContain("Couldn't tag");
      expect(text()).toContain('★ Saved');

      await click(/^Recipe box/);
      expect(search().placeholder).not.toContain('Enter to search by meaning');
      await typeQuery('something light');
      await enter();
      expect(gemini.calls.length).toBe(before);
      expect(text()).not.toContain('Searching by meaning');
      expect(text()).not.toContain("You're offline");
    } finally {
      Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    }
  });
});
