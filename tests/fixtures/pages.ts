// Hand-written JSON-LD blocks covering the shapes recipe sites publish.
// Synthetic content: no recipe text is copied from any site.

/** WordPress + Yoast style: everything in an @graph, Recipe beside Article and WebPage. */
export const yoastGraph = JSON.stringify({
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'WebPage', name: 'Weeknight Dal' },
    { '@type': 'Article', headline: 'My grandmother’s dal' },
    {
      '@type': 'Recipe',
      name: 'Weeknight Dal &amp; Rice',
      image: [{ '@type': 'ImageObject', url: 'https://example.com/dal.jpg' }],
      recipeYield: ['4', '4 servings'],
      prepTime: 'PT10M',
      cookTime: 'PT35M',
      totalTime: 'PT45M',
      nutrition: {
        '@type': 'NutritionInformation',
        servingSize: '1 bowl',
        calories: '320 kcal',
        proteinContent: '14 g',
        carbohydrateContent: '42g',
        fatContent: '9 g',
        sodiumContent: '0.45 g',
      },
      recipeIngredient: ['1 cup toor dal', '3 cups water', '½ tsp turmeric', '2 tbsp ghee', 'Salt to taste'],
      recipeInstructions: [
        { '@type': 'HowToStep', text: 'Rinse the dal until the water runs clear.' },
        { '@type': 'HowToStep', text: 'Pressure cook with water and turmeric for 3 whistles, about 15 minutes.' },
        { '@type': 'HowToStep', text: '<p>Heat ghee, add the tempering and pour over the dal.</p>' },
      ],
    },
  ],
});

/** Top-level array, @type as an array, sections in the method. */
export const sectionedArray = JSON.stringify([
  { '@context': 'https://schema.org', '@type': 'Organization', name: 'Example Kitchen' },
  {
    '@context': 'https://schema.org',
    '@type': ['Recipe', 'NewsArticle'],
    name: 'Layer Cake',
    image: 'https://example.com/cake.jpg',
    recipeYield: 'Serves 8-10',
    recipeIngredient: ['2 1/4 cups flour', '1-1/2 cups sugar', '8 oz butter'],
    recipeInstructions: [
      {
        '@type': 'HowToSection',
        name: 'Cake',
        itemListElement: [
          { '@type': 'HowToStep', text: 'Cream the butter and sugar.' },
          { '@type': 'HowToStep', text: 'Bake for 25-30 minutes.' },
        ],
      },
      {
        '@type': 'HowToSection',
        name: 'Frosting',
        itemListElement: [{ '@type': 'HowToStep', text: 'Whip until stiff, about 4 min.' }],
      },
    ],
  },
]);

/** Older sites: one instructions string with numbered lines, `ingredients` key. */
export const legacyString = JSON.stringify({
  '@context': 'http://schema.org',
  '@type': 'http://schema.org/Recipe',
  name: 'Lemonade',
  recipeYield: 6,
  ingredients: ['1 cup lemon juice', '1 cup sugar', '6 cups water'],
  recipeInstructions: '1. Dissolve the sugar in 1 cup of hot water.\n2. Add the juice and the rest of the water.\n3. Chill for 1 hour.',
});

/** Invalid JSON as some sites emit it: a raw newline inside a string. */
export const rawNewline = `{"@context":"https://schema.org","@type":"Recipe","name":"Toast","recipeIngredient":["2 slices bread"],"recipeInstructions":"Toast the bread.
Butter it."}`;

/** Recipe under mainEntity of a WebPage. */
export const mainEntity = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'WebPage',
  mainEntity: { '@type': 'Recipe', name: 'Chai', recipeIngredient: ['1 cup milk'] },
});

export const noRecipe = JSON.stringify({ '@context': 'https://schema.org', '@type': 'Article', headline: 'News' });
