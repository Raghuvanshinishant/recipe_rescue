// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { installFakeChrome, settle } from './helpers/fakeChrome';
import { installFakeGemini } from './helpers/fakeGemini';
import { SETTINGS_KEY } from '../src/lib/geminiStore';
import { PENDING_IMAGE_KEY } from '../src/lib/messages';

const DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('a stale capture found at startup', () => {
  it('is removed and sends nothing', async () => {
    document.body.innerHTML = '<main id="app"></main>';
    const fake = installFakeChrome([], 'https://example.com/blog');
    fake.storage.local.data[SETTINGS_KEY] = { enabled: true, apiKey: 'k', textModel: 'm', embedModel: 'e' };
    fake.storage.session.data[PENDING_IMAGE_KEY] = {
      dataUrl: DATA_URL,
      rect: { x: 0, y: 0, width: 1, height: 1 },
      dpr: 1,
      at: Date.now() - 60_000,
    };
    const gemini = installFakeGemini();
    await import('../src/sidepanel/main');
    await settle();
    expect(fake.storage.session.data[PENDING_IMAGE_KEY]).toBeUndefined();
    expect(gemini.calls.length).toBe(0);
  });
});
