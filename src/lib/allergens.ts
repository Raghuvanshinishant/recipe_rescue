import type { Recipe } from './recipe';
// Common allergens spotted from ingredient names.
//
// Covers the US "big 9" (milk, egg, fish, shellfish, tree nuts, peanuts, wheat,
// soy, sesame) plus mustard and celery from the EU list, with Indian names
// (maida, ghee, kaju, til, rai…). This is name matching, not a guarantee: a
// packaged ingredient can hide anything, so the panel always says so.
//
// Two levels:
//   contains — the name itself is the allergen (butter, almonds, soy sauce).
//   possible — often carries it but not always (oats: cross-contamination;
//              hing: usually cut with wheat flour; stock cubes).

export type AllergenId =
  | 'gluten' | 'dairy' | 'egg' | 'peanut' | 'treenut' | 'soy'
  | 'sesame' | 'fish' | 'shellfish' | 'mustard' | 'celery';

export type AllergenLevel = 'contains' | 'possible';

export interface AllergenHit {
  id: AllergenId;
  label: string;
  level: AllergenLevel;
  /** Indexes of the ingredient lines that triggered it, contains-lines first. */
  ingredients: number[];
  source?: 'gemini';
  reasons?: Record<number, string>;
}

interface Rule {
  id: AllergenId;
  label: string;
  contains: RegExp;
  possible?: RegExp;
  /** Phrases removed before matching, e.g. "peanut butter" is not dairy. */
  exclude?: RegExp;
  /** "vegan butter", "vegan mayo": an animal allergen the word rules out. */
  animal?: boolean;
  /** Prefix words of "<word>-free …" that rule this allergen out. */
  freeWords: string[];
}

// Word boundaries that also work next to accented letters (crème, gruyère).
const words = (list: string) => new RegExp(`(?<![a-zà-ÿ])(?:${list})(?![a-zà-ÿ])`, 'gi');
const PLANT_BASES = 'coconut|almond|oat|oats|soy|soya|rice|cashew|hemp|pea|peanut|nut|plant|vegan';

const RULES: Rule[] = [
  {
    id: 'gluten',
    label: 'Gluten',
    contains: words(
      'wheat|wholewheat|wholemeal|maida|atta|semolina|sooji|suji|rava|durum|spelt|farro|kamut|freekeh|bulgh?ur|couscous' +
        '|barley|rye|malt(?:ed)?|seitan|bread(?:crumbs?)?|flatbreads?|shortbread|cornbread|sourdough|brioche|baguettes?' +
        '|ciabatta|buns?|panko|pasta|spaghetti|macaroni|penne|fusilli|linguine|fettuccine|lasagne|lasagna' +
        '|noodles?|vermicelli|seviyan|tortillas?|pitas?|naans?|rotis?|chapatis?|parathas?|crackers?|biscuits?|pastry' +
        '|filo|phyllo|croutons?|soy sauce|shoyu|beer|ale|flour',
    ),
    possible: words('oats?|oatmeal|hing|asafo?etida|stock cubes?|bouillon'),
    exclude: words(
      '(?:rice|corn|almond|coconut|chickpea|gram|tapioca|potato|buckwheat|oat|millet|jowar|bajra|ragi|sorghum|teff' +
        '|cassava|arrowroot|quinoa|lentil|banana|hazelnut|sweet potato|singhara|kuttu|rajgira)\\s+' +
        '(?:flour|noodles?|vermicelli|tortillas?|pasta|bread|crackers?)|cornflour|besan|glass noodles?|buckwheat',
    ),
    freeWords: ['gluten', 'wheat'],
  },
  {
    id: 'dairy',
    label: 'Dairy',
    contains: words(
      'milk|buttermilk|butter|ghee|cream|cr[eè]me|cheese|paneer|khoa|khoya|mawa|malai|dahi|curds?|yogh?urt|kefir|whey' +
        '|casein|lactose|parmesan|parmigiano|mozzarella|cheddar|ricotta|feta|mascarpone|halloumi|gouda|brie|gruy[eè]re' +
        '|pecorino|quark|labneh|kulfi|custard',
    ),
    exclude: words(
      `(?:peanut|cocoa|shea|apple|almond|cashew|seed|sunflower|soy|pumpkin|${PLANT_BASES})\\s+(?:milk|cream|yogh?urt|cheese|butter|curd)` +
        '|butter\\s*beans?|cream of tartar|bean curd|coconut\\s+(?:milk|cream)',
    ),
    animal: true,
    freeWords: ['dairy', 'lactose', 'milk'],
  },
  {
    id: 'egg',
    label: 'Egg',
    contains: words('eggs?|yolks?|egg whites?|mayonnaise|mayo|meringues?|aioli|albumen'),
    exclude: words('eggplants?|(?:flax|chia)\\s+eggs?|egg (?:replacer|substitute)s?'),
    animal: true,
    freeWords: ['egg'],
  },
  {
    id: 'peanut',
    label: 'Peanuts',
    contains: words('peanuts?|groundnuts?|ground nuts?|monkey nuts?|arachis'),
    freeWords: ['peanut', 'nut'],
  },
  {
    id: 'treenut',
    label: 'Tree nuts',
    contains: words(
      'almonds?|cashews?|walnuts?|pecans?|pistachios?|hazelnuts?|macadamias?|brazil nuts?|pine nuts?|pignoli|chestnuts?' +
        '|praline|marzipan|frangipane|nutella|kaju|badam|akhrot|pista|chilgoza|nuts?',
    ),
    exclude: words('water chestnuts?|tiger nuts?|monkey nuts?|ground nuts?|groundnuts?'),
    freeWords: ['nut', 'tree nut'],
  },
  {
    id: 'soy',
    label: 'Soy',
    contains: words('soy|soya|soybeans?|soy sauce|tofu|edamame|miso|tempeh|tamari|bean curd|natto|tvp|shoyu'),
    freeWords: ['soy', 'soya'],
  },
  {
    id: 'sesame',
    label: 'Sesame',
    contains: words('sesame|tahini|til|gingelly|benne'),
    freeWords: ['sesame'],
  },
  {
    id: 'fish',
    label: 'Fish',
    contains: words(
      'fish|salmon|tuna|cod|anchov(?:y|ies)|sardines?|mackerel|trout|tilapia|haddock|halibut|pollock|snapper|sea bass|bass' +
        '|pomfret|rohu|hilsa|basa|surmai|bangda|worcestershire|nam pla|bonito|dashi|katsuobushi',
    ),
    animal: true,
    freeWords: ['fish'],
  },
  {
    id: 'shellfish',
    label: 'Shellfish',
    contains: words(
      'shrimps?|prawns?|crabs?|lobsters?|crayfish|crawfish|langoustines?|scampi|krill|mussels?|clams?|oysters?|scallops?' +
        '|squid|calamari|octopus|cuttlefish|snails?|escargots?|belacan|jhinga',
    ),
    exclude: words('oyster mushrooms?'),
    animal: true,
    freeWords: ['shellfish'],
  },
  {
    id: 'mustard',
    label: 'Mustard',
    contains: words('mustard|dijon|rai|kasundi|sarson'),
    freeWords: ['mustard'],
  },
  {
    id: 'celery',
    label: 'Celery',
    contains: words('celery|celeriac'),
    freeWords: ['celery'],
  },
];

const ORDER = new Map(RULES.map((rule, i) => [rule.id, i]));
export const ALLERGEN_IDS: readonly AllergenId[] = RULES.map((rule) => rule.id);
const TAIL = String.raw`(?:\s+[a-z-]+){0,3}`; // the words a "-free" or "vegan" qualifies

/** Allergens in one ingredient line. */
export function allergensInLine(line: string): Array<{ id: AllergenId; level: AllergenLevel }> {
  const lower = line.toLowerCase();
  const found: Array<{ id: AllergenId; level: AllergenLevel }> = [];
  for (const rule of RULES) {
    let text = lower;
    // "gluten-free all-purpose flour", "dairy free yogurt": drop the qualified words.
    // "flour (gluten-free if you like)" keeps "flour": the qualifier follows it.
    const free = new RegExp(String.raw`\b(?:${rule.freeWords.join('|')})[- ]?free${TAIL}`, 'g');
    text = text.replace(free, ' ');
    if (rule.animal) text = text.replace(new RegExp(String.raw`\b(?:vegan|plant[- ]based|non[- ]dairy)${TAIL}`, 'g'), ' ');
    if (rule.exclude) text = text.replace(rule.exclude, ' ');

    if (test(rule.contains, text)) found.push({ id: rule.id, level: 'contains' });
    else if (rule.possible && test(rule.possible, text)) found.push({ id: rule.id, level: 'possible' });
  }
  return found;
}

/** Allergens across a recipe's ingredients, in a fixed order, contains before possible. */
export function detectAllergens(ingredients: readonly string[]): AllergenHit[] {
  const hits = new Map<AllergenId, { level: AllergenLevel; contains: number[]; possible: number[] }>();
  ingredients.forEach((line, i) => {
    for (const { id, level } of allergensInLine(line)) {
      const hit = hits.get(id) ?? { level, contains: [], possible: [] };
      hit[level].push(i);
      if (level === 'contains') hit.level = 'contains';
      hits.set(id, hit);
    }
  });

  return [...hits.entries()]
    .map(([id, hit]) => ({
      id,
      label: RULES[ORDER.get(id) ?? 0]?.label ?? id,
      level: hit.level,
      ingredients: [...hit.contains, ...hit.possible],
    }))
    .sort(byLevelThenOrder);
}

function byLevelThenOrder(a: AllergenHit, b: AllergenHit): number {
  return levelRank(a.level) - levelRank(b.level) || (ORDER.get(a.id) ?? 0) - (ORDER.get(b.id) ?? 0);
}

/** One allergen Gemini found inside a compound ingredient. `index` is the 0-based ingredient line. */
export interface HiddenFind { index: number; allergen: AllergenId; reason: string }

/** Folds Gemini's finds into the name-based hits. Does not mutate `hits`.
 *  A find for an allergen already present adds its line (if new) and reason; a new allergen
 *  becomes a `possible` hit from gemini. Finds outside 0..lineCount-1 or with an unknown allergen are dropped. */
export function mergeHiddenAllergens(hits: readonly AllergenHit[], finds: readonly HiddenFind[], lineCount: number): AllergenHit[] {
  const merged = new Map<AllergenId, AllergenHit>(
    hits.map((h) => [h.id, { ...h, ingredients: [...h.ingredients], reasons: h.reasons ? { ...h.reasons } : undefined }]),
  );
  for (const f of finds) {
    if (!Number.isInteger(f.index) || f.index < 0 || f.index >= lineCount) continue;
    const rule = RULES[ORDER.get(f.allergen) ?? -1];
    if (!rule || typeof f.reason !== 'string') continue;
    const hit = merged.get(f.allergen) ?? { id: f.allergen, label: rule.label, level: 'possible' as const, ingredients: [], source: 'gemini' as const };
    if (!hit.ingredients.includes(f.index)) hit.ingredients.push(f.index);
    hit.reasons = { ...hit.reasons, [f.index]: f.reason.trim() };
    merged.set(f.allergen, hit);
  }
  return [...merged.values()].sort(byLevelThenOrder);
}

/** Joins two hit lists per allergen: lines are united, `contains` wins, reasons and the Gemini mark are kept. */
export function mergeHits(a: readonly AllergenHit[], b: readonly AllergenHit[]): AllergenHit[] {
  const merged = new Map<AllergenId, AllergenHit>();
  for (const hit of [...a, ...b]) {
    const have = merged.get(hit.id);
    if (!have) {
      const copy: AllergenHit = { ...hit, ingredients: [...hit.ingredients] };
      if (hit.reasons) copy.reasons = { ...hit.reasons };
      merged.set(hit.id, copy);
      continue;
    }
    for (const i of hit.ingredients) if (!have.ingredients.includes(i)) have.ingredients.push(i);
    if (hit.level === 'contains') have.level = 'contains';
    if (hit.reasons) have.reasons = { ...have.reasons, ...hit.reasons };
    if (hit.source) have.source = hit.source;
  }
  return [...merged.values()].sort(byLevelThenOrder);
}

/** A translated version carries its base's hits; otherwise detect from the ingredients. */
export function allergensOf(recipe: Recipe): AllergenHit[] {
  return recipe.allergens ?? detectAllergens(recipe.ingredients);
}

/** "Contains: Dairy, Gluten. May contain: Mustard." — for copy and print. */
export function allergenSentence(hits: readonly AllergenHit[]): string | undefined {
  const contains = hits.filter((h) => h.level === 'contains').map((h) => h.label);
  const possible = hits.filter((h) => h.level === 'possible').map((h) => h.label);
  const parts = [
    contains.length ? `Contains: ${contains.join(', ')}.` : '',
    possible.length ? `May contain: ${possible.join(', ')}.` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' ') : undefined;
}

export const ALLERGEN_DISCLAIMER =
  'Spotted from ingredient names, not a guarantee. Check the labels of packaged ingredients.';

export const GEMINI_ALLERGEN_NOTE = "✨ marks allergens Gemini found inside compound ingredients. Gemini's checks are guesses too.";

function levelRank(level: AllergenLevel): number {
  return level === 'contains' ? 0 : 1;
}

function test(re: RegExp, text: string): boolean {
  re.lastIndex = 0; // the patterns are global (for replace); reset before test
  return re.test(text);
}
