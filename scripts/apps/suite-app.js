/**
 * The suite window (GM only): pick the module under test, then organise its tests in a folder tree.
 * Every change is saved straight to modules/<id>/tests/dxmt-suite.json.
 */
import { MODULE_ID, t, escapeHTML } from "../util.js";
import { buildTree, addFolder, addTest, rename, move, remove, exportFolder, importFolder, serializeSuite } from "../suite.js";
import { loadSuite, saveSuite } from "../store.js";
import { currentRun, teardown } from "../fixtures.js";
import { TestEditor } from "./test-editor.js";
import { ResultsApp } from "./results-app.js";
import { lastResults } from "../runner.js";
import { testsInFolder } from "../run-rules.js";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const DRAG_TYPE = "dxmt-node";

/** Active modules that can be tested, sorted by title. */
function testableModules() {
  return game.modules.filter(m => m.active).sort((a, b) => a.title.localeCompare(b.title));
}

const RESULT_ICONS = { pass: "fa-circle-check", fail: "fa-circle-xmark", error: "fa-triangle-exclamation" };

/** The tree as flat rows for the template: folders first, then tests, indented by depth; collapsed folders hide their content. */
function toRows(node, collapsed, results, depth = 0, out = []) {
  for (const f of node.folders) {
    const open = !collapsed.has(f.id);
    const count = countTests(f);
    out.push({ kind: "folder", id: f.id, name: f.name, depth, open, count });
    if (open) toRows(f, collapsed, results, depth + 1, out);
  }
  for (const test of node.tests) {
    const last = results[test.id];
    out.push({
      kind: "test", id: test.id, name: test.name, depth, folder: test.folder, steps: test.steps?.length ?? 0,
      result: last ? { status: last.status, icon: RESULT_ICONS[last.status] ?? RESULT_ICONS.error,
        tooltip: t(`Results.Last.${last.status}`, { date: new Date(last.at).toLocaleString(), failed: last.failed }) } : null
    });
  }
  return out;
}
const countTests = f => f.tests.length + f.folders.reduce((n, sub) => n + countTests(sub), 0);

export class SuiteApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "dxmt-suite",
    classes: ["dxmt-suite"],
    tag: "div",
    window: { title: "DXMT.Suite.Title", icon: "fa-solid fa-vial-circle-check", resizable: true },
    position: { width: 480, height: 600 },
    actions: {
      dxmtNewFolder: SuiteApp.#onNewFolder,
      dxmtNewTest: SuiteApp.#onNewTest,
      dxmtRename: SuiteApp.#onRename,
      dxmtDelete: SuiteApp.#onDelete,
      dxmtToggle: SuiteApp.#onToggle,
      dxmtExport: SuiteApp.#onExport,
      dxmtImport: SuiteApp.#onImport,
      dxmtReload: SuiteApp.#onReload,
      dxmtOpenTest: SuiteApp.#onOpenTest,
      dxmtRunTest: SuiteApp.#onRunTest,
      dxmtRunFolder: SuiteApp.#onRunFolder,
      dxmtTeardown: SuiteApp.#onTeardown
    }
  };

  static PARTS = {
    main: { template: `modules/${MODULE_ID}/templates/suite.hbs`, scrollable: [".dxmt-tree"] }
  };

  /** @type {SuiteApp|null} */
  static #instance = null;

  static open() {
    if (!game.user.isGM) return ui.notifications.warn(t("GMOnly"));
    this.#instance ??= new SuiteApp();
    this.#instance.render({ force: true });
    return this.#instance;
  }

  moduleId = null;
  suite = null;
  error = null;
  collapsed = new Set();

  #started = false;

  async _prepareContext(options) {
    // First render: pick the last-used module and load its suite. (ApplicationV2 prepares the context before
    // _preFirstRender, so this can't live there.)
    if (!this.#started) {
      this.#started = true;
      const saved = game.settings.get(MODULE_ID, "targetModule");
      const list = testableModules();
      this.moduleId = list.some(m => m.id === saved) ? saved : list[0]?.id ?? null;
      await this.#load();
    }
    const tree = this.suite ? buildTree(this.suite) : { folders: [], tests: [] };
    return {
      modules: testableModules().map(m => ({ id: m.id, title: m.title, selected: m.id === this.moduleId })),
      hasModule: !!this.moduleId,
      error: this.error,
      rows: toRows(tree, this.collapsed, this.moduleId ? lastResults(this.moduleId) : {}),
      file: this.moduleId ? `modules/${this.moduleId}/tests/dxmt-suite.json` : "",
      revision: this.suite?.revision ?? 0,
      run: currentRun()
    };
  }

  // Follow setups being built or torn down, and tests saved from an editor. Registered per opening, since a closed
  // window gets a fresh first render when it is opened again.
  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    this.hooks = [
      ["dxmtRunChanged", Hooks.on("dxmtRunChanged", () => this.render())],
      ["dxmtResultsChanged", Hooks.on("dxmtResultsChanged", () => this.render())],
      ["dxmtSuiteChanged", Hooks.on("dxmtSuiteChanged", async id => {
        if (id !== this.moduleId) return;
        await this.#load();
        this.render();
      })]
    ];
  }

  _onClose(options) {
    super._onClose(options);
    for (const [name, id] of this.hooks ?? []) Hooks.off(name, id);
    this.hooks = [];
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const html = this.element;
    html.querySelector("select[name=module]")?.addEventListener("change", async ev => {
      this.moduleId = ev.target.value;
      await game.settings.set(MODULE_ID, "targetModule", this.moduleId);
      this.collapsed.clear();
      await this.#load();
      this.render();
    });

    // Drag a row onto a folder (or onto the tree's empty space for the root) to move it there.
    for (const row of html.querySelectorAll(".dxmt-row[draggable]")) {
      row.addEventListener("dragstart", ev => {
        ev.dataTransfer.setData("text/plain", JSON.stringify({ type: DRAG_TYPE, kind: row.dataset.kind, id: row.dataset.id }));
        ev.dataTransfer.effectAllowed = "move";
      });
    }
    const zones = [...html.querySelectorAll(".dxmt-row"), html.querySelector(".dxmt-tree")].filter(Boolean);
    for (const zone of zones) {
      zone.addEventListener("dragover", ev => { ev.preventDefault(); ev.stopPropagation(); zone.classList.add("dxmt-drop"); });
      zone.addEventListener("dragleave", () => zone.classList.remove("dxmt-drop"));
      zone.addEventListener("drop", ev => {
        ev.preventDefault();
        ev.stopPropagation();
        zone.classList.remove("dxmt-drop");
        let data;
        try { data = JSON.parse(ev.dataTransfer.getData("text/plain")); } catch { return; }
        if (data?.type !== DRAG_TYPE) return;
        // A folder row takes it inside; a test row means "next to this test"; empty space means the root.
        const target = zone.dataset.kind === "folder" ? zone.dataset.id
          : zone.dataset.kind === "test" ? (zone.dataset.folder || null) : null;
        if (data.kind === "folder" && data.id === target) return;
        this.#change(s => move(s, data.kind, data.id, target));
      });
    }
  }

  async #load() {
    this.error = null;
    this.suite = null;
    if (!this.moduleId) return;
    try {
      this.suite = await loadSuite(this.moduleId);
    } catch (err) {
      console.error(`${MODULE_ID} |`, err);
      this.error = err.message;
    }
  }

  /** Applies an edit and saves it. On a refused (stale) save the window reloads the file so nothing is overwritten. */
  async #change(edit) {
    if (!this.suite) return;
    try {
      this.suite = await saveSuite(this.moduleId, edit(this.suite));
    } catch (err) {
      console.error(`${MODULE_ID} |`, err);
      ui.notifications.error(err.message);
      await this.#load();
    }
    this.render();
  }

  async #askName(titleKey, value = "") {
    try {
      const name = await DialogV2.prompt({
        window: { title: titleKey },
        content: `<label>${t("Suite.Name")} <input type="text" name="name" value="${escapeHTML(value)}" maxlength="100" autofocus></label>`,
        ok: { label: "DXMT.Suite.Save", icon: "fa-solid fa-check", callback: (ev, button) => button.form.elements.name.value },
        rejectClose: false
      });
      return name?.trim() ? name : null;
    } catch { return null; }
  }

  #entry(kind, id) {
    return (kind === "folder" ? this.suite?.folders : this.suite?.tests)?.find(e => e.id === id);
  }

  static async #onNewFolder(event, target) {
    const name = await this.#askName("DXMT.Suite.NewFolder");
    if (!name) return;
    const parent = target.dataset.id ?? null;
    if (parent) this.collapsed.delete(parent);
    this.#change(s => addFolder(s, foundry.utils.randomID(), name, parent));
  }

  static async #onNewTest(event, target) {
    const name = await this.#askName("DXMT.Suite.NewTest");
    if (!name) return;
    const folder = target.dataset.id ?? null;
    if (folder) this.collapsed.delete(folder);
    this.#change(s => addTest(s, foundry.utils.randomID(), name, folder));
  }

  static async #onRename(event, target) {
    const { kind, id } = target.closest(".dxmt-row").dataset;
    const entry = this.#entry(kind, id);
    if (!entry) return;
    const name = await this.#askName("DXMT.Suite.Rename", entry.name);
    if (name) this.#change(s => rename(s, kind, id, name));
  }

  static async #onDelete(event, target) {
    const { kind, id } = target.closest(".dxmt-row").dataset;
    const entry = this.#entry(kind, id);
    if (!entry) return;
    const ok = await DialogV2.confirm({
      window: { title: "DXMT.Suite.Delete" },
      content: `<p>${t(kind === "folder" ? "Suite.DeleteFolder" : "Suite.DeleteTest", { name: escapeHTML(entry.name) })}</p>`,
      rejectClose: false
    });
    if (ok) this.#change(s => remove(s, kind, id));
  }

  static #onToggle(event, target) {
    const id = target.closest(".dxmt-row").dataset.id;
    if (this.collapsed.has(id)) this.collapsed.delete(id);
    else this.collapsed.add(id);
    this.render();
  }

  static #onExport(event, target) {
    if (!this.suite) return;
    const id = target.closest(".dxmt-row")?.dataset.id ?? null;
    const name = id ? this.#entry("folder", id)?.name : this.moduleId;
    const file = `dxmt-${String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.json`;
    foundry.utils.saveDataToFile(serializeSuite(exportFolder(this.suite, id)), "application/json", file);
  }

  static #onImport(event, target) {
    if (!this.suite) return;
    const parent = target.closest(".dxmt-row")?.dataset.id ?? null;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      let data;
      try {
        data = JSON.parse(await file.text());
      } catch {
        return ui.notifications.error(t("Suite.ImportBad"));
      }
      if (parent) this.collapsed.delete(parent);
      this.#change(s => importFolder(s, data, parent, () => foundry.utils.randomID()));
    });
    input.click();
  }

  static async #onReload() {
    await this.#load();
    this.render();
  }

  static #onOpenTest(event, target) {
    TestEditor.open(this.moduleId, target.closest(".dxmt-row").dataset.id);
  }

  static async #onTeardown() {
    await teardown();
  }

  /** Runs the saved version of a test (the file is re-read, so the newest one runs). */
  static async #onRunTest(event, target) {
    const id = target.closest(".dxmt-row").dataset.id;
    await this.#load();
    const test = this.suite?.tests.find(x => x.id === id);
    if (test) await ResultsApp.run([test], this.moduleId);
  }

  /** Runs every test in a folder and the folders below it (no folder: the whole suite). */
  static async #onRunFolder(event, target) {
    await this.#load();
    if (!this.suite) return;
    const tests = testsInFolder(buildTree(this.suite), target.closest(".dxmt-row")?.dataset.id ?? null);
    if (!tests.length) return ui.notifications.warn(t("Run.NoTests"));
    await ResultsApp.run(tests, this.moduleId);
  }
}
