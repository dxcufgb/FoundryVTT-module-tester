/**
 * The recording bar: a small window shown while a test is being recorded. Pause / resume, add a checkpoint, stop.
 * Stopping hands the steps to the test's editor (or saves them straight into the suite when it's closed).
 */
import { MODULE_ID, t } from "../util.js";
import { describeStep } from "../step-rules.js";
import { currentRecording, startRecording } from "../recorder.js";
import { loadSuite, saveSuite } from "../store.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class RecorderBar extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "dxmt-recorder",
    classes: ["dxmt-recorder"],
    tag: "div",
    window: { title: "DXMT.Recorder.Title", icon: "fa-solid fa-circle-dot", minimizable: true },
    position: { width: 380, height: "auto", top: 70 },
    actions: {
      dxmtRecPause: RecorderBar.#onPause,
      dxmtRecResume: RecorderBar.#onResume,
      dxmtRecCheckpoint: RecorderBar.#onCheckpoint,
      dxmtRecStop: RecorderBar.#onStop
    }
  };

  static PARTS = { main: { template: `modules/${MODULE_ID}/templates/recorder.hbs` } };

  /** Starts recording `test` and shows the bar. */
  static async record(test, moduleId) {
    const rec = await startRecording(test, moduleId);
    const bar = new RecorderBar();
    bar.recording = rec;
    bar.position.left = Math.round((window.innerWidth - 380) / 2);
    await bar.render({ force: true });
    return bar;
  }

  async _prepareContext() {
    const rec = this.recording;
    return {
      testName: rec?.test.name,
      paused: rec?.paused,
      count: rec?.steps.length ?? 0,
      recent: (rec?.steps ?? []).slice(-5).map(s => ({ kind: s.kind, text: describeStep(s), changed: Object.keys(s.changes ?? {}).length }))
    };
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    let queued = false;
    this.hook = Hooks.on("dxmtRecordingChanged", () => {
      if (queued || !this.rendered) return;
      queued = true;                    // a burst fires many changes: render once per frame
      requestAnimationFrame(() => { queued = false; this.render(); });
    });
  }

  /** Closing the bar (its X included) stops the recording, so it never keeps listening unseen. */
  async close(options) {
    if (this.recording && currentRecording() === this.recording) await RecorderBar.#finish(this.recording);
    this.recording = null;
    Hooks.off("dxmtRecordingChanged", this.hook);
    return super.close(options);
  }

  static #onPause() { this.recording.pause(); }
  static #onResume() { this.recording.resume(); }
  static #onCheckpoint() { this.recording.checkpoint(); }
  static async #onStop() { await this.close(); }

  /** Delivers the steps: appended to the open editor's working copy, or saved into the suite file directly. */
  static async #finish(rec) {
    const steps = rec.stop();
    if (!steps.length) return;
    const editor = foundry.applications.instances.get(`dxmt-editor-${rec.test.id}`);
    if (editor?.appendSteps) return editor.appendSteps(steps);
    try {
      const suite = await loadSuite(rec.moduleId);
      const test = suite.tests.find(x => x.id === rec.test.id);
      if (!test) throw new Error(t("Editor.Missing"));
      test.steps = [...(test.steps ?? []), ...steps];
      await saveSuite(rec.moduleId, suite);
      ui.notifications.info(t("Recorder.Saved", { count: steps.length }));
      Hooks.callAll("dxmtSuiteChanged", rec.moduleId);
    } catch (err) {
      console.error(`${MODULE_ID} |`, err);
      ui.notifications.error(err.message);
    }
  }
}
