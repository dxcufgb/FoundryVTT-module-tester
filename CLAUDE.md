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
- `scripts/main.js` – sets `api` (`loadSuite`, `saveSuite`) on init; its header documents the API.
- `scripts/suite.js` – pure rules (`emptySuite`, `serializeSuite`, `isStale`, `suiteDir`); no Foundry globals.
- `scripts/store.js` – reads the suite file with `fetch` (no-store) and writes it with `FilePicker.upload("data", …)`.
- `tests/run-node.mjs` – asserts the pure rules in Node.
- `lang/en.json` – keys under `DXMT`.

## Invariants
- A tested module's suite is one file, `modules/<id>/tests/dxmt-suite.json`. Clients can upload but not delete or
  rename files, so it stays one file per module (no per-test files that would leave orphans).
- The file is written by `serializeSuite` only: sorted keys, two-space indent, trailing newline.
- Every save re-reads the file and refuses when its `revision` moved (`isStale`); a save writes revision + 1.
- Run results never go into the suite file, so running tests doesn't dirty the tested module's repo.
- Tests name documents by fixture alias (`pc1`, `npc1`), never by document id.
- The suite file shape and the `api` names never change once released (bump `schema` and migrate instead).
