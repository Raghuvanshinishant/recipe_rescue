# Recipe Rescue

A Chrome extension that turns a cluttered recipe page into a clean card in the side panel:
ingredients and method only, servings you can scale, units you can switch, a step-by-step
cook mode, timers that ring even when the panel is closed, a recipe box, and a merged shopping
list you can send to WhatsApp.

## How it works

Most recipe sites publish the recipe as schema.org `Recipe` data in a
`<script type="application/ld+json">` block, for search engines. Recipe Rescue reads that
block instead of scraping the page, so it works the same on any site that publishes it.

- **Reads only when you ask.** The page is read when you click the toolbar icon
  (`activeTab`). The extension has no host permissions and makes no network requests.
  Other permissions: `storage` (timers), `alarms` + `notifications` (timers when the panel
  is closed), `power` (screen on in cook mode).
- **Scaling** changes the quantity at the start of each ingredient line: `1½ cups`,
  `2-3 cloves`, `1-1/2 cups`, `400g`.
- **Scale from one ingredient**: tap ⚖ next to an ingredient, enter how much you have
  ("300" g paneer), and the whole recipe scales to match.
- **Units**: Original, Metric or US. Volume converts to volume and weight to weight. Teaspoons
  and tablespoons stay as they are. Converted US amounts snap to the nearest ⅛. Oven
  temperatures in the method convert too (350°F → 180°C, rounded to dial steps).
- **Timers** appear for steps that mention a time ("bake for 25-30 minutes" → 25 min,
  "1 hour 30 minutes" → 90 min). They run on `chrome.alarms`, so they still notify you when
  the panel is closed or you are on another tab.
- **Cook mode**: one step at a time in large type, ← → to move, Esc to exit. Keeps the screen
  on (`chrome.power`) while you cook.
- **Copy** the recipe as Markdown (scaled and converted), or **Print** a clean sheet.
- **Calories and nutrition** when the page publishes them (schema.org `nutrition`): per
  serving as published, plus a total for the servings you have scaled to. kJ are read as kcal.
- **Allergen labels**: gluten, dairy, egg, peanuts, tree nuts, soy, sesame, fish, shellfish,
  mustard and celery, spotted from ingredient names, including Indian names (maida, ghee,
  kaju, til, rai). "Gluten?" marks ingredients that often carry it (oats, hing, stock cubes).
  Tap a label to highlight the ingredients behind it. Name matching is not a guarantee, and
  the panel says so.
- **Recipe box**: ☆ Save keeps the recipe on this computer (`chrome.storage.local`), with your
  own notes and #tags. Search covers names, notes, tags, sites and ingredients. Saved recipes
  open offline (photos need a connection).
- **Shopping list**: add saved recipes at the scale you are cooking. Ingredients merge across
  recipes (2 onions + 1 onion = 3 onions; 1 cup + 2 tbsp rice = 1⅛ cups), a range buys the top
  end, water is left out, and items are grouped by aisle. Ticks are remembered.
- **Share** a recipe or the shopping list with the system share sheet (macOS, Windows) or
  straight to WhatsApp, formatted for it.

## Develop

```bash
npm install
npm test            # unit tests + a side panel walkthrough in happy-dom with a fake chrome.*
npm run build       # typecheck + build into dist/
npm run dev         # rebuild on change
```

Load it in Chrome: `chrome://extensions` → turn on **Developer mode** → **Load unpacked** →
choose `dist/`. After a rebuild, press the reload icon on the extension's card.

## Layout

```
public/manifest.json      MV3 manifest (copied to dist/)
sidepanel.html            side panel page
src/background.ts         opens the panel; turns fired timer alarms into notifications
src/sidepanel/            panel UI: main.ts (state, actions), views.ts (card + cook mode),
                          boxViews.ts (tabs, recipe box, shopping list)
offscreen.html, src/offscreen/  plays the timer alarm
print.html, src/print/    clean print sheet
scripts/make_icons.py     draws public/icons/*.png (no image library needed)
src/lib/                  pure logic, tested in Node
  jsonld.ts               find the Recipe in JSON-LD (@graph, arrays, mainEntity)
  recipe.ts               normalise into one Recipe shape
  quantity.ts             parse and format quantities
  units.ts                scale + convert an ingredient line
  duration.ts, timers.ts  ISO 8601 times, step timers
  temperature.ts          °F ↔ °C in step text
  scale.ts                scale from "I have 300 g"
  present.ts              scaled + converted view, shared by panel, copy and print
  allergens.ts            allergen labels from ingredient names
  nutrition.ts            schema.org nutrition → kcal, grams, mg
  boxModel.ts, boxStore.ts  recipe box: ids, search, tags; chrome.storage.local
  shopping.ts             merge ingredients, aisles, list text
  share.ts                share sheet, WhatsApp text
  timerStore.ts           timers in chrome.storage.session + chrome.alarms
tests/                    vitest, with hand-written fixtures
```

## Known limits (v1)

- Pages without JSON-LD recipe data show "No recipe found".
- Only the leading quantity is scaled: in `2 (14 oz) cans`, the 14 stays.
- No cups ↔ grams: that needs each ingredient's density.
- Calories only when the page publishes them; there is no estimate from ingredients.
- Shopping list merging is by name: "toor dal" and "arhar dal" stay separate, and volume
  and weight of the same thing are listed side by side ("1 cup + 200 g flour").
- Allergens are matched by name: "2 tbsp curry paste" or "1 cup store-bought pesto" can hide
  allergens the name doesn't show. Sulphites and lupin are not covered.

## Roadmap

- **v1.1**: store listing, screenshots, privacy policy page.
- **v2 (Claude, bring your own API key)**: ingredient substitutions, diet adaptations
  (vegetarian, Jain, low-oil), cups → grams for a specific ingredient, calorie estimates for
  pages that publish none, hidden allergens in compound ingredients, and recipes from pages
  with no structured data.
