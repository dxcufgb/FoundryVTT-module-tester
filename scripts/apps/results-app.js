/**
 * The results window: one or more test runs, each with its steps (✓ / ✗ / error / skipped), the expected values
 * checked on each step (expected vs actual) and anything noted while replaying. Shows live progress while running.
 */
import { MODULE_ID, t } from "../util.js";
import { OP_LABELS } from "../expect-rules.js";
import { valueHint } from "../paths.js";
import { runTests } from "../runner.js";
import { currentRun, teardown } from "../fixtures.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const ICONS = {
  pass: "fa-circle-check", fail: "fa-circle-xmark", error: "fa-triangle-exclamation", skipped: "fa-circle-minus",
  notrun: "fa-circle", running: "fa-spinner fa-spin"
};
const show = value => (Array.isArray(value) ? JSON.stringify(value) : valueHint({ leaf: true, value }));

export class ResultsApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "dxmt-results",
    classes: ["dxmt-results"],
    tag: "div",
    window: { title: "DXMT.Results.Title", icon: "fa-solid fa-list-check", resizable: true },
    position: { width: 560, height: 640 },
    actions: { dxmtTeardown: async () => teardown() }
  };

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    this.runHook = Hooks.on("dxmtRunChanged", () => this.rendered && this.render());
  }

  _onClose(options) {
    super._onClose(options);
    Hooks.off("dxmtRunChanged", this.runHook);
  }

  static PARTS = { main: { template: `modules/${MODULE_ID}/templates/results.hbs`, scrollable: [".dxmt-results-body"] } };

  results = [];
  live = null;     // the result being filled while a test runs

  /** Runs `tests` one after another, showing progress and then the results. */
  static async run(tests, moduleId) {
    const app = foundry.applications.instances.get("dxmt-results") ?? new ResultsApp();
    app.results = [];
    app.planned = tests.map(x => x.name);
    await app.render({ force: true });
    const hook = Hooks.on("dxmtTestProgress", (run, result) => { app.live = result; app.render(); });
    try {
      // Each finished test shows at once (and counts in the progress line), not only when the whole run ends.
      app.results = await runTests(tests, moduleId, result => { app.results.push(result); app.live = null; app.render(); });
    } finally {
      Hooks.off("dxmtTestProgress", hook);
      app.live = null;
      app.planned = null;
      app.render();
      Hooks.callAll("dxmtResultsChanged", moduleId);
    }
    return app.results;
  }

  async _prepareContext() {
    const shown = [...this.results];
    if (this.live && !shown.some(r => r === this.live)) shown.push({ ...this.live, status: "running" });
    const done = this.results.length;
    // A run that stopped at a failure leaves its setup in the world: say where, and link its actors.
    const paused = this.results.find(r => r.paused);
    const run = currentRun();
    const stopped = paused && run?.testId === paused.testId ? {
      text: t("Results.Stopped", { step: paused.paused.stepIndex + 1, name: paused.name }),
      actors: Object.entries(run.aliases).filter(([alias]) => !alias.includes("."))
        .map(([alias, uuid]) => ({ alias, uuid, name: fromUuidSync(uuid)?.name ?? alias }))
    } : null;
    return {
      stopped,
      running: !!this.planned,
      progress: this.planned ? t("Results.Progress", { done, total: this.planned.length }) : null,
      summary: !this.planned && this.results.length ? t("Results.Summary", {
        passed: this.results.filter(r => r.status === "pass").length,
        failed: this.results.filter(r => r.status !== "pass").length
      }) : null,
      tests: shown.map(r => ({
        name: r.name, status: r.status, icon: ICONS[r.status] ?? ICONS.error, error: r.error, notes: r.notes ?? [],
        duration: r.duration ? `${(r.duration / 1000).toFixed(1)} s` : "",
        open: r.status !== "pass",
        steps: (r.steps ?? []).map(s => ({
          n: s.index + 1, text: s.text, status: s.status, icon: ICONS[s.status], error: s.error, notes: s.notes,
          duration: `${s.duration} ms`,
          checks: s.checks.map(c => ({
            pass: c.pass, path: c.path, op: OP_LABELS[c.op] ?? c.op,
            expected: ["exists", "absent"].includes(c.op) ? "" : show(c.expected), actual: show(c.actual)
          }))
        }))
      }))
    };
  }
}
