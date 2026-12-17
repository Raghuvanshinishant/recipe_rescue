import { parseLeadingQuantity, formatQuantity } from './quantity';
import { UNITS, formatMetric, matchUnit, type Kind, type UnitDef } from './units';

// One merged shopping list from several recipes.
//
//   "2 large onions, sliced" + "1 onion"        → 3 onions
//   "1 cup rice" + "2 tbsp rice"                 → 1⅛ cups rice
//   "1 cup flour" + "200 g flour"                → 1 cup + 200 g flour (volume and
//                                                   weight don't add without density)
//   "2-3 green chillies"                         → 3 (a range buys the top end)
//   "Salt to taste" + "1 tsp salt"               → 1 tsp salt (+ to taste)
//
// Names are matched after dropping sizes, cutting and prep words ("finely
// chopped"), notes in brackets and anything after a comma.

export interface ShoppingSource {
  /** Recipe name, shown beside each item so you know why it's on the list. */
  name: string;
  ingredients: string[];
  factor: number;
}

export interface ShoppingItem {
  key: string;
  /** "3 onions", "1 cup + 200 g flour", "salt (to taste)". */
  text: string;
  name: string;
  aisle: Aisle;
  recipes: string[];
}

export type Aisle =
  | 'Vegetables & fruit'
  | 'Meat & fish'
  | 'Dairy & eggs'
  | 'Spices & masalas'
  | 'Baking'
  | 'Rice, flour & bread'
  | 'Dal, beans & nuts'
  | 'Oils, sauces & condiments'
  | 'Other';

export const AISLE_ORDER: Aisle[] = [
  'Vegetables & fruit',
  'Meat & fish',
  'Dairy & eggs',
  'Rice, flour & bread',
  'Dal, beans & nuts',
  'Spices & masalas',
  'Oils, sauces & condiments',
  'Baking',
  'Other',
];

// ------------------------------------------------------------- name matching

const DROP_WORDS = new RegExp(
  String.raw`\b(?:finely|roughly|thinly|coarsely|lightly|very|chopped|diced|minced|sliced|grated|crushed|peeled|deseeded|seeded` +
    String.raw`|halved|quartered|cubed|julienned|shredded|beaten|melted|softened|sifted|toasted|boiled|cooked|drained|rinsed` +
    String.raw`|soaked|washed|trimmed|large|small|medium|big|ripe|heaped|level|packed|optional|about|approx|approximately` +
    String.raw`|to taste|as needed|as required|or more|plus more|for garnish|for garnishing|for serving|for frying|for greasing` +
    String.raw`|a pinch|pinch|a few|few|handful|a handful|some)\b`,
  'gi',
);

/** Words that are never worth buying. */
const NOT_SHOPPING = /^(?:water|hot water|cold water|warm water|ice|ice cubes?|boiling water)$/;

export function ingredientName(text: string): string {
  let name = text
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .split(/,|;| - | – | for /)[0] ?? '';
  name = name
    .replace(/^\s*(?:of|x)\s+/, ' ')
    .replace(DROP_WORDS, ' ')
    .replace(/[^a-z\s'-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:of|and|or)\s+/, '')
    .replace(/\s+(?:of|and|or)$/, '');
  return singularise(name);
}

/** Last word to singular: onions → onion, tomatoes → tomato, berries → berry. */
export function singularise(name: string): string {
  return name.replace(/([a-z]+)$/, (word) => {
    if (word.length <= 3 || /(?:ss|us|is)$/.test(word)) return word;
    if (/^chill?ies$/.test(word)) return word.slice(0, -2); // chillies → chilli, not chilly
    if (word.endsWith('ies')) return `${word.slice(0, -3)}y`;
    if (word.endsWith('oes') && word.length > 4) return word.slice(0, -2);
    if (word.endsWith('ves') && word !== 'cloves' && word !== 'olives') return `${word.slice(0, -3)}f`;
    if (word.endsWith('s')) return word.slice(0, -1);
    return word;
  });
}

export function pluralise(name: string): string {
  return name.replace(/([a-z]+)$/, (word) => {
    if (word.endsWith('s')) return word;
    if (/^chill?i$/.test(word)) return `${word}es`;
    if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ies`;
    if (/(?:tomato|potato|mango)$/.test(word)) return `${word}es`;
    if (/(?:ch|sh|x)$/.test(word)) return `${word}es`;
    if (word === 'leaf') return 'leaves';
    return `${word}s`;
  });
}

// -------------------------------------------------------------------- merging

interface Tally {
  name: string;
  /** Unit-less count ("3 onions"). */
  count: number;
  /** Per kind, total in base units (ml, g) and the largest unit seen, to show it in. */
  measured: Map<Kind, { base: number; unit: UnitDef }>;
  unquantified: boolean;
  recipes: Set<string>;
  firstSeen: number;
}

export function buildShoppingList(sources: readonly ShoppingSource[]): ShoppingItem[] {
  const tallies = new Map<string, Tally>();
  let order = 0;

  for (const source of sources) {
    for (const line of source.ingredients) {
      const q = parseLeadingQuantity(line);
      const unit = q ? matchUnit(q.rest) : null;
      const name = ingredientName(unit ? unit.after : q ? q.rest : line);
      if (!name || NOT_SHOPPING.test(name)) continue;

      const tally = tallies.get(name) ?? {
        name,
        count: 0,
        measured: new Map(),
        unquantified: false,
        recipes: new Set<string>(),
        firstSeen: order++,
      };
      tally.recipes.add(source.name);

      if (!q) {
        tally.unquantified = true;
      } else {
        const amount = (q.max ?? q.min) * source.factor; // a range buys the top end
        if (unit) {
          const current = tally.measured.get(unit.unit.kind);
          const base = amount * unit.unit.base;
          tally.measured.set(unit.unit.kind, {
            base: (current?.base ?? 0) + base,
            unit: current && current.unit.base >= unit.unit.base ? current.unit : unit.unit,
          });
        } else {
          tally.count += amount;
        }
      }
      tallies.set(name, tally);
    }
  }

  return [...tallies.values()]
    .sort((a, b) => a.firstSeen - b.firstSeen)
    .map((t) => ({
      key: t.name,
      name: t.name,
      text: describe(t),
      aisle: aisleOf(t.name),
      recipes: [...t.recipes],
    }));
}

function describe(t: Tally): string {
  const parts: string[] = [];
  for (const kind of ['volume', 'mass'] as const) {
    const m = t.measured.get(kind);
    if (!m) continue;
    const n = m.base / m.unit.base;
    const formatted = m.unit.system === 'metric' ? formatMetric(n) : formatQuantity(n);
    parts.push(`${formatted} ${n > 1 && formatted !== '1' ? m.unit.plural : m.unit.singular}`);
  }
  if (t.count > 0) {
    // Round counts up: you can't buy 2⅓ onions.
    const n = Math.ceil(t.count - 1e-9);
    parts.unshift(String(n));
    const label = parts.length === 1 ? (n > 1 ? pluralise(t.name) : t.name) : t.name;
    return withExtra(`${parts.join(' + ')} ${label}`, t);
  }
  if (!parts.length) return `${t.name} (as needed)`;
  return withExtra(`${parts.join(' + ')} ${t.name}`, t);
}

function withExtra(text: string, t: Tally): string {
  return t.unquantified ? `${text} (+ to taste)` : text;
}

// --------------------------------------------------------------------- aisles

const stems = (list: string) => new RegExp(`(?<![a-z])(?:${list})(?:e?s)?(?![a-z])`);

// First match wins, so specific phrases come before the general words they contain
// ("bell pepper" before "pepper", "coconut milk" before "milk", "chilli powder"
// before "chilli").
const AISLE_RULES: Array<[Aisle, RegExp]> = [
  ['Vegetables & fruit', stems('bell pepper|capsicum|green bean|french bean|spring onion|curry lea(?:f|ve)|coriander lea(?:f|ve)|fresh coriander|cilantro|green chill?i|fresh chill?i|sweet corn|baby corn')],
  ['Oils, sauces & condiments', stems('coconut milk|coconut cream|peanut butter|almond milk|oat milk|soy milk')],
  ['Baking', stems('condensed milk|evaporated milk|cocoa|chocolate|vanilla|baking powder|baking soda|bicarbonate|yeast|gelatine?|cornflour|cornstarch|corn starch|icing sugar|caster sugar|brown sugar|sugar|jaggery|gud|honey')],
  ['Meat & fish', stems('chicken|mutton|lamb|goat|beef|pork|bacon|ham|sausage|mince|keema|turkey|duck|fish|prawn|shrimp|salmon|tuna|cod|crab|lobster|squid|mussel|clam|pomfret|rohu|basa|anchov(?:y|ie)')],
  ['Spices & masalas', stems('salt|black pepper|peppercorn|white pepper|pepper|cumin|jeera|turmeric|haldi|chill?i powder|chill?i flake|red chill?i powder|kashmiri|garam masala|masala|cardamom|elaichi|clove|cinnamon|bay lea(?:f|ve)|tej patta|mustard seed|rai|fenugreek|methi seed|kasuri methi|hing|asafo?etida|saffron|kesar|paprika|nutmeg|mace|oregano|thyme|rosemary|cayenne|star anise|fennel|saunf|ajwain|carom|amchur|chaat|powder|seed|spice|seasoning|dried herb')],
  ['Dairy & eggs', stems('milk|buttermilk|butter|ghee|cream|cheese|paneer|yogh?urt|curd|dahi|khoa|khoya|malai|egg')],
  ['Rice, flour & bread', stems('flour|maida|atta|besan|rice|basmati|poha|semolina|sooji|suji|rava|oat|pasta|noodle|spaghetti|macaroni|vermicelli|bread|bun|tortilla|pita|naan|couscous|quinoa|millet|ragi|jowar|bajra|breadcrumb|panko')],
  ['Dal, beans & nuts', stems('dal|daal|lentil|moong|masoor|toor|tuvar|urad|chana|chickpea|rajma|kidney bean|black bean|bean|almond|cashew|kaju|walnut|peanut|pistachio|pista|raisin|kishmish|date|nut|sesame|til|chia|flax|pumpkin seed|sunflower seed|makhana')],
  ['Oils, sauces & condiments', stems('oil|vinegar|soy sauce|sauce|ketchup|mayonnaise|mayo|mustard|jam|paste|stock|broth|bouillon|tamarind|imli|pickle|achar|chutney|wine|stock cube')],
  ['Vegetables & fruit', stems('onion|shallot|garlic|ginger|tomato|potato|sweet potato|carrot|pea|cauliflower|cabbage|broccoli|spinach|palak|methi|kale|lettuce|cucumber|zucchini|courgette|eggplant|aubergine|brinjal|okra|bhindi|pumpkin|squash|gourd|lauki|mushroom|corn|chill?i|lemon|lime|apple|banana|mango|orange|berry|berrie|grape|pineapple|papaya|avocado|coriander|mint|pudina|basil|parsley|dill|celery|leek|beetroot|beet|radish|mooli|lemongrass|scallion|jalapeno|herb')],
];

export function aisleOf(name: string): Aisle {
  for (const [aisle, re] of AISLE_RULES) if (re.test(name)) return aisle;
  return 'Other';
}

export function groupByAisle(items: readonly ShoppingItem[]): Array<{ aisle: Aisle; items: ShoppingItem[] }> {
  return AISLE_ORDER.map((aisle) => ({ aisle, items: items.filter((i) => i.aisle === aisle) })).filter(
    (group) => group.items.length > 0,
  );
}

/** WhatsApp-friendly text: *bold* aisle headings, bullets, unticked items only. */
export function shoppingListText(items: readonly ShoppingItem[], ticked: ReadonlySet<string>): string {
  const lines = ['*Shopping list*'];
  for (const group of groupByAisle(items.filter((i) => !ticked.has(i.key)))) {
    lines.push('', `*${group.aisle}*`, ...group.items.map((i) => `• ${i.text}`));
  }
  return lines.join('\n');
}

// Re-exported so callers don't reach into units.ts for the lookup tables.
export { UNITS };
