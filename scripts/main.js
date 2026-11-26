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
 */
import { MODULE_ID } from "./suite.js";
import { loadSuite, saveSuite } from "./store.js";
import { buildSetup, teardown, currentRun, RUN_SETTING } from "./fixtures.js";
import { SuiteApp } from "./apps/suite-app.js";
import { TestEditor } from "./apps/test-editor.js";

Hooks.once("init", () => {
  // The module last picked in the suite window, per browser.
  game.settings.register(MODULE_ID, "targetModule", { scope: "client", config: false, type: String, default: "" });
  // The setup that is in the world now, with every document it made, so it can be torn down even after a reload.
  game.settings.register(MODULE_ID, RUN_SETTING, { scope: "world", config: false, type: Object, default: null });
  game.modules.get(MODULE_ID).api = {
    open: () => SuiteApp.open(),
    openTest: (moduleId, testId) => TestEditor.open(moduleId, testId),
    loadSuite, saveSuite, buildSetup, teardown, currentRun
  };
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
