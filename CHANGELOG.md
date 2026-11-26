# Changelog

## 0.1.0
- First version: each tested module's suite is saved in its own folder (`tests/dxmt-suite.json`), with `api.loadSuite` and `api.saveSuite`.
- The suite window (the vial button in the sidebar's tab bar, or `api.open()`): pick the module you're testing, then organise its tests in a folder tree. Add, rename, delete, drag to move, fold folders open and closed, and export or import a folder as JSON. A save that would overwrite a newer file is refused.
