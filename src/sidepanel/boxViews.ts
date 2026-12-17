import { allTags, displayName, filterBox, type SavedRecipe } from '../lib/boxModel';
import { formatQuantity } from '../lib/quantity';
import { groupByAisle, type ShoppingItem } from '../lib/shopping';
import { el } from './dom';
import { hostOf } from './views';

export type Tab = 'page' | 'box' | 'list' | 'settings';

// ------------------------------------------------------------------------ nav

export function renderNav(tab: Tab, boxCount: number, listCount: number, go: (tab: Tab) => void): HTMLElement {
  const button = (target: Tab, label: string, ariaLabel?: string) =>
    el(
      'button',
      {
        class: `tab${tab === target ? ' active' : ''}${target === 'settings' ? ' tab-settings' : ''}`,
        attrs: { role: 'tab', 'aria-selected': String(tab === target), ...(ariaLabel ? { 'aria-label': ariaLabel } : {}) },
        on: { click: () => go(target) },
      },
      label,
    );
  return el(
    'nav',
    { class: 'tabs', attrs: { role: 'tablist' } },
    button('page', 'This page'),
    button('box', boxCount ? `Recipe box · ${boxCount}` : 'Recipe box'),
    button('list', listCount ? `Shopping · ${listCount}` : 'Shopping'),
    button('settings', '⚙', 'Settings'),
  );
}

// ----------------------------------------------------------------- recipe box

export interface BoxContext {
  items: SavedRecipe[];
  query: string;
  tag: string | null;
  /** Recipe whose delete button has been pressed once. */
  confirmingDelete: string | null;
  /** Recipes near the query in meaning (after Enter), not already in the word results. */
  similar: SavedRecipe[];
  /** Meaning search is waiting for Gemini. */
  similarPending: boolean;
  similarError?: string;
  /** Gemini is on: the search box offers Enter to search by meaning. */
  meaningOn: boolean;
  setQuery(query: string): void;
  searchByMeaning(): void;
  setTag(tag: string | null): void;
  open(id: string): void;
  askDelete(id: string | null): void;
  remove(id: string): void;
}

export function renderBox(c: BoxContext): Node[] {
  if (!c.items.length) {
    return [
      el(
        'section',
        { class: 'empty' },
        el('h1', {}, 'Your recipe box is empty'),
        el('p', {}, 'Open a recipe page, click the Recipe Rescue icon and press ☆ Save. Saved recipes open here any time — even offline.'),
      ),
    ];
  }

  const search = el('input', {
    class: 'search',
    attrs: {
      type: 'search',
      placeholder: c.meaningOn ? 'Search names, notes, tags… · Enter to search by meaning' : 'Search names, notes, tags, ingredients…',
      'aria-label': 'Search your recipes',
    },
    on: {
      input: (e) => c.setQuery((e.target as HTMLInputElement).value),
      keydown: (e) => {
        if (e.key === 'Enter' && c.meaningOn && (e.target as HTMLInputElement).value.trim()) c.searchByMeaning();
      },
    },
  });
  search.value = c.query;

  const tags = allTags(c.items);
  const results = filterBox(c.items, c.query, c.tag);

  const parts: Array<Node | null> = [
    el('h1', { class: 'page-title' }, 'Recipe box'),
    search,
    tags.length
      ? el(
          'div',
          { class: 'chips tag-filter' },
          ...tags.map((tag) =>
            el(
              'button',
              { class: `chip${c.tag === tag ? ' focused' : ''}`, attrs: { 'aria-pressed': String(c.tag === tag) }, on: { click: () => c.setTag(c.tag === tag ? null : tag) } },
              `#${tag}`,
            ),
          ),
        )
      : null,
    results.length
      ? el('ul', { class: 'box-list' }, ...results.map((item) => renderBoxItem(item, c)))
      : el('p', { class: 'muted' }, 'No saved recipe matches.'),
    c.similarPending ? el('p', { class: 'muted small', attrs: { role: 'status' } }, 'Searching by meaning…') : null,
    c.similarError ? el('p', { class: 'muted small', attrs: { role: 'status' } }, c.similarError) : null,
    c.similar.length
      ? el('section', { class: 'similar' }, el('h2', {}, 'Similar recipes'), el('ul', { class: 'box-list' }, ...c.similar.map((item) => renderBoxItem(item, c))))
      : null,
  ];
  return parts.filter((node): node is Node => node !== null);
}

function renderBoxItem(item: SavedRecipe, c: BoxContext): HTMLElement {
  const meta = [
    item.recipe.sourceUrl ? hostOf(item.recipe.sourceUrl) : null,
    new Date(item.savedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }),
  ].filter(Boolean);
  const confirming = c.confirmingDelete === item.id;

  return el(
    'li',
    {},
    el(
      'button',
      { class: 'box-item', on: { click: () => c.open(item.id) } },
      el('span', { class: 'box-name' }, displayName(item.recipe)),
      item.recipe.variant ? el('span', { class: 'muted small' }, `from ${item.recipe.variant.baseName}`) : null,
      el('span', { class: 'muted small' }, meta.join(' · ')),
      item.tags.length ? el('span', { class: 'box-tags' }, item.tags.map((t) => `#${t}`).join(' ')) : null,
      item.notes ? el('span', { class: 'box-notes' }, item.notes) : null,
    ),
    confirming
      ? el(
          'span',
          { class: 'confirm' },
          el('button', { class: 'danger', on: { click: () => c.remove(item.id) } }, 'Delete'),
          el('button', { class: 'link', on: { click: () => c.askDelete(null) } }, 'Keep'),
        )
      : el('button', { class: 'icon', attrs: { 'aria-label': `Delete ${item.recipe.name}`, title: 'Delete' }, on: { click: () => c.askDelete(item.id) } }, '🗑'),
  );
}

// -------------------------------------------------------------- shopping list

export interface ShoppingContext {
  /** Saved recipes on the list, with the scale each was added at. */
  onList: Array<{ item: SavedRecipe; factor: number }>;
  /** Saved recipes not on the list yet. */
  offList: SavedRecipe[];
  items: ShoppingItem[];
  ticked: ReadonlySet<string>;
  canShare: boolean;
  status?: string;
  add(id: string): void;
  removeRecipe(id: string): void;
  tick(key: string): void;
  clearTicked(): void;
  clearAll(): void;
  share(): void;
  whatsapp(): void;
  copy(): void;
}

export function renderShopping(c: ShoppingContext): Node[] {
  const left = c.items.filter((i) => !c.ticked.has(i.key)).length;

  const recipes = el(
    'section',
    {},
    el('h2', {}, 'Recipes on this list'),
    c.onList.length
      ? el(
          'ul',
          { class: 'list-recipes' },
          ...c.onList.map(({ item, factor }) =>
            el(
              'li',
              {},
              el('span', {}, item.recipe.name, factor !== 1 ? el('span', { class: 'muted' }, ` ×${formatQuantity(factor)}`) : null),
              el('button', { class: 'link', attrs: { 'aria-label': `Remove ${item.recipe.name} from the list` }, on: { click: () => c.removeRecipe(item.id) } }, 'Remove'),
            ),
          ),
        )
      : el('p', { class: 'muted small' }, 'No recipes yet. Add some below, or press “+ Shopping list” on a recipe.'),
    c.offList.length
      ? el(
          'details',
          { class: 'add-recipes' },
          el('summary', {}, `Add from your recipe box (${c.offList.length})`),
          el(
            'ul',
            {},
            ...c.offList.map((item) =>
              el('li', {}, el('span', {}, item.recipe.name), el('button', { class: 'link', on: { click: () => c.add(item.id) } }, '+ Add')),
            ),
          ),
        )
      : null,
  );

  if (!c.items.length) return [el('h1', { class: 'page-title' }, 'Shopping list'), recipes];

  const groups = groupByAisle(c.items).map((group) =>
    el(
      'section',
      { class: 'aisle' },
      el('h2', {}, group.aisle),
      el(
        'ul',
        { class: 'ingredients' },
        ...group.items.map((item) => {
          const box = el('input', { attrs: { type: 'checkbox' }, on: { change: () => c.tick(item.key) } });
          box.checked = c.ticked.has(item.key);
          return el(
            'li',
            { class: c.ticked.has(item.key) ? 'checked' : '', attrs: { title: `For: ${item.recipes.join(', ')}` } },
            el('label', {}, box, item.text),
            c.onList.length > 1 ? el('p', { class: 'for' }, item.recipes.join(' · ')) : null,
          );
        }),
      ),
    ),
  );

  const toolbar = el(
    'div',
    { class: 'actions secondary' },
    c.canShare ? el('button', { on: { click: c.share } }, 'Share…') : null,
    el('button', { on: { click: c.whatsapp } }, 'WhatsApp'),
    el('button', { on: { click: c.copy } }, 'Copy'),
    c.ticked.size ? el('button', { on: { click: c.clearTicked } }, 'Untick all') : null,
    el('button', { class: 'link', on: { click: c.clearAll } }, 'Clear list'),
    c.status ? el('span', { class: 'muted small' }, c.status) : null,
  );

  return [
    el('h1', { class: 'page-title' }, 'Shopping list'),
    el('p', { class: 'muted small' }, `${left} of ${c.items.length} items left to buy`),
    toolbar,
    ...groups,
    recipes,
  ];
}
