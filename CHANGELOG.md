# Changelog

## 0.1.0
- First version: each tested module's suite is saved in its own folder (`tests/dxmt-suite.json`), with `api.loadSuite` and `api.saveSuite`.
- The suite window (the vial button in the sidebar's tab bar, or `api.open()`): pick the module you're testing, then organise its tests in a folder tree. Add, rename, delete, drag to move, fold folders open and closed, and export or import a folder as JSON. A save that would overwrite a newer file is refused.
- Test setups: click a test to define the actors it starts with (blank, from a compendium, or copied from the world), with aliases, overrides, items, dnd5e spell slots, conditions and token positions. **Build setup** creates them, with a test scene when tokens are placed. **Tear down** deletes everything again, even after a reload or a failed build.
- Common values (dnd5e) get their own boxes in the setup: HP, max HP, temp HP, AC, exhaustion, CR, speeds and ability scores. New blank PCs and NPCs start with HP 10/10, AC 12, walk 30 and abilities 10. Dropping an actor onto one clears the untouched defaults.
- Recording: with a test's setup built, **Record** turns what you do into steps: activity use, dnd5e rolls with every die, targeting, moves, sheet edits, items, conditions, dialogs with their answers, and chat. After each burst, the actor values that changed are stored on its last step. A recording bar offers pause, checkpoint and stop.
- Expected values: tick a step's changed values, or add your own on any step (paths into the actors or the step's own record, with autocomplete). Checks: = ≠ > ≥ < ≤, contains, matches, exists, absent. Each shows ✓ or ✗ against what the recording saw.
- Path fields complete as you type, one segment at a time like an IDE, with each suggestion's current value. They cover system fields, item data and every active module's flags.
