import { allergenSentence, detectAllergens } from '../lib/allergens';
import { caloriesLine, presentIngredients, presentSteps, servingsLabel, timesLine } from '../lib/present';
import type { Recipe } from '../lib/recipe';
import type { UnitSystem } from '../lib/units';
import { el } from '../sidepanel/dom';
import { hostOf } from '../sidepanel/views';

// A clean, ad-free print sheet. The side panel puts the job in
// chrome.storage.session and opens this page, which prints it once.

interface PrintJob {
  recipe: Recipe;
  factor: number;
  system: UnitSystem;
}

const sheet = document.getElementById('sheet') as HTMLElement;

async function main(): Promise<void> {
  const { print } = (await chrome.storage.session.get('print')) as { print?: PrintJob };
  if (!print) {
    sheet.replaceChildren(el('p', {}, 'Nothing to print. Open a recipe in Recipe Rescue and press Print.'));
    return;
  }
  const { recipe } = print;
  const p = { factor: print.factor, system: print.system };
  document.title = recipe.name;

  const meta = [servingsLabel(recipe, p.factor), timesLine(recipe)].filter(Boolean).join(' · ');
  const calories = caloriesLine(recipe, p.factor);
  const allergens = allergenSentence(detectAllergens(recipe.ingredients));
  const stepItems: HTMLElement[] = [];
  let section: string | undefined;
  for (const step of presentSteps(recipe, p)) {
    if (step.section && step.section !== section) {
      section = step.section;
      stepItems.push(el('li', { class: 'section-heading' }, section));
    }
    stepItems.push(el('li', { class: 'step' }, step.text));
  }

  const parts: Array<Node | null> = [
    el('h1', {}, recipe.name),
    meta ? el('p', { class: 'meta' }, meta) : null,
    calories ? el('p', { class: 'meta' }, calories) : null,
    allergens ? el('p', { class: 'meta' }, `Allergens: ${allergens} From ingredient names; check labels.`) : null,
    el(
      'div',
      { class: 'columns' },
      el('section', {}, el('h2', {}, 'Ingredients'), el('ul', {}, ...presentIngredients(recipe, p).map((line) => el('li', {}, line)))),
      el('section', {}, el('h2', {}, 'Method'), el('ol', {}, ...stepItems)),
    ),
    recipe.sourceUrl ? el('p', { class: 'source' }, `From ${hostOf(recipe.sourceUrl)} — ${recipe.sourceUrl}`) : null,
  ];
  sheet.replaceChildren(...parts.filter((node): node is Node => node !== null));

  // Let images and fonts settle, then open the print dialog.
  requestAnimationFrame(() => setTimeout(() => window.print(), 100));
}

void main();
