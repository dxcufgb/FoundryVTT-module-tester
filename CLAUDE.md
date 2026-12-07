# Dxcufgb's Module Tester

FoundryVTT v13 module (id `dxcufgbs-module-tester`), system-agnostic core with a dnd5e adapter (planned). No build
step, no npm dependencies. The full design is in `PLAN.md`; milestones M0–M7 there.

Repo `dxcufgb/FoundryVTT-module-tester` (not created yet). **Local git only until the proof of concept (M5) passes.**
Each milestone goes on a local `feature/<name>` branch. When the user has tested it, it's squash-merged into local
`main`. To create the repo, check out `main` with every feature branch merged, then run `setupAndUploadGitRepo
https://github.com/dxcufgb/FoundryVTT-module-tester`. The script runs `git branch -M main` on the *current* branch
and pushes it, so running it from a feature branch would replace main. After that, `main` is protected and work
goes through pull requests.
CI (`.github/workflows/ci.yml`, job "Check module") calls `dxcufgb/foundry-module-ci`; `.github/foundry-module.json`
runs `node tests/run-node.mjs` as the lint step and lists what goes into `module.zip` (`tests/`, `PLAN.md` and
`CLAUDE.md` stay out). Release: Actions → "Release module" with the version; `CHANGELOG.md` needs a section for it.

The working copy is `G:\Workspace\FoundryModules\dxcufgbs-module-tester`, linked into Foundry by a junction at
`%LOCALAPPDATA%\FoundryVTT\Data\modules\dxcufgbs-module-tester`, like the other modules.

## Layout
- `scripts/main.js` – registers the client setting `targetModule`, the sidebar tab-bar button (inserted on
  `renderSidebar` into `#sidebar-tabs`, before the `<li>` holding `button.collapse`; GM only), and `api`
  (`open`, `loadSuite`, `saveSuite`); its header documents the API.
- `scripts/suite.js` – pure rules: the file (`emptySuite`, `serializeSuite`, `isStale`, `suiteDir`) and the tree
  (`buildTree`, `addFolder`, `addTest`, `rename`, `move`, `remove`, `exportFolder`, `importFolder`). Every tree edit
  returns a new suite. No Foundry globals.
- `scripts/store.js` – reads the suite file with `fetch` (no-store) and writes it with `FilePicker.upload("data", …)`.
- `scripts/fixture-rules.js` – pure setup rules: the fixture shape (header comment), aliases, `parseValue` /
  `formatValue`, `cleanDocData`, `fixtureCreateData`, `itemCreateData`, `slotChanges`, `setupProblems`, `replaceTest`.
  `DND5E_QUICK` lists the editor's common-value boxes; each box is only an override on its `path` (plus `with`),
  and those overrides are hidden from the free-form list. Speeds are formula fields, so they're stored as text.
  `DND5E_DEFAULTS` fills the boxes of a blank actor made with Add PC / Add NPC (`applyQuickDefaults`); dropping an
  actor onto a fixture runs `stripQuickDefaults`, which clears only boxes still holding their default.
- `scripts/paths.js` – pure path completion (`flattenPaths`, `completePath`, `valueHint`), for every path field
  (overrides now, expectations in M4). The editor feeds it the data plus a skeleton of the system schema (fields
  without a default, like dnd5e speeds, are missing from `toObject()`) and `flags.<id>` for active modules, and
  fills one shared `<datalist>` per window on every keystroke.
- `scripts/fixtures.js` – `buildSetup` / `teardown` / `currentRun`. The world setting `run` lists every created
  document's uuid, written as each one is made; teardown deletes newest first and views `previousScene` again.
- `scripts/optimiser.js` – pure optimiser: `proposeOptimisations(test)` → `{id, pass, text, checked, apply}` for
  the passes fold (config dialogs → `roll.attackMode` / `roll.critical`), merge (consecutive updates), noop
  (targeting compared with the last targeting step that stays; unlabelled empty checkpoints), prune (never
  pre-ticked) and suggest (from recorded `changes`; `IMPORTANT` paths pre-ticked, `NOISE` paths skipped).
  `applyOptimisations` works on a copy, by step id; a removed step's checks move to the step before it. The
  editor keeps the version before (`beforeOptimise`) for Undo until Save.
- `scripts/step-forms.js` – pure rules for hand-made steps: `ADDABLE`, `FIELDS` (per op: key + input type; the
  editor's form is generic over it), `fieldsFor`, `newStep`, `setStepField` (a roll-type change resets the roll's
  fields and dice), `toggleInList`, `moveStep`, `addDie` / `removeDie`, item refs as select values
  (`alias:<a>` / `id:<id>:<name>`).
- `scripts/step-rules.js` – pure step rules: roll steering (`setDieResult`, `setAdvantage`, `setCritical`,
  `D20_TYPES`; an edit clears the recorded total; `step.random` makes `diceQueue` empty; `step.critical`
  overrides the recorded damage dialog answer), the step shapes (header comment), `plainData` (JSON-safe copy of live
  DataModels, derived values included), `snapshotDiff`, `reverseAliases`, `rollRecord`, `cleanChanges`, `describeStep`.
- `scripts/expect-rules.js` – pure expected-value rules: `OPS`, `checkValue` (numbers compare as numbers, so "16"
  equals 16; a broken regex fails, never throws), `getPath` (numeric segments index arrays), `recordedValue` (the
  latest recorded change up to a step, or the step's own record for `step.…`), `toggleExpectation`,
  `pruneExpectations`. M5's runner checks with the same `checkValue` against `snapshotRun`. Paths outside the actors
  (`EXTERNAL_ROOTS`: `screen:`, `doc:`, `setting:`, `api:`, `js:`) are parsed by `parseExternal`, never "recorded"
  (the editor shows ?), and read live by `scripts/world-checks.js` (`externalValue(s)`, completion via
  `externalEntries`) after a step settles; `checkStep` takes them as its 4th argument. Screen values are the matching
  elements' text joined by newlines, so `contains` / `excludes` (doesn't contain) find a name among them.
  `screenSelector(chain)` turns a picked element into a selector (its stable classes under its nearest classed
  ancestor; state and icon classes dropped).
- `scripts/ui.js` – `pickElement()` (the editor's crosshair: capture-phase listeners on `window`, so the picked click
  reaches neither the window nor the recorder) → `{path, text}`. Click steps `{op: "click", app, action, rowId, rowLabel, label}`: `clickTarget` (what the
  recorder's capture-phase document click listener records: data-action buttons of non-sheet, non-dialog windows,
  not headers, not TestEditor / RecorderBar / ResultsApp / DataViewer) and `findClickTarget` (replay: the window by
  class name, the button by action, the row by data-id, then by label, since things a test creates get new ids).
- `scripts/recorder.js` – `snapshotRun(run)`: the watched state, keyed by alias; expected-value paths point into
  it (shared by the recorder, the editor's suggestions and M5's runner). `Recording`: hooks → steps. Bursts close after `SETTLE` ms with no events and no tracked
  dialog open; then fixture actors are snapshotted and the diff goes on the burst's last step. dnd5e sources:
  `dnd5e.preUseActivity` opens a use step, `dnd5e.postUseActivity` fills its final `usage`;
  `dnd5e.postRollConfiguration` (fires for every BasicRoll, `config.hookNames[0]` is the roll type) gives the Roll
  objects, whose dice are read when the burst closes (they're evaluated by then; a combat-suite attack posts no chat).
  Dialogs: any app whose class chain matches DialogV2 / Dialog5e / …Dialog / …Prompt; the answer is the clicked
  `data-action` (header actions ignored) plus the form's values. Updates, item and effect changes are actions only
  outside an activity/roll burst (`inAction`). Chat messages, templates and combats go into the run via `trackInRun`.
- `scripts/run-rules.js` – pure runner rules: `diceQueue`, `takeResult`, `advantageConfig`, `CONFIG_DIALOG`,
  `chatMatches`, `checkStep`, `stepStatus`, `testStatus`, `testsInFolder`.
- `scripts/runner.js` – `TestRun`: build → install → steps → uninstall → teardown (unless the run stopped at a
  failure, see `pauseOnFailure` below) → `results` setting. During a run `game.dice3d.messageHookDisabled` is set
  (no Dice So Nice animations) and restored after. Dice: a non-interactive `dxmt` fulfillment method is `defaultMethod` during
  a run (DiceTerm calls `diceConfiguration[die] || defaultMethod`; a handler returning undefined leaves the die
  random). A use step pre-queues the dice of the roll steps after it, and a roll the action made by itself is
  claimed by the matching roll step instead of rolled again. While recording, a `dxmtRecord` fulfillment method is the default: it rolls each die (`term.randomFace()`, so a pinned `randomUniform` still works) and logs it on the latest use step (`dice`); a replayed use step with `dice` queues exactly those. A use step's recorded `templates` are placed by swapping dnd5e's `AbilityTemplate#drawPreview` for the duration of the use (`placingTemplates`). Uses and rolls replay with `configure: false`
  (`subsequentActions: false` on uses); the dialog step before a roll supplies attack mode / critical. Other dialogs
  are answered at render from the next matching dialog step; unrecorded ones are closed and noted. Each step
  settles (no watched hook for `SETTLE` ms) before its expectations are checked against `snapshotRun`.
  With `pauseOnFailure` (default on) the first fail/error step ends the run: later steps become `notrun`, nothing
  is torn down, the test scene is viewed and the sidebar shows chat; `result.paused = {stepIndex}`; `runTests`
  stops there.
  A step that times out (`STEP_TIMEOUT`) keeps running in the background, so at the timeout `abortPatches()` undoes
  every wrapper patch still registered in `patches` (each wrapper registers its undo and removes it when it ends) and
  the windows opened during the step are closed (`#closeOpenedSince`). `install` tracks every `createActor` in the run.
- `scripts/apps/results-app.js` – the results window (live progress via `dxmtTestProgress`); while a stopped run's
  setup is in the world it shows where it stopped, links the actors and offers Tear down.
- `scripts/apps/data-viewer.js` – "Show data (JSON)" for an actor (GM only), from `getActorContextOptions` and
  `getHeaderControlsActorSheetV2` (both dnd5e sheets are ActorSheetV2). Views from `plainData` (derived values
  included) or `_source`; path narrowing with the shared completion; follows the actor through document hooks.
- `scripts/apps/recorder-bar.js` – the recording bar; closing it stops the recording; steps go to the open editor's
  `appendSteps`, or straight into the suite file.
- `scripts/apps/test-editor.js` – the test editor (one window per test id). Edits a working copy; Save writes it into
  the freshest suite (refused if that test changed on disk since it was opened); Build uses the working copy.
- `scripts/util.js` – `MODULE_ID`, `t()`, `escapeHTML`, `isResponsibleGM`.
- `scripts/apps/suite-app.js` – the suite window: module picker, the tree as flat rows indented by `--depth`,
  native HTML drag and drop, every change saved at once via `#change` (on a refused save it reloads the file).
- `templates/suite.hbs`, `templates/editor.hbs`, `templates/recorder.hbs`, `templates/results.hbs`,
  `styles/module-tester.css`.
- Custom hooks: `dxmtRunChanged(run|null)` after a build or teardown; `dxmtSuiteChanged(moduleId)` after a save;
  `dxmtRecordingChanged(recording|null)` on every recorded step, pause/resume and start/stop.
- `tests/run-node.mjs` – asserts the pure rules in Node.
- `tests/dxmt-suite.json` – this module's own test suite, made with the module itself ("M2 acceptance": a Goblin
  attacks, the PC casts Shield; replay it to check recording and running still work). Edit it through the suite
  window, not by hand.
- `lang/en.json` – keys under `DXMT`.

## v13 notes
- ApplicationV2 runs `_prepareContext` *before* `_preFirstRender`, so the suite window's first load runs at the top
  of `_prepareContext` behind `#started`.
- Action names are prefixed `dxmt…`: ApplicationV2 handles `tab`, `close`, `minimize` and similar names itself.
- The window's root element survives re-renders (only the part is replaced): listeners on `this.element` go in
  `_onFirstRender`, never `_onRender`, or they pile up. A part template renders exactly one root element.
- An edit to `module.json` (such as `styles`) only takes effect after a Foundry server restart, not a page reload.

## Invariants
- A tested module's suite is one file, `modules/<id>/tests/dxmt-suite.json`. Clients can upload but not delete or
  rename files, so it stays one file per module (no per-test files that would leave orphans).
- The file is written by `serializeSuite` only: sorted keys, two-space indent, trailing newline.
- Every save re-reads the file and refuses when its `revision` moved (`isStale`); a save writes revision + 1.
- Run results never go into the suite file, so running tests doesn't dirty the tested module's repo.
- Expected values are checked when the step and everything it set off have settled, so a value expected on the
  first step of a burst already sees that burst's results.
- `test.expect` is keyed by step id; removing steps prunes it (`pruneExpectations`). Expected values edit in place
  (`#refreshExpectRow`), so typing never re-renders; only a check-type change or a tick re-renders.
- Tests name documents by fixture alias (`pc1`, `npc1`, `pc1.shield`, `pc1.token`), never by document id.
- Compendium sources are referenced by uuid and read on every run; world sources are copied (through `cleanDocData`)
  into the test, so a test never depends on world documents.
- One setup in the world at a time. Every document a build makes goes into `run.created` the moment it exists.
  `trackInRun` writes are queued one at a time, so documents made together don't overwrite each other's entry.
- A step's `changes` is ALWAYS the recorded burst diff (`{path: {from, to}}`). Step payloads never use that name: an
  update step's values are `values` (it was `changes` once, and the burst diff overwrote it).
- The runner hands Foundry copies (`structuredClone`) of step data: `update()` and `use()` mutate what they get.
- Steps name items by alias when they have one, else `{id, name}` (embedded ids survive actor creation, so items that
  came with a source actor keep their id from run to run). Token steps use the actor alias, without `.token`.
- Dice in steps are recorded results; M5's replay feeds them back. When pinning dice in live tests,
  `CONFIG.Dice.randomUniform` is inverted (0.06 rolls 19 on a d20); always restore it.
- dnd5e spell slots: value goes to `system.spells.<key>.value`, maximum to `.override`; applied after items, since
  class items change the computed maximum. A character's level comes from class items (`system.levels`).
- The suite file shape and the `api` names never change once released (bump `schema` and migrate instead).
