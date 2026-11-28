# Changelog

## 0.1.0
- First version: each tested module's suite is saved in its own folder (`tests/dxmt-suite.json`), with `api.loadSuite` and `api.saveSuite`.
- The suite window (the vial button in the sidebar's tab bar, or `api.open()`): pick the module you're testing, then organise its tests in a folder tree. Add, rename, delete, drag to move, fold folders open and closed, and export or import a folder as JSON. A save that would overwrite a newer file is refused.
- Test setups: click a test to define the actors it starts with (blank, from a compendium, or copied from the world), with aliases, overrides, items, dnd5e spell slots, conditions and token positions. **Build setup** creates them, with a test scene when tokens are placed. **Tear down** deletes everything again, even after a reload or a failed build.
- Common values (dnd5e) get their own boxes in the setup: HP, max HP, temp HP, AC, exhaustion, CR, speeds and ability scores. New blank PCs and NPCs start with HP 10/10, AC 12, walk 30 and abilities 10. Dropping an actor onto one clears the untouched defaults.
- Recording: with a test's setup built, **Record** turns what you do into steps: activity use, dnd5e rolls with every die, targeting, moves, sheet edits, items, conditions, dialogs with their answers, and chat. After each burst, the actor values that changed are stored on its last step. A recording bar offers pause, checkpoint and stop.
- Expected values: tick a step's changed values, or add your own on any step (paths into the actors or the step's own record, with autocomplete). Checks: = ≠ > ≥ < ≤, contains, matches, exists, absent. Each shows ✓ or ✗ against what the recording saw.
- Running tests: ▶ on a test, a folder or the whole suite, or **Run** in the editor. A run builds the setup, replays every action with its recorded dice and dialog answers, checks the expected values after each step, and tears down. A results window shows ✓/✗ per step with "expected · got", and each test gets a badge for its last result. 
- Optimise: fold dialogs into their rolls, merge value changes, drop no-op steps, flag unused setup, and add expected values from the recording. You tick what to apply, and Undo works until you save. Runs skip Dice So Nice animations.
- Editing steps after recording: edit any step's fields in a form, move steps up and down, remove them, and add new ones (use, roll, target, move, change values, condition, remove item, dialog, chat, checkpoint, wait). Roll steps can get extra dice with set results.
- Fixed: a recorded sheet edit that ended its burst had its values replaced by the burst's diff. Its values now live in `values`.
- Steering rolls: edit a roll step's dice, switch advantage / disadvantage / critical, or make it random, to decide what the replay rolls.
- A failing step stops the run right there and leaves everything as it was (setting **Stop at the first failure**, on by default). The results window links the actors and offers Tear down.
- Clicks on buttons in module windows are recorded and replayed (by window, button action and row label), so a module's own UI can be tested: the dialog a click opens is answered by the next dialog step.
- Expected values beyond the test's actors: what an open window shows (`screen:`), world documents (`doc:`), settings (`setting:`), module API values (`api:`) and JavaScript expressions (`js:`), with autocomplete. New check: doesn't contain. The results window counts progress as tests finish.
- Pick an element for a screen check: the crosshair next to an expected value's path lets you click the element in its window, and fills in its `screen:` path and current text.
- An open suite window shows saves made through `api.saveSuite` straight away.
- **Show data (JSON)** in the Actors directory's right-click menu and the actor sheet's header menu: the actor's values, flags, effects and items as live, formatted JSON.
- Path fields complete as you type, one segment at a time like an IDE, with each suggestion's current value. They cover system fields, item data and every active module's flags.
- Fixed: with two or more tokens, a build could give each fixture the other one's token alias (`pc1.token` on the NPC's token). Tokens are now matched to their actor.
- Fixed: dnd5e saving throws recorded as "SavingThrow" couldn't be replayed.
- Fixed: a roll window a module opens by itself (the Combat Suite's attack roll) was closed in replay, which cancelled the roll. It's now rolled the way the recording rolled it.
- Fixed: a roll step that rolled by itself dropped the recorded dice queued for the rolls after it (the damage after an attack), so they came out random.
- Templates: a template placed while using an activity is recorded with the use (`templates`: position, direction, size), and the replay places it there without waiting for the mouse (dnd5e).
- Optimise: a value that went away (an item used up and deleted) is suggested as "absent" instead of "= null", which could never pass.
- Fixed: a build could give a fixture's items each other's aliases (Foundry may return a batch in another order). Each item is now tagged with its alias and matched by it.
- Recording logs every die rolled after an activity use (`dice` on the use step), through the dice fulfillment, so rolls a module makes with a plain formula (not a dnd5e roll) replay with the same dice.
