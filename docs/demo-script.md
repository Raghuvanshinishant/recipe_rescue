# Recipe Rescue — demo video script

About 80 seconds. Record the screen without sound; the narration is added afterwards.

## Before recording

- **Use a clean Chrome profile** (no personal bookmarks, history or other extensions), with the
  bookmarks bar hidden. Window around 1440 × 900, page zoom 110% so text reads on a phone.
- **Load the extension** from `dist/` and pin it to the toolbar.
- **Pick two recipe pages** on public food blogs that work with Recipe Rescue:
  - Recipe A, the main one: lots of clutter above the recipe, a dairy ingredient (ghee, butter,
    paneer), an oven or stove temperature, a step with a short time ("cook 1 minute"), and
    ideally published nutrition.
  - Recipe B: shares a few ingredients with A (onion, tomato, salt) so the shopping list
    visibly merges them.
- **Save Recipe B beforehand**, so shot 8 only needs one click.
- **Allow notifications** for Chrome in macOS settings, and turn the volume up for the timer shot.
- **Do a dry run.** Each shot can be recorded separately and cut together; you don't need one take.

## Shots

| # | Time | On screen | Narration |
|---|---|---|---|
| 1 | 0:00–0:06 | Recipe A. Scroll slowly through the story, ads and pop-ups. | Every recipe online comes with a life story and a dozen ads. |
| 2 | 0:06–0:11 | Click the Recipe Rescue icon. The side panel opens with the clean card. | Recipe Rescue turns it into just the recipe. One click. |
| 3 | 0:11–0:20 | Scroll the panel: At a glance (calories, allergen chips). Tap the **Dairy** chip; the ghee line lights up. | Calories, and the allergens it spotted. Tap one to see which ingredient it comes from. |
| 4 | 0:20–0:28 | Press **+** twice (4 → 6 servings). Switch **Original → Metric**; point the cursor at the converted °C in the method. | Cooking for six? Scale it. Prefer grams and Celsius? Switch, oven temperatures included. |
| 5 | 0:28–0:35 | Tap **⚖** next to the paneer (or main ingredient), type **300**, press Scale. | Only have three hundred grams of paneer? Tell it, and the whole recipe follows. |
| 6 | 0:35–0:47 | **Cook mode**. Press → once. Start the short timer. Close the panel. *Cut* to the notification arriving and the alarm ringing. | Cook mode shows one step at a time and keeps your screen awake. Timers keep going even with the panel closed, and they ring. |
| 7 | 0:47–0:55 | Reopen the panel, exit cook mode. **☆ Save**. Type a note ("less chilli next time") and the tag **weeknight**. | Save it to your recipe box with your own notes and tags. It works offline too. |
| 8 | 0:55–1:07 | **+ Shopping list**. Open the **Shopping** tab, add Recipe B from "Add from your recipe box". Point at a merged line (3 onions). Tick two items. | Add a few recipes to your shopping list. Shared ingredients merge, sorted by aisle. |
| 9 | 1:07–1:13 | Press **WhatsApp**. WhatsApp Web opens with the formatted list. | Send it to WhatsApp in one tap. |
| 10 | 1:13–1:20 | End card: icon, "Recipe Rescue", "Free · Nothing leaves your browser unless you turn on Gemini". | Recipe Rescue. Free, and nothing leaves your browser unless you turn on Gemini. |

Shot 6: a real timer takes at least a minute, so record the start and the ring as two clips
and cut the wait.

## Narration, as one block

For an AI voice site, or for the `say` command on a Mac. The blank lines are pauses between shots.

```
Every recipe online comes with a life story and a dozen ads.

Recipe Rescue turns it into just the recipe. One click.

Calories, and the allergens it spotted. Tap one to see which ingredient it comes from.

Cooking for six? Scale it. Prefer grams and Celsius? Switch, oven temperatures included.

Only have three hundred grams of paneer? Tell it, and the whole recipe follows.

Cook mode shows one step at a time and keeps your screen awake. Timers keep going even with the panel closed, and they ring.

Save it to your recipe box with your own notes and tags. It works offline too.

Add a few recipes to your shopping list. Shared ingredients merge, sorted by aisle.

Send it to WhatsApp in one tap.

Recipe Rescue. Free, and nothing leaves your browser unless you turn on Gemini.
```

## Adding the audio

- **AI voice:** paste the block above into a text-to-speech site (ElevenLabs is the usual
  choice), download the MP3, and drop it under the video in iMovie or CapCut. Nudge each line
  to its shot.
- **Mac voice, no website:** one clip per shot with the built-in `say` command, e.g.
  `say -v Samantha -o shot-01.aiff "Every recipe online comes with a life story and a dozen ads."`.
  With `ffmpeg` installed (`brew install ffmpeg`), the clips can be placed at the shot times
  and merged onto the recording in one command.
- **Music:** a quiet royalty-free track under the voice helps (YouTube Audio Library, or the
  free tracks in CapCut/iMovie).
