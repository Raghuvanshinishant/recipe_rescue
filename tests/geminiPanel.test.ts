// @vitest-environment happy-dom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { yoastGraph } from './fixtures/pages';
import { installFakeChrome, settle } from './helpers/fakeChrome';
import { installFakeGemini } from './helpers/fakeGemini';
import { SETTINGS_KEY } from '../src/lib/geminiStore';

// A page with no recipe data, so the "Read with Gemini" path is the only way in.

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
const turnOn = async () => {
  fake.storage.local.data[SETTINGS_KEY] = { enabled: true, apiKey: 'k', textModel: 'm', embedModel: 'e' };
};

const PAGE_A = 'https://example.com/blog-a';
let page = { url: PAGE_A, blocks: [] as string[] };
const textPayload = () => ({
  ...page,
  title: 'Blog A',
  text: 'Grandma writes: mix 2 cups flour and bake.',
  image: 'https://example.com/a.jpg',
});

const answer = {
  found: true,
  name: 'Flour Bake',
  servings: 4,
  ingredients: [{ text: '2 cup flour' }],
  steps: [{ text: 'Mix and bake for 20 minutes.', timerMinutes: [20] }],
};

beforeAll(async () => {
  document.body.innerHTML = '<main id="app"></main>';
  fake = installFakeChrome([], PAGE_A);
  fake.scripting.executeScript.mockImplementation(async () => [{ result: textPayload() }] as any);
  gemini = installFakeGemini();
  await turnOn();
  await import('../src/sidepanel/main');
  await settle();
});

describe('Read with Gemini', () => {
  it('offers the button on a page with no recipe, and shows the recipe it reads', async () => {
    expect(text()).toContain('No recipe found on this page.');
    gemini.reply(answer);
    await click('✨ Read with Gemini');
    expect(app().querySelector('h1')?.textContent).toBe('Flour Bake');
    expect(text()).toContain('Read by Gemini — check quantities');
    expect(app().querySelector('.hint')?.textContent).toContain('Read by Gemini');
    const sent = JSON.stringify(gemini.calls.at(-1)?.body);
    expect(sent).toContain('Grandma writes');
    await click('+');
    expect(text()).toContain('2½ cups flour');
  });

  it('says so when Gemini finds nothing either', async () => {
    page = { url: 'https://example.com/blog-b', blocks: [] };
    fake.tabs.onActivated.fire({});
    await settle();
    expect(text()).toContain('No recipe found on this page.');
    gemini.reply({ found: false, name: '', ingredients: [], steps: [] });
    await click('✨ Read with Gemini');
    expect(text()).toContain("Gemini didn't find a recipe on this page either.");
    expect(app().querySelector('.ai-bar.error')).toBeNull();
  });

  it('with Gemini off the button shows the off sentence and a Settings link', async () => {
    page = { url: 'https://example.com/blog-c', blocks: [] };
    fake.tabs.onActivated.fire({});
    await settle();
    await click('⚙');
    const toggle = app().querySelector('#ai-enabled') as HTMLInputElement;
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
    await settle();
    await click('This page');
    await click('✨ Read with Gemini');
    expect(text()).toContain('Gemini is off. Turn it on in Settings.');
    expect(button('Settings')).toBeTruthy();
  });
});

describe('a late answer for another recipe', () => {
  it('is dropped without an error', async () => {
    // Gemini back on.
    await click('⚙');
    const toggle = app().querySelector('#ai-enabled') as HTMLInputElement;
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change'));
    await settle();
    await click('This page');
    page = { url: 'https://example.com/blog-d', blocks: [] };
    fake.tabs.onActivated.fire({});
    await settle();

    let release!: (r: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (release = resolve))),
    );
    await click('✨ Read with Gemini');
    expect(text()).toContain('Asking Gemini…');

    // The person moves to a page that has its own JSON-LD recipe.
    fake.scripting.executeScript.mockImplementation(async () => [{ result: { url: 'https://example.com/dal', blocks: [yoastGraph] } }] as any);
    fake.tabs.onUpdated.fire(1, { status: 'complete' }, { active: true });
    await settle();
    expect(app().querySelector('h1')?.textContent).toBe('Weeknight Dal & Rice');

    release(
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] }, finishReason: 'STOP' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    await settle();
    expect(app().querySelector('h1')?.textContent).toBe('Weeknight Dal & Rice');
    expect(text()).not.toContain('Flour Bake');
    expect(text()).not.toContain('Read by Gemini');
    expect(app().querySelector('.ai-bar')).toBeNull();
  });
});
