/**
 * Dxcufgb's Module Tester
 *
 * Records tests in a live world and runs them again. Each tested module keeps its own suite, saved inside that
 * module's folder (modules/<id>/tests/dxmt-suite.json) so it is committed with the code it tests.
 * GMs open the suite window from the Module Tester button in the sidebar's tab bar, above the expand/collapse toggle.
 *
 * API: game.modules.get("dxcufgbs-module-tester").api
 *   open()                       open the suite window (GM only)
 *   loadSuite(moduleId)          the module's suite ({schema, module, revision, folders, tests}); empty if none yet
 *   saveSuite(moduleId, suite)   GM only; writes the file and returns the saved copy (revision + 1).
 *                                Throws when the file changed since `suite` was loaded.
 *   openTest(moduleId, testId)   open a test in the editor (GM only)
 *   buildSetup(test, moduleId)   GM only; creates the test's actors (and test scene) and returns their aliases
 *                                ({pc1: uuid, "pc1.shield": uuid, "pc1.token": uuid}). One setup at a time.
 *   teardown()                   deletes everything the current setup made
 *   currentRun()                 the setup in the world now ({testName, testId, moduleId, created, aliases}) or null
 *   runTest(test, moduleId, {keep})  GM only; builds, replays, checks and tears down one test; returns its result
 *                                ({testId, name, status: "pass"|"fail"|"error", duration, steps: [{status, checks,…}]}).
 *                                keep: true leaves the setup in the world (result.kept) until teardown() is called.
 *   runTests(tests, moduleId)    runs tests one after another; returns their results
 *   lastResults(moduleId)        {[testId]: {status, at, duration, failed}}
 *   showData(actor)              GM only; the actor's values, flags, effects and items as formatted JSON
 */
import { MODULE_ID } from "./suite.js";
import { loadSuite, saveSuite } from "./store.js";
import { buildSetup, teardown, currentRun, RUN_SETTING } from "./fixtures.js";
import { SuiteApp } from "./apps/suite-app.js";
import { TestEditor } from "./apps/test-editor.js";
import { runTest, runTests, lastResults, RESULTS_SETTING } from "./runner.js";
import { DataViewer } from "./apps/data-viewer.js";

Hooks.once("init", () => {
  // The module last picked in the suite window, per browser.
  game.settings.register(MODULE_ID, "targetModule", { scope: "client", config: false, type: String, default: "" });
  // The setup that is in the world now, with every document it made, so it can be torn down even after a reload.
  game.settings.register(MODULE_ID, RUN_SETTING, { scope: "world", config: false, type: Object, default: null });
  // The last result of every test, per module (for the badges in the suite window).
  game.settings.register(MODULE_ID, RESULTS_SETTING, { scope: "world", config: false, type: Object, default: {} });
  game.settings.register(MODULE_ID, "pauseOnFailure", {
    name: "DXMT.Settings.PauseOnFailure.Name", hint: "DXMT.Settings.PauseOnFailure.Hint",
    scope: "world", config: true, restricted: true, type: Boolean, default: true
  });
  game.modules.get(MODULE_ID).api = {
    open: () => SuiteApp.open(),
    openTest: (moduleId, testId) => TestEditor.open(moduleId, testId),
    loadSuite,
    // Open suite windows follow saves made through the API too (the editor and the recording bar announce their own).
    saveSuite: async (moduleId, suite) => {
      const saved = await saveSuite(moduleId, suite);
      Hooks.callAll("dxmtSuiteChanged", moduleId);
      return saved;
    },
    buildSetup, teardown, currentRun, runTest, runTests, lastResults,
    showData: actor => DataViewer.open(actor)
  };
});

// "Show data (JSON)": in the Actors directory's right-click menu and in every actor sheet's header menu (GM only).
Hooks.on("getActorContextOptions", (app, options) => {
  options.push({
    name: "DXMT.Data.Menu", icon: '<i class="fa-solid fa-code"></i>',
    condition: () => game.user.isGM,
    callback: li => DataViewer.open(game.actors.get(li.closest("[data-entry-id]")?.dataset.entryId))
  });
});
Hooks.on("getHeaderControlsActorSheetV2", (app, controls) => {
  if (!game.user.isGM) return;
  controls.push({ icon: "fa-solid fa-code", label: "DXMT.Data.Menu", action: "dxmtShowData", onClick: () => DataViewer.open(app.document) });
});

// A button in the sidebar's tab bar, just above the expand/collapse toggle (GM only).
Hooks.on("renderSidebar", (app, html) => {
  if (!game.user.isGM || html.querySelector(".dxmt-sidebar-button")) return;
  const collapse = html.querySelector("#sidebar-tabs button.collapse")?.closest("li");
  if (!collapse) return;
  const li = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "ui-control plain icon fa-solid fa-vial-circle-check dxmt-sidebar-button";
  button.dataset.tooltip = "DXMT.Control.Title";
  button.setAttribute("aria-label", game.i18n.localize("DXMT.Control.Title"));
  button.addEventListener("click", () => SuiteApp.open());
  li.append(button);
  collapse.before(li);
});
