// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import { installFakeChrome, settle } from './helpers/fakeChrome';
import { installFakeGemini } from './helpers/fakeGemini';
import { SETTINGS_KEY } from '../src/lib/geminiStore';
import { PENDING_IMAGE_KEY } from '../src/lib/messages';

let fake: ReturnType<typeof installFakeChrome>;
let gemini: ReturnType<typeof installFakeGemini>;
const app = () => document.getElementById('app') as HTMLElement;
const text = () => app().textContent ?? '';

const answer = {
  found: true,
  name: 'Right Click Rolls',
  servings: 4,
  ingredients: [{ text: '2 cup flour' }],
  steps: [{ text: 'Bake for 20 minutes.', timerMinutes: [20] }],
};
// 1x1 transparent PNG. Canvas APIs are missing in happy-dom, so cropToPart sends it uncropped.
const DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const fresh = () => ({ dataUrl: DATA_URL, rect: { x: 0, y: 0, width: 1, height: 1 }, dpr: 2, at: Date.now() });

function paste(target: Element | Document, file: File): void {
  const e = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'clipboardData', { value: { files: [file] } });
  target.dispatchEvent(e);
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

describe('right-click an image', () => {
  it('a pendingImage in session storage makes exactly one Gemini call and pins the recipe', async () => {
    gemini.reply(answer);
    const before = gemini.calls.length;
    await fake.storage.session.set({ [PENDING_IMAGE_KEY]: fresh() });
    await settle();
    expect(gemini.calls.length).toBe(before + 1);
    const part = gemini.calls.at(-1)?.body.contents[0].parts.find((p: any) => p.inlineData);
    expect(part.inlineData.mimeType).toBe('image/png');
    expect(fake.storage.session.data[PENDING_IMAGE_KEY]).toBeUndefined();
    expect(app().querySelector('h1')?.textContent).toBe('Right Click Rolls');
    expect(text()).toContain('📷 From photo');
  });

  it('is ignored in cook mode: key removed, no call, recipe kept', async () => {
    const cook = [...app().querySelectorAll('button')].find((b) => b.textContent?.includes('Cook mode')) as HTMLButtonElement;
    cook.click();
    await settle();
    expect(text()).toContain('Step 1 of 1');
    const before = gemini.calls.length;
    await fake.storage.session.set({ [PENDING_IMAGE_KEY]: fresh() });
    await settle();
    expect(gemini.calls.length).toBe(before);
    expect(fake.storage.session.data[PENDING_IMAGE_KEY]).toBeUndefined();
    expect(text()).toContain('Step 1 of 1');
  });

  it('a pasted image is ignored in cook mode', async () => {
    const before = gemini.calls.length;
    paste(document, png());
    await settle();
    expect(gemini.calls.length).toBe(before);
    expect(text()).toContain('Step 1 of 1');
  });
});

describe('paste target', () => {
  it('an image pasted into a textarea is left to the textarea', async () => {
    const exit = [...app().querySelectorAll('button')].find((b) => b.textContent?.includes('Exit')) as HTMLButtonElement;
    exit.click();
    await settle();
    const area = document.createElement('textarea');
    app().append(area);
    const before = gemini.calls.length;
    paste(area, png());
    await settle();
    expect(gemini.calls.length).toBe(before);
    area.remove();
  });
});
