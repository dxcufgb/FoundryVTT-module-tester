# Dxcufgb's Module Tester

[![Foundry v13](https://img.shields.io/github/v/release/dxcufgb/FoundryVTT-module-tester?label=Foundry%20v13&logo=foundryvirtualtabletop&color=ff6400)](https://github.com/dxcufgb/FoundryVTT-module-tester/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/dxcufgb/FoundryVTT-module-tester/module.zip?label=downloads&color=blue)](https://github.com/dxcufgb/FoundryVTT-module-tester/releases)
[![Ko-fi](https://img.shields.io/badge/Ko--fi-support-FF5E5B?logo=kofi&logoColor=white)](https://ko-fi.com/dxcufgb)\
[![CI](https://img.shields.io/github/actions/workflow/status/dxcufgb/FoundryVTT-module-tester/ci.yml?branch=main&label=CI)](https://github.com/dxcufgb/FoundryVTT-module-tester/actions/workflows/ci.yml)
[![License](https://img.shields.io/github/license/dxcufgb/FoundryVTT-module-tester)](LICENSE)

<a href="https://dxcufgb.github.io/FVTT-dev-showcase/"><img src="https://dxcufgb.github.io/FVTT-dev-showcase/assets/img/workshop-badge.png" alt="Dxcufgb's Workshop: every Foundry VTT project, video and changelog in one place" width="650"></a>

Test your Foundry modules by playing them. Record a test in a live world, set the values you expect at every step, and run it again whenever you change the code. Each run builds its own characters and NPCs from the test's setup, replays the recorded rolls and dialog answers, and cleans up afterwards. Tests are saved inside the module they test, so they go into its git repository with the code.

**Foundry VTT:** v13 · **System:** any (dnd5e adds activities, spell slots and rolls)

> Early development: the suite window and its folder tree work. Test setup, recording and running follow.

## Installation

In Foundry: **Add-on Modules → Install Module**, paste this link into **Manifest URL** at the bottom, and click **Install**:

```
https://github.com/dxcufgb/FoundryVTT-module-tester/releases/latest/download/module.json
```

## Features

- **The suite window:** GMs open it with the **Module Tester** button (vial icon) in the sidebar's tab bar, just above the expand/collapse arrow. Pick the module you're testing at the top. The window remembers it per browser.
- **A folder tree:** add folders and tests anywhere, rename them, and drag rows to move them (onto a folder, next to a test, or onto empty space for the top level). Deleting a folder deletes everything inside it, after you confirm. Folders fold open and closed.
- **Export and import:** export one folder, or every test, as a JSON file, and import it into any folder of any module's suite. Imported tests get new ids, so importing the same file twice gives two copies.
- **A suite per module:** a module's tests live in `modules/<module-id>/tests/dxmt-suite.json`, saved on every change. The file is written with sorted keys, so a git diff only shows real changes. If the file changed since the window loaded it (another GM, or a `git pull`), the save is refused and the newest version is loaded instead.

## Settings

None in the settings menu. The last picked module is kept per browser (`dxcufgbs-module-tester.targetModule`).

## API / integration

```js
const api = game.modules.get("dxcufgbs-module-tester").api;
api.open();                                                // the suite window (GM only)
const suite = await api.loadSuite("dxcufgbs-quest-log");   // {schema, module, revision, folders, tests}
await api.saveSuite("dxcufgbs-quest-log", suite);          // GM only; returns the saved copy (revision + 1)
```

Suite file shape: `folders` are `{id, name, parent}` and `tests` are `{id, name, folder, setup, steps, expect}`. A `parent` or `folder` of `null` means the top level. A folder export is `{kind: "dxmt-folder", schema, folders, tests}`.

## Compatibility

Saving needs a GM with permission to upload files.
