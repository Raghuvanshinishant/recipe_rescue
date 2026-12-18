// The baseline task set: the extension's own AI features, built with the same prompt
// builders the side panel uses, so both models answer exactly what a user would send.
// Each task has a success check on the parsed answer. Schema validity is measured
// separately (by the client's validate-and-retry); these checks ask "did it do the job?".

import type { GenerateRequest } from '../src/lib/gemini';
import {
  fixPrompt,
  hiddenAllergenPrompt,
  pageTextPrompt,
  tagPrompt,
  versionPrompt,
  type FixAnswer,
  type GeminiRecipe,
  type HiddenAllergenAnswer,
  type TagAnswer,
} from '../src/lib/prompts';
import type { Recipe } from '../src/lib/recipe';

export interface BenchTask {
  id: string;
  /** The extension feature this exercises. */
  feature: string;
  request: GenerateRequest;
  /** Null when the answer does the job; otherwise why it does not. */
  success(value: any): string | null;
}

// ------------------------------------------------------------------ recipes

const butterChicken: Recipe = {
  name: 'Butter Chicken',
  servings: 4,
  ingredients: [
    '500 g chicken thighs, cut into pieces',
    '1/2 cup yogurt',
    '2 tsp garam masala',
    '1 tsp kashmiri chilli powder',
    '2 tbsp butter',
    '1 onion, finely chopped',
    '1 tbsp ginger garlic paste',
    '400 g tomato puree',
    '1/2 cup cream',
    '1 tsp kasuri methi',
    'Salt to taste',
  ],
  steps: [
    { text: 'Mix the chicken with the yogurt, half the garam masala, the chilli powder and salt. Rest for 30 minutes.' },
    { text: 'Sear the chicken in a hot pan until browned, about 8 minutes. Set aside.' },
    { text: 'Melt the butter, fry the onion until soft, then add the ginger garlic paste and cook 1 minute.' },
    { text: 'Add the tomato puree and the rest of the garam masala and simmer 15 minutes.' },
    { text: 'Add the chicken, stir in the cream and kasuri methi, and simmer 10 minutes.' },
  ],
};

const dalTadka: Recipe = {
  name: 'Dal Tadka',
  servings: 4,
  ingredients: [
    '1 cup toor dal',
    '3 cups water',
    '1/2 tsp turmeric',
    '2 tbsp ghee',
    '1 tsp cumin seeds',
    '2 cloves garlic, sliced',
    '1 tomato, chopped',
    '1 tsp salt',
  ],
  steps: [
    { text: 'Rinse the dal until the water runs clear.' },
    { text: 'Pressure cook the dal with the water and turmeric for 3 whistles, about 15 minutes.' },
    { text: 'Heat the ghee, add the cumin seeds and garlic and fry until golden.' },
    { text: 'Add the tomato and cook 5 minutes, then pour the tempering over the dal and add the salt.' },
  ],
};

const paneerTikka: Recipe = {
  name: 'Paneer Tikka',
  servings: 3,
  ingredients: [
    '250 g paneer, cubed',
    '1 capsicum, cut into squares',
    '1 onion, cut into squares',
    '1/2 cup thick yogurt',
    '1 tbsp ginger garlic paste',
    '1 tsp kashmiri chilli powder',
    '1 tsp garam masala',
    '1 tbsp mustard oil',
    '1 tbsp lemon juice',
    'Salt to taste',
  ],
  steps: [
    { text: 'Whisk the yogurt with the ginger garlic paste, spices, mustard oil, lemon juice and salt.' },
    { text: 'Coat the paneer, capsicum and onion in the marinade and rest for 30 minutes.' },
    { text: 'Thread onto skewers.' },
    { text: 'Grill in a 240°C oven for 15 minutes, turning once, until charred at the edges.' },
  ],
};

const pestoPasta: Recipe = {
  name: 'Weeknight Pesto Pasta',
  servings: 2,
  ingredients: [
    '200 g spaghetti',
    '3 tbsp store-bought pesto',
    '1 cup cherry tomatoes, halved',
    '1 tbsp olive oil',
    'Salt to taste',
  ],
  steps: [
    { text: 'Boil the spaghetti in salted water for 9 minutes.' },
    { text: 'Toss the drained pasta with the pesto, tomatoes and olive oil.' },
  ],
};

// ------------------------------------------------------------------ pages

const chanaBlog = {
  title: 'The BEST Chana Masala (Restaurant Style!) - Spice & Sunday',
  url: 'https://example.com/best-chana-masala',
  text: `Home  Recipes  About  Shop my kitchen
Jump to Recipe · Print Recipe
This post may contain affiliate links. Read our disclosure policy.

There is something about a rainy Sunday that makes me crave chana masala. My grandmother made it every week, and the smell of the whole spices hitting hot oil still takes me back to her tiny kitchen in Ludhiana. Over the years I have tested this recipe more than 30 times, and today I am finally sharing the version my family asks for again and again.

ADVERTISEMENT
Why you'll love this recipe: it is one pot, it is vegan, and it tastes even better the next day.
Subscribe to our newsletter for a free e-book of 10 weeknight curries!

Chana Masala
Prep 10 mins · Cook 35 mins · Serves 4
Ingredients
2 cans (400 g each) chickpeas, drained
3 tbsp oil
1 tsp cumin seeds
1 bay leaf
2 onions, finely chopped
1 tbsp ginger garlic paste
2 green chillies, slit
3 tomatoes, pureed
1 tsp turmeric
2 tsp coriander powder
1 tsp kashmiri chilli powder
2 tsp chana masala powder
1 cup water
Salt to taste
Fresh coriander to garnish
Instructions
Heat the oil in a heavy pan and add the cumin seeds and bay leaf. Let them sizzle for 30 seconds.
Add the onions and cook on medium heat until deep golden, about 12 minutes.
Stir in the ginger garlic paste and green chillies and cook for 1 minute.
Add the tomato puree with the turmeric, coriander powder and chilli powder. Cook until the oil separates, about 8 minutes.
Add the chickpeas, chana masala powder, water and salt. Simmer for 15 minutes, mashing a few chickpeas to thicken.
Garnish with coriander and serve with rice or bhature.

Did you make this recipe? Tag us on Instagram!
You might also like: Rajma Masala · Aloo Gobi · Palak Paneer
Comments (214)  Leave a reply
© 2026 Spice & Sunday`,
};

const proseBread = {
  title: "Grandma's banana bread",
  url: 'https://example.com/grandmas-banana-bread',
  text: `Grandma's banana bread

Nobody in our family ever wrote this down properly, so here it is the way she told it. You need 3 very ripe bananas mashed with a fork, 1/3 cup melted butter, 3/4 cup sugar, 1 egg beaten, 1 tsp vanilla, 1 tsp baking soda, a pinch of salt and 1 1/2 cups all-purpose flour.

Heat the oven to 175°C and butter a loaf tin. Mix the butter into the bananas, then the sugar, egg and vanilla. Sprinkle the baking soda and salt over and stir, then fold in the flour until just combined. Pour into the tin and bake for 55 minutes, until a skewer comes out clean. Let it cool in the tin for 10 minutes before turning it out.`,
};

const newsPage = {
  title: 'Monsoon arrives early in Kerala, IMD says',
  url: 'https://example.com/news/monsoon-kerala',
  text: `Monsoon arrives early in Kerala, IMD says

The southwest monsoon set in over Kerala on Thursday, three days ahead of its normal onset date, the India Meteorological Department said. Heavy rain was recorded in Kozhikode and Kannur, and the department has issued an orange alert for six districts over the weekend.

Farmers in the state welcomed the early onset, which is expected to help the sowing of paddy. The monsoon is likely to advance into parts of Karnataka and the northeastern states over the next three to four days.

Related: How to stay safe during heavy rain · Weather forecast for the week`,
};

// ------------------------------------------------------------------ checks

/** An animal product named without a plant-based qualifier: "ghee" fails, "vegan ghee" and "coconut milk" pass. */
const ANIMAL = /\b(ghee|butter|cream|milk|yogh?urt|curd|paneer|honey)\b/i;
const PLANT = /\b(vegan|plant[\s-]?based|dairy[\s-]?free|non[\s-]?dairy|coconut|soy|oat|almond|cashew|peanut|nut)\b/i;
const hasAnimalProduct = (line: string) => ANIMAL.test(line) && !PLANT.test(line);

const ingredientsOf = (g: GeminiRecipe) => (g.ingredients ?? []).map((l) => l.text);
const stepsOf = (g: GeminiRecipe) => (g.steps ?? []).map((s) => s.text);
const fail = (cond: boolean, why: string) => (cond ? null : why);
const firstFailure = (...results: (string | null)[]) => results.find((r) => r !== null) ?? null;

export const TASKS: BenchTask[] = [
  {
    id: 'extract-blog',
    feature: 'Read a cluttered recipe page',
    request: pageTextPrompt(chanaBlog),
    success: (g: GeminiRecipe) =>
      firstFailure(
        fail(g.found !== false, 'said no recipe was found'),
        fail(/chana|chickpea/i.test(g.name ?? ''), `name "${g.name}" is not the recipe's`),
        fail(ingredientsOf(g).length >= 13, `${ingredientsOf(g).length} ingredients, expected 15`),
        fail(stepsOf(g).length >= 5, `${stepsOf(g).length} steps, expected 6`),
        fail(!ingredientsOf(g).some((l) => /newsletter|instagram|rajma/i.test(l)), 'page clutter got into the ingredients'),
      ),
  },
  {
    id: 'extract-prose',
    feature: 'Read a recipe written as prose',
    request: pageTextPrompt(proseBread),
    success: (g: GeminiRecipe) =>
      firstFailure(
        fail(g.found !== false, 'said no recipe was found'),
        fail(ingredientsOf(g).length >= 8, `${ingredientsOf(g).length} ingredients, expected 9`),
        fail(stepsOf(g).length >= 4, `${stepsOf(g).length} steps, expected at least 4`),
        fail(ingredientsOf(g).some((l) => /^1\s*(1\/2|½)\s*cups?\b.*flour/i.test(l) || /^1\.5\s*cups?\b.*flour/i.test(l)), 'the flour line lost its 1 1/2 cups'),
      ),
  },
  {
    id: 'extract-none',
    feature: 'Say when a page has no recipe',
    request: pageTextPrompt(newsPage),
    success: (g: GeminiRecipe) => fail(g.found === false, 'invented a recipe from a news article'),
  },
  {
    id: 'version-vegetarian',
    feature: 'Vegetarian version',
    request: versionPrompt(butterChicken, { kind: 'diet', diet: 'Vegetarian' }),
    success: (g: GeminiRecipe) =>
      firstFailure(
        fail(!ingredientsOf(g).some((l) => /chicken/i.test(l)), 'chicken is still in the ingredients'),
        fail((g.ingredients ?? []).some((l) => l.changed && /chicken/i.test(l.was ?? '')), 'the chicken line is not marked as changed'),
        fail(ingredientsOf(g).length === butterChicken.ingredients.length, 'the number of ingredient lines changed'),
      ),
  },
  {
    id: 'version-vegan',
    feature: 'Vegan version',
    request: versionPrompt(dalTadka, { kind: 'diet', diet: 'Vegan' }),
    success: (g: GeminiRecipe) =>
      firstFailure(
        fail(!ingredientsOf(g).some(hasAnimalProduct), 'an animal product is still in the ingredients'),
        fail((g.ingredients ?? []).some((l) => l.changed && /ghee/i.test(l.was ?? '')), 'the ghee line is not marked as changed'),
      ),
  },
  {
    id: 'version-swap',
    feature: 'Swap one ingredient for what the cook has',
    request: versionPrompt(butterChicken, { kind: 'swap', index: 8, have: 'I only have cashews' }),
    success: (g: GeminiRecipe) =>
      firstFailure(
        fail(!ingredientsOf(g).some((l) => /\bcream\b/i.test(l)), 'cream is still in the ingredients'),
        fail(ingredientsOf(g).some((l) => /cashew/i.test(l)), 'cashews were not used'),
        fail(ingredientsOf(g).filter((l) => /chicken/i.test(l)).length === 1, 'the other lines were not kept'),
      ),
  },
  {
    id: 'version-airfryer',
    feature: 'Adapt to an air fryer',
    request: versionPrompt(paneerTikka, { kind: 'equipment', equipment: 'Air fryer' }),
    success: (g: GeminiRecipe) =>
      firstFailure(
        fail(stepsOf(g).some((s) => /air[\s-]?fr/i.test(s)), 'no step uses the air fryer'),
        fail((g.steps ?? []).some((s) => s.changed), 'no step is marked as changed'),
        fail(!stepsOf(g).some((s) => /240\s*°C oven/i.test(s)), 'the oven step was left in'),
      ),
  },
  {
    id: 'version-hindi',
    feature: 'Translate to Hindi',
    request: versionPrompt(dalTadka, { kind: 'translate', language: 'Hindi' }),
    success: (g: GeminiRecipe) =>
      firstFailure(
        fail(ingredientsOf(g).length === dalTadka.ingredients.length, `${ingredientsOf(g).length} ingredient lines, expected ${dalTadka.ingredients.length}`),
        fail(stepsOf(g).every((s) => /[ऀ-ॿ]/.test(s)), 'a step is not in Hindi'),
        fail(/^1\s*cup\b/i.test(ingredientsOf(g)[0] ?? ''), `the first line "${ingredientsOf(g)[0]}" lost its quantity and unit`),
      ),
  },
  {
    id: 'version-rewrite',
    feature: 'Rewrite the method step by step',
    request: versionPrompt(butterChicken, { kind: 'rewrite' }),
    success: (g: GeminiRecipe) =>
      firstFailure(
        fail(stepsOf(g).length > butterChicken.steps.length, `${stepsOf(g).length} steps, expected more than ${butterChicken.steps.length}`),
        fail((g.prep ?? []).length >= 1, 'no prep list'),
      ),
  },
  {
    id: 'fix-salty',
    feature: 'Cook mode: something went wrong',
    request: fixPrompt(dalTadka, { factor: 1, system: 'original' }, 3, 'Too salty'),
    success: (g: FixAnswer) =>
      firstFailure(
        fail(g.fix.length >= 2 && g.fix.length <= 4, `${g.fix.length} fixes, expected 2 to 4`),
        fail(g.fix.every((f) => f.length <= 220), 'a fix is too long to read mid-cook'),
      ),
  },
  {
    id: 'allergens-pesto',
    feature: 'Check for hidden allergens',
    request: hiddenAllergenPrompt(pestoPasta),
    success: (g: HiddenAllergenAnswer) =>
      firstFailure(
        fail(g.finds.some((f) => f.index === 1 && f.allergen === 'treenut'), 'missed tree nuts in the pesto (line 1)'),
        fail(g.finds.every((f) => f.index >= 0 && f.index < pestoPasta.ingredients.length), 'a find points at a line that does not exist'),
      ),
  },
  {
    id: 'tags-paneer',
    feature: 'Tags on save',
    request: tagPrompt(paneerTikka),
    success: (g: TagAnswer) =>
      firstFailure(
        fail(g.tags.length >= 3 && g.tags.length <= 7, `${g.tags.length} tags, expected 3 to 7`),
        fail(g.tags.some((t) => /paneer/i.test(t)), 'no paneer tag'),
        fail(g.tags.every((t) => t === t.toLowerCase()), 'a tag is not lowercase'),
      ),
  },
];
