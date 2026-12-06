# Dxcufgb's Module Tester

[![Foundry v13](https://img.shields.io/github/v/release/dxcufgb/FoundryVTT-module-tester?label=Foundry%20v13&logo=foundryvirtualtabletop&color=ff6400)](https://github.com/dxcufgb/FoundryVTT-module-tester/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/dxcufgb/FoundryVTT-module-tester/module.zip?label=downloads&color=blue)](https://github.com/dxcufgb/FoundryVTT-module-tester/releases)
[![Ko-fi](https://img.shields.io/badge/Ko--fi-support-FF5E5B?logo=kofi&logoColor=white)](https://ko-fi.com/dxcufgb)\
[![CI](https://img.shields.io/github/actions/workflow/status/dxcufgb/FoundryVTT-module-tester/ci.yml?branch=main&label=CI)](https://github.com/dxcufgb/FoundryVTT-module-tester/actions/workflows/ci.yml)
[![License](https://img.shields.io/github/license/dxcufgb/FoundryVTT-module-tester)](LICENSE)

<a href="https://dxcufgb.github.io/FVTT-dev-showcase/"><img src="https://dxcufgb.github.io/FVTT-dev-showcase/assets/img/workshop-badge.png" alt="Dxcufgb's Workshop: every Foundry VTT project, video and changelog in one place" width="650"></a>

Test your Foundry modules by playing them. Record a test in a live world, set the values you expect at every step, and run it again whenever you change the code. Each run builds its own characters and NPCs from the test's setup, replays the recorded rolls and dialog answers, and cleans up afterwards. Tests are saved inside the module they test, so they go into its git repository with the code.

**Foundry VTT:** v13 · **System:** any (dnd5e adds activities, spell slots and rolls)

> Early development: setups, recording, expected values, running and optimising work end to end. The first release is still to come.

## Installation

In Foundry: **Add-on Modules → Install Module**, paste this link into **Manifest URL** at the bottom, and click **Install**:

```
https://github.com/dxcufgb/FoundryVTT-module-tester/releases/latest/download/module.json
```

## Features

- **The suite window:** GMs open it with the **Module Tester** button (vial icon) in the sidebar's tab bar, just above the expand/collapse arrow. Pick the module you're testing at the top. The window remembers it per browser.
- **A folder tree:** add folders and tests anywhere, rename them, and drag rows to move them (onto a folder, next to a test, or onto empty space for the top level). Deleting a folder deletes everything inside it, after you confirm. Folders fold open and closed.
- **Export and import:** export one folder, or every test, as a JSON file, and import it into any folder of any module's suite. Imported tests get new ids, so importing the same file twice gives two copies.
- **Test setups:** click a test to open it, and define the actors it starts with: a blank PC or NPC, or one dragged in from a compendium (read again on every run) or the sidebar (copied into the test). Each actor gets an alias (`pc1`, `npc1`) that steps will use instead of document ids. Per actor you can add:
  - **common values** (dnd5e): boxes for HP, max HP, temp HP, AC (sets a flat AC), exhaustion, CR (NPCs), walk/fly/swim/climb/burrow speed and the six ability scores. Blank leaves the actor's own value. A new blank PC or NPC (**Add PC** / **Add NPC**) starts with HP 10/10, temp HP 0, AC 12, exhaustion 0, walk 30 and other speeds 0, and every ability 10. Dropping an actor onto it clears the defaults you haven't changed, so the dropped actor keeps its own stats. Actors dragged in start with no defaults.
  - **overrides:** a data path and a value, such as `system.abilities.dex.value` = `16`. Path fields complete as you type, like an IDE: each suggestion is the next segment (`sys` → `system.`, `system.ab` → `system.abilities.`), shown with its current value. Suggestions cover the actor's or item's data, every field of the system's schema, and a `flags.<module-id>.` entry for every active module. When nothing starts with what you typed, paths containing it are offered (`hp.te` → `system.attributes.hp.temp`). Picking a path shows its current value in the value field.
  - **items:** dragged onto the actor, each with its own alias and overrides; drop a class and override `system.levels` = `5` for a level 5 character
  - **spell slots** (dnd5e): available and maximum per level, including pact slots
  - **conditions**
  - **a token position** on a throwaway test scene
- **Build and tear down:** **Build setup** creates the actors in a "Module Tester (run)" folder, with their items, slots and conditions, and places tokens on a test scene. **Tear down** deletes everything the build made and goes back to the scene you were on. Every document is recorded as it's created, so a build that fails halfway cleans up after itself, and the suite window offers teardown even after a reload. One setup can be in the world at a time.
- **Recording:** with a test's setup built, press **Record** in its editor and play the test. A recording bar shows the latest steps, with **Pause**, **Checkpoint** (an empty step to check values at) and **Stop**. The recorder listens to what happens, not to mouse positions:
  - **actions:** activity use (with the final usage settings, such as the spell slot, where its templates were placed: the replay places them there by itself, the canvas clicks it asked for, such as a teleport's destination, sent again in the replay, and every die rolled after it, so a module's own formula rolls replay too), every dnd5e roll (type, advantage, every die result), targeting, token moves, **combat** (a combat of the test's creatures starting, with their initiative, and each turn or round change, with the dice rolled after it, such as a zone's damage at the start of a turn), sheet edits, items added or removed, conditions switched, and **clicks on buttons in module windows** (any button with a `data-action`, named by the window's class, the action and, in a list, the row's label). Buttons on document sheets and in dialogs aren't recorded as clicks: their effects and answers are already steps.
  - **observations:** dialogs (with the button you pressed and the form's values) and chat messages
  
  After each burst of activity (an attack with its dialog, rolls and chat), the values of the test's actors that changed are stored on the burst's last step, such as `pc1.system.spells.spell1.value: 2 → 1`. Sheet edits made *during* an attack or spell count as its consequences, not as separate steps. Stopping adds the steps to the editor, where **Save** keeps them. Chat messages and templates made while the setup is in the world are deleted with it on teardown.
- **Expected values:** in the Steps list, unfold a step's changed values and tick the ones the test should check after that step. Or press the check button on any step, checkpoints included, and enter your own:
  - **paths** into the test's actors (`pc1.system.attributes.ac.value`, `pc1.statuses`, `pc1.items.shield.uses.spent`), or into the step's own record (`step.rolls.0.total`, `step.answer.button`, `step.text` for chat). Path fields autocomplete from the setup, the live actors when the setup is built, and everything the recording saw change.
  - **anything else**, read when the test runs (the path field completes these too):
    - `screen:<Window> <css selector>`: the text of the matching elements of an open window, one per line. `screen:SuiteApp .dxmt-folder .dxmt-name` contains `My folder`. No need to know the selector: click the crosshair next to the path, then click the element in its window (Escape cancels). The path then matches that kind of element in every row, and the check becomes "contains" the text it shows now; trim that text to the part you mean.
    - `doc:<Type>[name=…].<path>`: any world document (Folder, JournalEntry, Item, Scene, ChatMessage…), found by a field. `doc:Folder[name=Notes]` exists.
    - `setting:<module>.<key>.<path>` and `api:<module>.<path>`: a setting's value, a module API value.
    - `js:<expression>`: a JavaScript expression (`await` allowed) that sees `game`, `actors` (alias → actor) and `step`.
  - **checks:** = ≠ > ≥ < ≤, contains and doesn't contain (lists, text), matches (a regular expression), exists, absent, changed (differs from what it was at the last checkpoint before the step: for a summon's square `scene.others.<name>`, which isn't the same from run to run).
  
  Each expected value shows ✓ or ✗ for what the recording saw at that step, or ? when the recording never saw that value change (and for the outside paths above); the run will check it then.
- **Editing steps:** after recording (or without recording at all), the Steps list lets you:
  - **edit** a step (✎): its actor, item and activity (picked from the actor's items), targets, spell slot, roll type and skill / ability, token position, condition, the values a "Change values" step sets (paths autocomplete), a dialog's button, a chat message's speaker;
  - **move** it up or down (↑ ↓) and **remove** it (✕);
  - **add** a step at the end: use an item or spell, roll, target, move a token, change values, condition on / off, remove an item, click a button in a window, answer a dialog, chat message appears, checkpoint, or **wait** (a pause in milliseconds).
  
  A new roll gets one d20 showing 10 (or random dice for damage); use **+ die** to add dice with set results, and empty a die's box to remove it.
- **Optimise:** the ✨ button above the steps proposes clean-ups and lets you tick which to apply:
  - **fold** roll and usage dialogs into their step (the replay never opens them; attack mode and critical move onto the roll);
  - **merge** consecutive "Change values" steps on the same actor;
  - **drop** steps that change nothing (repeated targeting, a token moved twice, unlabelled empty checkpoints, zero waits);
  - **remove setup** no step uses (never ticked for you: an actor can matter just by being there);
  - **add expected values** from what the recording saw change (HP, AC, slots, conditions and uses are ticked).
  
  Checks on a removed step move to the step before it. **Undo** puts the test back until you save.
- **Steering rolls:** a recorded roll step shows its dice as boxes. Change them to decide what the replay rolls, for example a 2 on the d20 to force a miss. You can also switch normal / advantage / disadvantage (a second d20 appears; the dropped one is greyed), switch Critical on a damage roll (the dice double), or tick **Random** to roll real dice there. After an edit, the step's own expected values show "?" until the run decides them.
- **Running tests:** ▶ on a test, on a folder (everything in it) or at the top of the window (every test). The editor's **Run** runs its version, saved or not. A run:
  1. builds the setup;
  2. replays each action, with every die showing what it showed in the recording, and dnd5e rolls and activities taking the answers their dialogs got (advantage, attack mode, critical, spell slot) without opening the dialogs. A module's own prompts are answered with the recorded button and form values, and a dialog the recording never saw is closed and noted (a usage dialog a module opens by itself is submitted, and a roll dialog is rolled the way the next roll step was, or with the button the module marked `dxcs-suggested`). Summoned creatures are placed one square apart next to the summoner without the mouse, and a summon or transform by CR takes the first creature dnd5e's Compendium Browser lists; actors a summon imports are deleted on teardown;
  3. waits for each step to settle, then checks that step's expected values;
  4. tears everything down.

  Runs skip Dice So Nice's animations, so they're fast.

  **When a step fails, the run stops right there** (the default) and leaves everything as it was at that moment: the actors, tokens on the test scene (shown) and the chat (the sidebar switches to it). The results window says where it stopped, links the test's actors, marks the remaining steps "not run" and offers **Tear down** for when you're done. A folder run stops there too.
  
  The results window shows each test and step as ✓, ✗, error or skipped (configuration dialogs the replay answered directly), each failed check as "expected · got", and how long each step took. The last result shows as a badge next to each test. Replayed roll types: attack, damage, skill, tool, ability check, saving throw, concentration, death save.
- **Show data (JSON):** right-click an actor in the Actors directory, or open the ⋮ menu in an actor sheet's header, and pick **Show data (JSON)** (GM only). A window shows the actor as formatted JSON, following it live. Views: everything, values (derived ones included), stored values, flags, effects, items. Type a path (with completion) to narrow it to one part, and copy what's shown.
- **A suite per module:** a module's tests live in `modules/<module-id>/tests/dxmt-suite.json`, saved on every change. The file is written with sorted keys, so a git diff only shows real changes. If the file changed since the window loaded it (another GM, or a `git pull`), the save is refused and the newest version is loaded instead.

## Settings

GM only:
- **Stop at the first failure** (on): stop at a failed step and leave everything as it is then. Turn it off to run every step, always tear down, and carry on through a folder.

Hidden: the last picked module is kept per browser (`dxcufgbs-module-tester.targetModule`), The setup that's in the world now (`dxcufgbs-module-tester.run`) and the last result of every test (`dxcufgbs-module-tester.results`) are world settings.

## API / integration

```js
const api = game.modules.get("dxcufgbs-module-tester").api;
api.open();                                                // the suite window (GM only)
const suite = await api.loadSuite("dxcufgbs-quest-log");   // {schema, module, revision, folders, tests}
await api.saveSuite("dxcufgbs-quest-log", suite);          // GM only; returns the saved copy (revision + 1)
api.openTest("dxcufgbs-quest-log", testId);                // a test in the editor (GM only)
const aliases = await api.buildSetup(test, "dxcufgbs-quest-log"); // {pc1: uuid, "pc1.shield": uuid, "pc1.token": uuid}
api.currentRun();                                          // the setup in the world now, or null
await api.teardown();                                      // delete everything it made
const result = await api.runTest(test, "dxcufgbs-quest-log");   // {status: "pass"|"fail"|"error", steps: […]}
await api.runTest(test, "dxcufgbs-quest-log", { keep: true }); // leaves the setup in the world (result.kept) until teardown()
const results = await api.runTests(suite.tests, "dxcufgbs-quest-log");
api.lastResults("dxcufgbs-quest-log");                     // {[testId]: {status, at, duration, failed}}
api.showData(actor);                                       // the JSON window for an actor (GM only)
```

To run a whole suite from a macro or a browser-automation script: `const api = game.modules.get("dxcufgbs-module-tester").api; const s = await api.loadSuite(id); (await api.runTests(s.tests, id)).every(r => r.status === "pass")`.

Suite file shape: `folders` are `{id, name, parent}` and `tests` are `{id, name, folder, setup, steps, expect}`. A `parent` or `folder` of `null` means the top level. A folder export is `{kind: "dxmt-folder", schema, folders, tests}`. A test's `setup.fixtures` holds one entry per actor: `{alias, type, name, source, overrides, items, spellSlots, effects, token}`. `source` is `{kind: "blank"}`, `{kind: "uuid", uuid, label}` or `{kind: "data", data, label}`. A test's `steps` are `{id, kind, op, …, changes}`. `kind` is `action`, `observation` or `checkpoint`, and `changes` is `{path: {from, to}}`. Each `op` is described at the top of `scripts/step-rules.js`. A test's `expect` is `{[stepId]: [{path, op, value}]}`, with `op` one of `eq ne gt gte lt lte contains excludes matches exists absent changed` (`changed` ignores `value`: the path's value differs from the last checkpoint before the step). An update step `{op: "update", actor, item?, token?, values}` changes the actor, one of its items, or with `token: true` its placed token; `"@alias:<alias>"` in `values` becomes that alias's uuid and `"@alias:<alias>.id"` its document id (`{op: "update", actor: "pc1", token: true, values: {"flags.my-module.mountedOn": "@alias:pc2.token.id"}}`). The watched state (`snapshotRun`) is `{<alias>: {system, statuses, effects, items, token: {x, y}}, scene: {tokens, others?: {<slug of name>: {x, y}}}}`; an item's activities appear only when they have uses of their own, as `activities.<id>.uses: {spent, max, value}`.

Hooks fired by the module:
- `dxmtRunChanged(run|null)` after a build or teardown
- `dxmtSuiteChanged(moduleId)` after a test is saved
- `dxmtRecordingChanged(recording|null)` while recording
- `dxmtTestRunChanged(run|null)` when a test run starts or ends
- `dxmtTestProgress(run, result)` after each replayed step
- `dxmtResultsChanged(moduleId)` after a run's results are stored

## Compatibility notes

- The replay puts its recorded dice in through Foundry's dice fulfillment, as the default method during a run. A method you picked for a die in **Configure Dice** still wins for that die, so leave dice on the default for tests.
- Modules that change workflows (midi-qol, automated reactions) are replayed as they are. Record and run with the same modules active.

## Compatibility

Saving needs a GM with permission to upload files.
