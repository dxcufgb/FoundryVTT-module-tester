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
- `scripts/util.js` – `MODULE_ID`, `t()`, `escapeHTML`, `isResponsibleGM`.
- `scripts/apps/suite-app.js` – the suite window: module picker, the tree as flat rows indented by `--depth`,
  native HTML drag and drop, every change saved at once via `#change` (on a refused save it reloads the file).
- `templates/suite.hbs`, `styles/module-tester.css`.
- `tests/run-node.mjs` – asserts the pure rules in Node.
- `lang/en.json` – keys under `DXMT`.

## v13 notes
- ApplicationV2 runs `_prepareContext` *before* `_preFirstRender`, so the suite window's first load runs at the top
  of `_prepareContext` behind `#started`.
- Action names are prefixed `dxmt…`: ApplicationV2 handles `tab`, `close`, `minimize` and similar names itself.
- An edit to `module.json` (such as `styles`) only takes effect after a Foundry server restart, not a page reload.

## Invariants
- A tested module's suite is one file, `modules/<id>/tests/dxmt-suite.json`. Clients can upload but not delete or
  rename files, so it stays one file per module (no per-test files that would leave orphans).
- The file is written by `serializeSuite` only: sorted keys, two-space indent, trailing newline.
- Every save re-reads the file and refuses when its `revision` moved (`isStale`); a save writes revision + 1.
- Run results never go into the suite file, so running tests doesn't dirty the tested module's repo.
- Tests name documents by fixture alias (`pc1`, `npc1`), never by document id.
- The suite file shape and the `api` names never change once released (bump `schema` and migrate instead).
