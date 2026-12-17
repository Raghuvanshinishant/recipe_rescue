import { el } from './dom';
import type { AiState } from './ai';

export interface SettingsHandlers {
  setEnabled(on: boolean): void;
  setKey(key: string): void;
  setModels(text: string, embed: string): void;
  checkKey(): void;
  openKeyPage(): void;
}

export function renderSettings(state: AiState, h: SettingsHandlers): Node[] {
  const text = el('input', { attrs: { type: 'text', value: state.settings.textModel, 'aria-label': 'Text model' } });
  const embed = el('input', { attrs: { type: 'text', value: state.settings.embedModel, 'aria-label': 'Embedding model' } });
  const saveModels = () => h.setModels(text.value, embed.value);
  text.addEventListener('change', saveModels);
  embed.addEventListener('change', saveModels);

  const toggle = el('input', { attrs: { type: 'checkbox', id: 'ai-enabled' } });
  toggle.checked = state.settings.enabled;
  toggle.addEventListener('change', () => h.setEnabled(toggle.checked));

  const key = el('input', { attrs: { type: 'password', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Gemini API key' } });
  key.value = state.settings.apiKey;
  key.addEventListener('change', () => h.setKey(key.value));

  return [
    el(
      'section',
      { class: 'settings' },
      el('h1', {}, 'Settings'),
      el('label', { class: 'switch' }, toggle, 'Use Gemini'),
      el(
        'label',
        { class: 'field' },
        'Gemini API key',
        ' ',
        el(
          'a',
          {
            attrs: { href: 'https://aistudio.google.com/apikey' },
            on: {
              click: (e) => {
                e.preventDefault();
                h.openKeyPage();
              },
            },
          },
          'Get a free key',
        ),
        key,
      ),
      el(
        'div',
        {},
        el('button', { on: { click: () => h.checkKey() } }, 'Test key'),
        state.keyStatus ? el('span', { class: 'key-status', attrs: { role: 'status' } }, state.keyStatus) : null,
      ),
      el('label', { class: 'field' }, 'Text model', text),
      el('label', { class: 'field' }, 'Embedding model', embed),
      el(
        'p',
        { class: 'note' },
        "When Gemini is on, the recipe (or the page's text, or your photo) and what you asked are sent to Google — only when you press a ✨ button or save a recipe. Your key stays on this computer.",
      ),
    ),
  ];
}

const SETTINGS_CODES = new Set(['no-key', 'off', 'bad-key', 'permission']);

export function renderBusy(state: AiState, cancel: () => void, openSettings: () => void = () => undefined): HTMLElement | null {
  if (state.busy) {
    return el(
      'div',
      { class: 'ai-bar', attrs: { role: 'status' } },
      el('span', {}, `Asking Gemini… · ${state.busy.label}`, el('span', { attrs: { 'aria-hidden': 'true' } }, ' · ')),
      el('button', { on: { click: cancel } }, 'Cancel'),
    );
  }
  if (state.error) {
    return el(
      'div',
      { class: 'ai-bar error', attrs: { role: 'alert' } },
      el('span', {}, state.error),
      state.errorCode && SETTINGS_CODES.has(state.errorCode) ? el('button', { on: { click: openSettings } }, 'Settings') : null,
    );
  }
  return null;
}

export function renderPinnedBar(close: () => void): HTMLElement {
  return el(
    'div',
    { class: 'pinned-bar' },
    el('span', {}, '📷 From photo'),
    el('button', { attrs: { 'aria-label': 'Close photo recipe' }, on: { click: close } }, '✕'),
  );
}
