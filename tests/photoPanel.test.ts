// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import { installFakeChrome, settle } from './helpers/fakeChrome';
import { installFakeGemini } from './helpers/fakeGemini';
import { SETTINGS_KEY } from '../src/lib/geminiStore';
import { REFRESH_MESSAGE } from '../src/lib/messages';

// A page with no recipe data; Gemini is on. The photo is the only recipe.

let fake: ReturnType<typeof installFakeChrome>;
let gemini: ReturnType<typeof installFakeGemini>;
const app = () => document.getElementById('app') as HTMLElement;
const text = () => app().textContent ?? '';

const answer = {
  found: true,
  name: 'Photo Pancakes',
  servings: 4,
  ingredients: [{ text: '2 cup flour' }],
  steps: [{ text: 'Mix and fry for 3 minutes.', timerMinutes: [3] }],
};

function paste(file: File): void {
  const e = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'clipboardData', { value: { files: [file] } });
  document.dispatchEvent(e);
}
function drop(file: File): Event {
  const e = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'dataTransfer', { value: { files: [file] } });
  document.dispatchEvent(e);
  return e;
}
const png = () => new File(['x'], 'r.png', { type: 'image/png' });

beforeAll(async () => {
  document.body.innerHTML = '<main id="app"></main>';
  fake = installFakeChrome([], 'https://example.com/blog');
  fake.storage.local.data[SETTINGS_KEY] = { enabled: true, apiKey: 'k', textModel: 'm', embedModel: 'e' };
  gemini = installFakeGemini();
  await import('../src/sidepanel/main');
  await settle();
});

describe('a recipe from a photo', () => {
  it('the empty state mentions paste and drop when Gemini is on', () => {
    expect(text()).toContain('Or paste (⌘V) or drop a photo of a recipe here.');
  });

  it('a pasted image becomes a pinned recipe', async () => {
    gemini.reply(answer);
    paste(png());
    await settle();
    expect(app().querySelector('h1')?.textContent).toBe('Photo Pancakes');
    expect(text()).toContain('📷 From photo');
    const part = gemini.calls.at(-1)?.body.contents[0].parts.find((p: any) => p.inlineData);
    expect(part.inlineData.mimeType).toBe('image/png');
  });

  it('tab switches keep it; the toolbar icon replaces it; ✕ closes it', async () => {
    fake.tabs.onActivated.fire({});
    fake.tabs.onUpdated.fire(1, { status: 'complete' }, { active: true });
    await settle();
    expect(app().querySelector('h1')?.textContent).toBe('Photo Pancakes');

    fake.runtime.onMessage.fire({ type: REFRESH_MESSAGE });
    await settle();
    expect(text()).not.toContain('Photo Pancakes');
    expect(text()).toContain('No recipe found on this page.');

    gemini.reply(answer);
    drop(png());
    await settle();
    expect(text()).toContain('📷 From photo');
    (app().querySelector('button[aria-label="Close photo recipe"]') as HTMLButtonElement).click();
    await settle();
    expect(text()).not.toContain('📷 From photo');
    expect(text()).toContain('No recipe found on this page.');
  });

  it('a toolbar refresh while a photo is being read drops the answer', async () => {
    gemini.reply(answer);
    paste(png());
    fake.runtime.onMessage.fire({ type: REFRESH_MESSAGE });
    await settle();
    expect(text()).not.toContain('Photo Pancakes');
    expect(app().querySelector('.ai-bar.error')).toBeNull();
  });

  it('a dropped PDF is refused without a request', async () => {
    const before = gemini.calls.length;
    const e = drop(new File(['x'], 'r.pdf', { type: 'application/pdf' }));
    await settle();
    expect(e.defaultPrevented).toBe(true);
    expect(text()).toContain("That isn't an image.");
    expect(gemini.calls.length).toBe(before);
  });
});
