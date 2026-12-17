// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import { yoastGraph } from './fixtures/pages';
import { installFakeChrome, settle } from './helpers/fakeChrome';
import { installFakeGemini } from './helpers/fakeGemini';
import { generate } from '../src/lib/gemini';
import { SETTINGS_KEY } from '../src/lib/geminiStore';
import { ai, cancelAi, runAi } from '../src/sidepanel/ai';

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
const stored = () => fake.storage.local.data[SETTINGS_KEY] as { enabled: boolean; apiKey: string };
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

beforeAll(async () => {
  document.body.innerHTML = '<main id="app"></main>';
  fake = installFakeChrome([yoastGraph], 'https://example.com/dal');
  gemini = installFakeGemini();
  await import('../src/sidepanel/main');
  await settle();
});

describe('Gemini settings', () => {
  it('opens settings from the ⚙ tab and turns Gemini on', async () => {
    await click('⚙');
    expect(app().querySelector('h1')?.textContent).toBe('Settings');
    expect(text()).toContain('Your key stays on this computer.');
    expect(text()).toContain("the page's text");
    await tick(true);
    expect(fake.permissions.request).toHaveBeenCalledWith({ origins: ['https://generativelanguage.googleapis.com/*'] });
    expect(stored().enabled).toBe(true);
    expect(useGemini().checked).toBe(true);
  });

  it('permission refused leaves Gemini off', async () => {
    await tick(false);
    expect(stored().enabled).toBe(false);
    fake.permissions.request.mockResolvedValueOnce(false);
    await tick(true);
    expect(stored().enabled).toBe(false);
    expect(useGemini().checked).toBe(false);
    await tick(true); // granted again for the tests below
    expect(stored().enabled).toBe(true);
  });

  it('Test key shows ✓ after a 200 and the bad-key sentence after a 403', async () => {
    await typeKey('  secret-key  ');
    expect(stored().apiKey).toBe('secret-key');
    gemini.replyStatus(200, { name: 'models/x' });
    await click('Test key');
    expect(text()).toContain('✓ Key works');
    gemini.replyStatus(403, {});
    await click('Test key');
    expect(text()).toContain("Gemini didn't accept the API key");
  });

  it('opens the key page in a new tab', async () => {
    (app().querySelector('a') as HTMLAnchorElement).click();
    expect(fake.tabs.create).toHaveBeenCalledWith({ url: 'https://aistudio.google.com/apikey' });
  });
});

describe('runAi', () => {
  const job = (signal: AbortSignal) =>
    generate<{ ok: boolean }>({ system: 's', parts: [{ text: 'x' }], schema: {} }, ai.settings, { signal });

  it('a second job aborts the first', async () => {
    let first: AbortSignal | undefined;
    const a = runAi('one', (signal) => ((first = signal), job(signal)), () => true);
    await settle();
    const b = runAi('two', job, () => true);
    await settle();
    expect(first?.aborted).toBe(true);
    expect(await a).toBeUndefined();
    expect(ai.error).toBeUndefined();
    cancelAi();
    expect(await b).toBeUndefined();
    expect(ai.busy).toBeUndefined();
  });

  it('a job that is no longer valid resolves to undefined and sets no error', async () => {
    gemini.reply({ ok: true });
    let valid = true;
    const p = runAi('stale', job, () => valid);
    valid = false;
    expect(await p).toBeUndefined();
    expect(ai.error).toBeUndefined();
    expect(ai.busy).toBeUndefined();
  });

  it('returns the answer when valid, and shows an error sentence otherwise', async () => {
    gemini.reply({ ok: true });
    expect(await runAi('fine', job, () => true)).toEqual({ ok: true });
    gemini.replyStatus(429, {});
    expect(await runAi('limited', job, () => true)).toBeUndefined();
    expect(ai.error).toContain('free limit');
    await click('⚙'); // re-render shows the bar
    expect(app().querySelector('.ai-bar.error')?.textContent).toContain('free limit');
  });
});
