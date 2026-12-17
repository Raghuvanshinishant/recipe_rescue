// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import { yoastGraph } from './fixtures/pages';
import { installFakeChrome, settle } from './helpers/fakeChrome';

// Runs the real side panel against a fake chrome.* and a page holding the dal
// recipe, and clicks through the flows a person would.

let fake: ReturnType<typeof installFakeChrome>;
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

beforeAll(async () => {
  document.body.innerHTML = '<main id="app"></main>';
  fake = installFakeChrome([yoastGraph], 'https://example.com/dal?utm_source=ig');
  await import('../src/sidepanel/main');
  await settle();
});

describe('side panel', () => {
  it('shows the recipe from the page, with nutrition and allergens', () => {
    expect(app().querySelector('h1')?.textContent).toBe('Weeknight Dal & Rice');
    expect(text()).toContain('320 kcal per serving · 1,280 kcal in total');
    expect(button('Dairy')).toBeTruthy();
    expect(text()).toContain('1 cup toor dal');
  });

  it('scales and converts', async () => {
    await click('+');
    expect(text()).toContain('5 servings');
    expect(text()).toContain('1¼ cups toor dal');
    const select = app().querySelector('select') as HTMLSelectElement;
    select.value = 'metric';
    select.dispatchEvent(new Event('change'));
    await settle();
    expect(text()).toContain('295 ml toor dal');
    await click('Reset');
  });

  it('saves the recipe, then takes notes and tags', async () => {
    await click('☆ Save');
    const keys = Object.keys(fake.storage.local.data).filter((k) => k.startsWith('recipe:'));
    expect(keys).toHaveLength(1);
    expect(button('★ Saved')).toBeTruthy();

    const notes = app().querySelector('textarea.notes') as HTMLTextAreaElement;
    notes.value = 'Pressure cooker, 3 whistles';
    notes.dispatchEvent(new Event('input'));
    await new Promise((r) => setTimeout(r, 450)); // notes save after a pause in typing
    await settle();
    const stored = fake.storage.local.data[keys[0]!] as { notes: string };
    expect(stored.notes).toBe('Pressure cooker, 3 whistles');

    const tag = app().querySelector('input.tag-input') as HTMLInputElement;
    tag.value = 'Weeknight';
    tag.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await settle();
    expect(text()).toContain('#weeknight');
  });

  it('adds to the shopping list and merges it by aisle', async () => {
    await click('+ Shopping list');
    expect(button('✓ On list')).toBeTruthy();
    await click(/^Shopping/);
    expect(app().querySelector('h1')?.textContent).toBe('Shopping list');
    expect([...app().querySelectorAll('.aisle h2')].map((h) => h.textContent)).toEqual([
      'Dairy & eggs',
      'Dal, beans & nuts',
      'Spices & masalas',
    ]);
    expect(text()).toContain('1 cup toor dal');
    expect(text()).toContain('salt (as needed)');
    expect(text()).not.toContain('water');

    const firstBox = app().querySelector('.aisle input[type=checkbox]') as HTMLInputElement;
    firstBox.click();
    await settle();
    expect((fake.storage.local.data['shopping'] as { ticked: string[] }).ticked).toHaveLength(1);
  });

  it('shares the list on WhatsApp without the ticked items', async () => {
    await click('WhatsApp');
    const url = (fake.tabs.create.mock.calls.at(-1) as unknown as [{ url: string }])[0].url;
    expect(url.startsWith('https://wa.me/?text=')).toBe(true);
    expect(decodeURIComponent(url.split('text=')[1]!)).toContain('*Shopping list*');
  });

  it('finds the saved recipe in the box by its notes, and opens it', async () => {
    await click(/^Recipe box/);
    const search = app().querySelector('input.search') as HTMLInputElement;
    search.value = 'whistles';
    search.dispatchEvent(new Event('input'));
    await settle();
    expect(app().querySelectorAll('.box-list li')).toHaveLength(1);
    search.value = 'lasagne';
    search.dispatchEvent(new Event('input'));
    await settle();
    expect(text()).toContain('No saved recipe matches.');
    search.value = '';
    search.dispatchEvent(new Event('input'));
    await settle();

    (app().querySelector('.box-item') as HTMLButtonElement).click();
    await settle();
    expect(button('← Recipe box')).toBeTruthy();
    expect((app().querySelector('textarea.notes') as HTMLTextAreaElement).value).toBe('Pressure cooker, 3 whistles');
  });

  it('cooks step by step and keeps the screen on', async () => {
    await click('👩‍🍳 Cook mode');
    expect(text()).toContain('Step 1 of 3');
    expect(fake.power.requestKeepAwake).toHaveBeenCalledWith('display');
    await click('Next →');
    expect(text()).toContain('Step 2 of 3');
    await click(/^⏱ 15 min/);
    expect(fake.alarms.create).toHaveBeenCalled();
    await click('Exit ✕');
    expect(fake.power.releaseKeepAwake).toHaveBeenCalled();
  });

  it('deletes from the box only after confirming', async () => {
    await click('← Recipe box');
    await click('🗑');
    expect(Object.keys(fake.storage.local.data).some((k) => k.startsWith('recipe:'))).toBe(true);
    await click('Delete');
    expect(Object.keys(fake.storage.local.data).some((k) => k.startsWith('recipe:'))).toBe(false);
    expect(text()).toContain('Your recipe box is empty');
  });
});
