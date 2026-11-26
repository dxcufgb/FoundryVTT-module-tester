# Dxcufgb's Module Tester: plan (draft for approval)

**Module id:** `dxcufgbs-module-tester` · **Repo:** `dxcufgb/FoundryVTT-module-tester` · **Lang prefix:** `DXMT`
**Foundry VTT:** v13 · **System:** a system-agnostic core plus a dnd5e 5.x adapter
**Location:** built in `G:\Workspace\FoundryModules\dxcufgbs-module-tester`, with a junction from `%LOCALAPPDATA%\FoundryVTT\Data\modules\dxcufgbs-module-tester`, the same way the other modules are linked

Record a test in a live world, clean it up, set expected values at each step, file it in a folder tree, and run it again whenever you like, one test or a whole folder. Each run builds its own actors, so a test never depends on what's already in the world.

Nothing like this exists yet. A search found Quench (tests written in code, built on Mocha and Chai) and Battle Replay (a combat replay, not a test tool). No record-and-replay tester turned up, so we build one and use Quench where it fits.

---

## 1. Core ideas

1. **Record meaning, not clicks.** The recorder listens to hooks ("pc1 used *Fire Bolt* on npc1", "the attack roll was 17", "the dialog was answered with *Advantage*"). It doesn't record mouse positions. A replay calls the same APIs, so a moved button or a restyled sheet doesn't break a test.
2. **Aliases, never ids.** Every document in a test is named by a fixture alias (`pc1`, `npc1`, `pc1.item:fire-bolt`). Each run creates fresh actors with new ids, and the aliases map onto them.
3. **Actions vs observations.** Each recorded event is either an **action** (the runner carries it out: use an activity, roll, move, answer a dialog, edit a document) or an **observation** (something that happened as a result: a chat message, an HP change, a dialog opening). The runner replays actions. Observations are what you set expectations on.
4. **Rolls are inputs.** Every die result is recorded. On replay, the recorded results are used by default, so the run is deterministic. Per roll you can choose *recorded*, *fixed value* or *random*.
5. **A test is just data.** A test is one JSON document (setup, steps, expectations). It can be exported, diffed and kept in git.

---

## 2. Data model

```jsonc
{
  "schema": 1,
  "id": "…", "name": "Shield blocks a hit", "folder": "Spells/Reactions",
  "setup": {
    "scene": { "create": true, "grid": 5 },          // optional throwaway scene
    "fixtures": [
      { "alias": "pc1", "type": "character",
        "from": "Compendium.dnd5e.heroes.Actor.…",  // or null for blank, or "capture" from a world actor
        "overrides": { "system.abilities.dex.value": 16, "system.details.level": 5 },
        "items": [
          { "alias": "shield", "from": "Compendium.dnd5e.spells.Item.…" },
          { "alias": "longsword", "from": "…", "overrides": { "system.equipped": true } }
        ],
        "spellSlots": { "spell1": { "value": 2, "max": 4 }, "spell3": { "value": 0, "max": 2 } },
        "effects": [], "token": { "x": 2, "y": 2 } },  // grid units
      { "alias": "npc1", "type": "npc", "from": "Compendium.dnd5e.monsters.Actor.…", "token": { "x": 3, "y": 2 } }
    ]
  },
  "steps": [
    { "id": "s1", "kind": "action", "op": "target", "actor": "npc1", "targets": ["pc1"] },
    { "id": "s2", "kind": "action", "op": "useActivity", "actor": "npc1", "item": "scimitar", "activity": "attack",
      "usage": { "subsequentActions": false },
      "rolls": [{ "formula": "1d20+4", "dice": [15], "mode": "recorded" }] },
    { "id": "s3", "kind": "observation", "op": "dialog", "app": "ReactionPrompt", "title": "…",
      "answer": { "button": "shield" } },             // replay: auto-answered
    { "id": "s4", "kind": "observation", "op": "chat", "match": { "flavor": "Scimitar - Attack Roll" } }
  ],
  "expect": {                                          // the state after a step, keyed by step id
    "s4": [
      { "path": "pc1.system.attributes.ac.value", "op": "eq", "value": 18 },
      { "path": "pc1.system.spells.spell1.value", "op": "eq", "value": 1 },
      { "path": "chat[-1].content", "op": "contains", "value": "Miss" }
    ]
  }
}
```

Assertion ops: `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `contains`, `matches` (regex), `exists`, `absent`, `count`. Paths start with an alias, or with `chat[n]`, `dialogs[n]`, `combat` or `scene`.

---

## 3. Parts (files)

| File | Job |
|---|---|
| `scripts/main.js` | Settings, hooks, `mod.api`, Quench bridge registration |
| `scripts/util.js` | `MODULE_ID`, `t()`, `escapeHTML`, `isResponsibleGM`, `getPath`/`setPath` |
| `scripts/store.js` | Target module picker state; load and save `modules/<id>/tests/dxmt-suite.json`; stale-check; folder import/export |
| `scripts/fixtures.js` | Build fixtures (actor, items, slots, effects, token), track created docs, tear down |
| `scripts/recorder.js` | Hook listeners that turn events into steps; per-step snapshot diffs |
| `scripts/adapters/core.js` | System-agnostic actions and observations: document CRUD, chat, dialogs, targeting, movement, combat |
| `scripts/adapters/dnd5e.js` | Activity use, ability/skill/save/attack/damage rolls, spell slots, rests |
| `scripts/dice.js` | Roll capture and injection |
| `scripts/runner.js` | Setup → steps → settle → snapshot → assert → teardown; results |
| `scripts/optimiser.js` | Clean-up passes over a recorded test (§7) |
| `scripts/assert.js` | Evaluate expectations, build diffs |
| `scripts/quench.js` | Quench import/bridge (§8) |
| `scripts/apps/suite.js` | Suite browser: folder tree, run buttons, pass/fail badges |
| `scripts/apps/editor.js` | Test editor: Setup tab, Steps tab with snapshot tree and expectation picker |
| `scripts/apps/recorder-hud.js` | Small floating bar while recording: ⏺ / ⏸ / ⏹, step count, "add checkpoint" |
| `scripts/apps/results.js` | Run report: per step ✓/✗, expected vs actual |
| `templates/*.hbs`, `styles/module-tester.css`, `lang/en.json` | |

UI entry point: a scene-control button ("Module Tester") for GMs, plus `mod.api.open()`.

---

## 4. Storage and the folder tree

**Tests belong to the module they test.** The suite app opens with a **target module** picker, which lists the active modules (default: the last one used). Every test for that module is saved *inside that module's folder*:

```
modules/<target-module>/tests/dxmt-suite.json
```

- Your modules are junctions into `G:\workspace\FoundryModules\<module>`, so the file lands in that module's git repo and gets committed, reviewed and versioned with the code it tests.
- **One file per module** holds the folder tree and every test (`{ schema, module, folders: [...], tests: [...] }`), pretty-printed with stable key order so git diffs stay readable. One file is deliberate: Foundry clients can upload files but can't delete or rename them, so per-test files would leave orphans every time a test is moved or deleted. *ponytail: one file per module; split per folder if a suite grows past a few MB.*
- **Writing:** `FilePicker.upload("data", "modules/<id>/tests", file)` after creating the directory. Quench writes its snapshots the same way. Reading uses `fetch(\`modules/<id>/tests/dxmt-suite.json\`, { cache: "no-store" })`. Needs a GM with file-upload permission.
- **Spike done (2026-11-26, v13 + dnd5e 5.2.5):** a GM upload into `modules/<id>/tests/` works through the junction and lands in the module's G: repo. A second save with the folder already there works, and a stale save is refused. No fallback path needed.
- The folder tree is edited in the suite app (create, rename, drag tests and folders). Each change rewrites the file. Before saving, the app re-reads the file and refuses to save if it changed since it was loaded, so a second GM or a `git pull` isn't silently overwritten.
- **Last results** are *not* stored in the suite file, so a test run doesn't dirty the repo. They go in a world setting keyed by module + test id.
- Export/import of a single folder as JSON, for sharing tests between modules.

---

## 5. Setup (fixtures)

- **Sources:** a compendium UUID, a blank actor of a given type, or **"Capture from world"**, which serializes a selected actor (`toObject()`, ids stripped) into the fixture. Capture is the fastest way to say "start with this character."
- **Overrides:** dot-path edits applied after creation (abilities, HP, level, AC, conditions).
- **Items:** drag in from compendiums or the sidebar. Each item gets an alias and optional overrides (equipped, prepared, uses).
- **Spell slots:** a grid of levels 1–9 plus pact slots, each with value and max. Written as `system.spells.spellN.value/override`.
- **Effects/conditions:** a list of status ids or effect data.
- **Token:** optional position on a throwaway test scene (needed for range, templates, auras and opportunity attacks).
- **Teardown:** the runner records the id of every document created during the run (fixtures plus anything the module under test makes: chat, effects, templates, combats). It deletes them afterwards, and the "keep on failure" setting skips the delete so you can inspect. Test actors live in a "Module Tester (run)" folder.

---

## 6. Recording

The GM presses ⏺ in the HUD after setup has built the fixtures. Recording can also start from the current world state, in which case the editor offers to turn the involved actors into fixtures.

Captured:
| Event | Source (v13 / dnd5e) | Step |
|---|---|---|
| Activity use | `dnd5e.preUseActivity` / `postUseActivity` | action `useActivity` with the usage config |
| Rolls | `Roll#evaluate` wrapper + dnd5e `postRoll*` hooks | dice results attached to the step that made them |
| Targeting | `targetToken` | action `target` |
| Movement | `updateToken` (x/y from `_source`, not the animated value) | action `move` |
| Sheet edits | `updateActor`/`updateItem` by this user, outside an activity | action `update` (dot-path diff) |
| Item add/remove | `createItem`/`deleteItem` | action |
| Dialogs | `renderApplicationV2` / `renderDialogV2` + the clicked button and form values | observation, plus its recorded answer |
| Chat | `createChatMessage` | observation |
| Effects, combat, turns | `createActiveEffect`, `combatTurn`/`combatRound`, … | action or observation |
| Checkpoint | HUD button | an empty step to hang expectations on |

After each step settles (no document hook for about 200 ms and every roll resolved), the recorder stores a **snapshot diff** of the watched state: the fixture actors with their items and effects, new chat messages, open dialogs and the combat. The editor shows these diffs, so "set an expected value" is a tick next to a value that actually changed.

---

## 7. Optimise

These passes run over a recorded test. Each one shows a preview, and the user accepts or rejects it.
1. **Fold consequences.** A `chat`/`update` event that came from an action step becomes an observation under that action, not its own step to replay.
2. **Merge edits.** Consecutive `update`s on the same document merge into one, keeping the last value per path.
3. **Drop no-ops.** Steps whose snapshot diff is empty: re-renders, dialogs opened then cancelled, targeting set and unset.
4. **Prune setup.** Items or fixtures that no step touches get flagged for removal.
5. **Suggest expectations.** Values that changed get proposed as assertions, never added silently.
6. **Loosen brittle checks.** Ids, timestamps and HTML content get suggested as `contains`/`matches` instead of `eq`.

The original recording is kept, so the optimiser can be undone.

**Speed up runs** (run-time options, on by default):
- Dice So Nice's 3D dice are off during a run (the roll results are injected anyway).
- Token moves use `animate: false`.
- Settling is adaptive: a step ends as soon as no document hooks have fired for the settle window, so there's no fixed wait.
- Sheets opened by steps aren't rendered unless the step needs them.
- The results view shows each step's duration, so slow steps stand out.

---

## 8. Running

Per test:
1. Build the fixtures (and the scene), and map aliases to the new ids.
2. Install roll injection (see below) and the dialog auto-answerer.
3. For each step: carry it out (an action) or wait for it (an observation, with a timeout), let it settle, take a snapshot and evaluate that step's expectations.
4. Tear down, write `lastRun`, show the results.

- **Roll injection:** register a v13 dice **fulfillment method** (`CONFIG.Dice.fulfillment`) that serves recorded or fixed results per die term, in order. The fallback is pinning `CONFIG.Dice.randomUniform`; note that a uniform near 0 rolls high. *Verify the fulfillment API live before building on it.*
- **Dialogs:** a `renderApplicationV2` listener matches open dialogs to the step's recorded dialog (class + title) and fills in the recorded answer. An unexpected dialog fails the step and is closed.
- **dnd5e activity replay:** `activity.use(usage, { configure: false }, …)` with `subsequentActions: false` where the recording shows the follow-up rolls as separate steps, so no stray roll dialogs are left hanging. Template placement is patched to the recorded point.
- **Run a folder:** runs one test after another and stops on the first error only if that setting is on. A summary shows N passed / M failed.
- **API:** `mod.api.run(testIdOrPath)`, `runFolder(path)`, `record()`, `stop()`, `exportSuite()`, `importSuite(json)`, so tests can be run from a macro or a CI script that drives the browser.

---

## 9. Quench import

Quench tests are Mocha code (`describe`/`it` with chai). They can't be turned into recorded steps, so "import" means bringing them into the suite and running them from it:
- **Import:** if Quench is active, list its registered batches (`quench.tests`). The user picks some, and each becomes a **Quench-linked test** in the tree (type `quench`, key = batch key).
- **Run:** a linked test calls `quench.runBatches([key], { json: true })` and listens for the `quenchReports` hook (`{ json }`). Checked against the local Quench 0.10.0: both exist. The Mocha report (per `it`: pass/fail/error message) is mapped into our results view.
- Quench batches only exist while the module that registers them is active. A linked test whose batch is missing shows as "skipped: batch not registered".
- **Bridge the other way (cheap, optional):** register our suite as Quench batches so recorded tests also show up in Quench's own UI.
- Quench stays an **optional** dependency (`relationships.recommends`).

---

## 10. Settings (all world scope, GM-only, hidden from players)

- Keep test documents after a failing run (default off)
- Stop a folder run on the first failure (default off)
- Settle time in ms (default 200) and step timeout (default 10 s)
- Default roll mode on replay: recorded / random (default recorded)

---

## 11. Edge cases

- **No GM online:** recording and running are GM-only. Players never see the module.
- **Other modules that change workflows** (midi-qol, automated reactions): the recording captures what *they* do as observations. Replay only works if the same modules are active, so the test stores the active module list with versions and warns on a mismatch.
- **A compendium item that changes or goes missing:** the fixture fails with a clear message. "Capture" fixtures embed the full data, so they don't depend on compendiums.
- **Player-side behaviour** (a player using an item, a GM relay): out of scope for v1. A later option is a second client that joins as a player and runs player steps.
- **Async effects after a step** (delayed hooks, animations): the settle window handles it, and the per-step timeout can be overridden.
- **Reload during a run:** the run is abandoned. Next load, a "clean up orphaned test docs" prompt deletes anything in the run folder.

---

## 12. Milestones and acceptance checks

| # | Milestone | Done when |
|---|---|---|
| M0 | Scaffold, junction, upload spike | The module loads with no console errors, and a test file uploads into `modules/<target>/tests/` (or the fallback is chosen) |
| M1 | Target-module picker, suite file, tree UI | Pick a module, then create, rename and move a test and a folder; the JSON in the module's repo matches; a stale-file save is refused |
| M2 | Fixtures | A test with 1 PC (level 5, Shield, 2/4 L1 slots) and 1 NPC builds them exactly, and teardown leaves the world as it was |
| M3 | Recorder | Recording "NPC attacks PC, PC casts Shield" yields target, useActivity, roll, dialog and chat steps with snapshot diffs |
| M4 | Editor | Tick 3 values on a step and they save as expectations; edit an operator and a value |
| M5 | Runner | The M3 test replays with recorded dice and passes. Changing one expected value fails exactly that step, with the right diff |
| M6 | Optimiser | Each pass previews, applies and undoes. The M3 recording shrinks without changing the run result |
| M7 | Quench | A registered sample batch imports, runs from the tree, and its `it` results show per row |

Testing: a headless Node mock only for pure logic (the assert engine, the optimiser, path utilities). Everything touching Foundry or dnd5e gets checked live in the dev world, because mocks encode our own assumptions. Every hook payload shape gets logged once live before code depends on it.
