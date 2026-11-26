/**
 * Dxcufgb's Module Tester
 *
 * Records tests in a live world and runs them again. Each tested module keeps its own suite, saved inside that
 * module's folder (modules/<id>/tests/dxmt-suite.json) so it is committed with the code it tests.
 *
 * API: game.modules.get("dxcufgbs-module-tester").api
 *   loadSuite(moduleId)          the module's suite ({schema, module, revision, folders, tests}); empty if none yet
 *   saveSuite(moduleId, suite)   GM only; writes the file and returns the saved copy (revision + 1).
 *                                Throws when the file changed since `suite` was loaded.
 */
import { MODULE_ID } from "./suite.js";
import { loadSuite, saveSuite } from "./store.js";

Hooks.once("init", () => {
  game.modules.get(MODULE_ID).api = { loadSuite, saveSuite };
});
