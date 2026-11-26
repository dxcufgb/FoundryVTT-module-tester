/**
 * The test editor (GM only). M2: the Setup — the actors a test starts with.
 * Edits stay in a working copy until Save; Build uses the working copy, so a setup can be tried before saving.
 */
import { MODULE_ID, t, escapeHTML } from "../util.js";
import {
  SLOT_KEYS, newFixture, slug, uniqueAlias, parseValue, formatValue, setPath, setupProblems, replaceTest, cleanDocData,
  DND5E_QUICK, quickFieldsFor, quickPaths, quickValue, setQuickValue, applyQuickDefaults, stripQuickDefaults
} from "../fixture-rules.js";
import { serializeSuite } from "../suite.js";
import { loadSuite, saveSuite } from "../store.js";
import { buildSetup, teardown, currentRun } from "../fixtures.js";
import { flattenPaths, completePath, valueHint } from "../paths.js";
import { describeStep } from "../step-rules.js";
import { currentRecording, snapshotRun } from "../recorder.js";
import { OPS, OP_LABELS, checkValue, recordedValue, toggleExpectation, pruneExpectations } from "../expect-rules.js";
import { RecorderBar } from "./recorder-bar.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const TextEditor = () => foundry.applications.ux.TextEditor.implementation;

/** A changed value for the steps list: short arrays in full (["Prone","Shield"]), everything else as a hint. */
function shortValue(value) {
  if (!Array.isArray(value)) return valueHint({ leaf: true, value });
  const text = JSON.stringify(value);
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
}

/** A drop's document: {documentName, uuid, doc}, or null. */
async function droppedDoc(event) {
  const data = TextEditor().getDragEventData(event);
  if (!data?.uuid || !["Actor", "Item"].includes(data.type)) return null;
  const doc = await fromUuid(data.uuid).catch(() => null);
  return doc ? { documentName: data.type, uuid: data.uuid, doc } : null;
}

/** Compendium documents are referenced (read again each run); world documents are copied into the test. */
function sourceFor(doc, uuid) {
  if (doc.pack) {
    const pack = game.packs.get(doc.pack);
    return { kind: "uuid", uuid, label: `${doc.name} (${pack?.title ?? doc.pack})` };
  }
  return { kind: "data", data: cleanDocData(doc.toObject()), label: doc.name };
}

export class TestEditor extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    classes: ["dxmt-editor"],
    tag: "div",
    window: { icon: "fa-solid fa-vial", resizable: true },
    position: { width: 680, height: 760 },
    actions: {
      dxmtAddFixture: TestEditor.#onAddFixture,
      dxmtRemoveFixture: TestEditor.#onRemoveFixture,
      dxmtClearSource: TestEditor.#onClearSource,
      dxmtRemoveItem: TestEditor.#onRemoveItem,
      dxmtAddOverride: TestEditor.#onAddOverride,
      dxmtRemoveOverride: TestEditor.#onRemoveOverride,
      dxmtRemoveEffect: TestEditor.#onRemoveEffect,
      dxmtSave: TestEditor.#onSave,
      dxmtBuild: TestEditor.#onBuild,
      dxmtTeardown: TestEditor.#onTeardown,
      dxmtRecord: TestEditor.#onRecord,
      dxmtRun: TestEditor.#onRun,
      dxmtRemoveStep: TestEditor.#onRemoveStep,
      dxmtAddExpect: TestEditor.#onAddExpect,
      dxmtRemoveExpect: TestEditor.#onRemoveExpect,
      dxmtClearSteps: TestEditor.#onClearSteps
    }
  };

  static PARTS = {
    main: { template: `modules/${MODULE_ID}/templates/editor.hbs`, scrollable: [".dxmt-editor-body"] }
  };

  /** Opens (or brings forward) the editor for one test of a module's suite. */
  static open(moduleId, testId) {
    if (!game.user.isGM) return ui.notifications.warn(t("GMOnly"));
    const id = `dxmt-editor-${testId}`;
    const existing = foundry.applications.instances.get(id);
    if (existing) return existing.render({ force: true });
    return new TestEditor({ id, moduleId, testId }).render({ force: true });
  }

  constructor(options) {
    super(options);
    this.moduleId = options.moduleId;
    this.testId = options.testId;
    this.test = null;        // working copy
    this.saved = null;       // the test as it was loaded or last saved, to spot unsaved changes and outside edits
    this.busy = false;
    this.openChanges = new Set();   // step ids whose "values changed" list is unfolded, kept across re-renders
    this.runHook = Hooks.on("dxmtRunChanged", () => this.rendered && this.render());
    this.recHook = Hooks.on("dxmtRecordingChanged", rec => {
      // Re-render only when recording starts or stops, not on every recorded step.
      const recording = !!rec;
      if (recording !== this.wasRecording && this.rendered) this.render();
      this.wasRecording = recording;
    });
  }

  /** Recorded steps arrive here when a recording of this test stops while the editor is open. */
  appendSteps(steps) {
    this.test.steps = [...(this.test.steps ?? []), ...steps];
    ui.notifications.info(t("Recorder.Added", { count: steps.length }));
    this.render();
  }

  get title() {
    return this.test ? `${t("Editor.Title")}: ${this.test.name}` : t("Editor.Title");
  }

  get dirty() {
    return !!this.test && JSON.stringify(this.test) !== JSON.stringify(this.saved);
  }

  async _prepareContext(options) {
    if (!this.test) {
      const suite = await loadSuite(this.moduleId);
      const test = suite.tests.find(x => x.id === this.testId);
      if (!test) throw new Error(t("Editor.Missing"));
      test.setup ??= { fixtures: [] };
      test.setup.fixtures ??= [];
      test.steps ??= [];
      test.expect ??= {};
      this.test = structuredClone(test);
      this.saved = structuredClone(test);
    }
    const isDnd5e = game.system.id === "dnd5e";
    const statuses = CONFIG.statusEffects.map(s => ({ id: s.id, name: game.i18n.localize(s.name ?? s.label ?? s.id) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const statusName = id => statuses.find(s => s.id === id)?.name ?? id;
    const types = Object.keys(CONFIG.Actor.dataModels ?? {}).filter(type => type !== "base");
    const run = currentRun();
    const owned = isDnd5e ? quickPaths() : new Set();
    const quickLabel = def => def.group === "abilities"
      ? game.i18n.localize(CONFIG.DND5E?.abilities?.[def.key]?.abbreviation ?? def.key).toUpperCase()
      : t(`Quick.${def.key}`);
    const quickGroups = fx => ["vitals", "speed", "abilities"].map(group => ({
      label: t(`Quick.Group.${group}`),
      fields: quickFieldsFor(fx.type).filter(d => d.group === group)
        .map(d => ({ key: d.key, label: quickLabel(d), value: quickValue(fx, d) ?? "", text: !!d.text }))
    })).filter(g => g.fields.length);

    return {
      fixtures: this.test.setup.fixtures.map((fx, i) => ({
        i, alias: fx.alias, name: fx.name, type: fx.type,
        types: types.map(type => ({ type, label: game.i18n.localize(CONFIG.Actor.typeLabels?.[type] ?? type), selected: type === fx.type })),
        source: fx.source?.kind === "blank" || !fx.source ? null
          : { label: fx.source.label, copied: fx.source.kind === "data" },
        quick: isDnd5e ? quickGroups(fx) : null,
        // The quick boxes own their overrides; the free-form list shows the rest (j stays the real index).
        overrides: (fx.overrides ?? []).map((o, j) => ({ j, path: o.path, value: formatValue(o.value) }))
          .filter(o => !owned.has(o.path)),
        items: (fx.items ?? []).map((item, j) => ({
          j, alias: item.alias, label: item.source?.label ?? "?", copied: item.source?.kind === "data",
          overrides: (item.overrides ?? []).map((o, k) => ({ k, path: o.path, value: formatValue(o.value) }))
        })),
        slots: isDnd5e ? SLOT_KEYS.map(key => ({
          key, label: key === "pact" ? t("Editor.Pact") : key.replace("spell", ""),
          value: fx.spellSlots?.[key]?.value ?? "", max: fx.spellSlots?.[key]?.max ?? ""
        })) : null,
        effects: (fx.effects ?? []).map(id => ({ id, name: statusName(id) })),
        statuses: statuses.filter(s => !(fx.effects ?? []).includes(s.id)),
        token: fx.token, hasToken: !!fx.token
      })),
      steps: (this.test.steps ?? []).map((s, i) => {
        const expects = this.test.expect?.[s.id] ?? [];
        const expected = new Set(expects.map(e => e.path));
        return {
          i, n: i + 1, kind: s.kind, text: describeStep(s),
          rolls: (s.rolls ?? []).map(r => `${r.formula} = ${r.total ?? "?"} [${r.dice.map(d => d.results.map((v, j) => (d.dropped?.includes(j) ? `~${v}~` : v)).join(",")).join(" | ")}]`),
          answer: s.answer ? JSON.stringify(s.answer.values ?? {}) !== "{}" ? `${s.answer.button} ${JSON.stringify(s.answer.values)}` : s.answer.button : null,
          changes: Object.entries(s.changes ?? {}).map(([path, c]) => ({
            path, checked: expected.has(path), from: shortValue(c.from), to: shortValue(c.to)
          })),
          changeCount: Object.keys(s.changes ?? {}).length,
          changesOpen: this.openChanges.has(s.id),
          expects: expects.map((e, k) => {
            const { status, seen } = this.#expectStatus(i, e);
            return {
              k, path: e.path, value: formatValue(e.value), needsValue: !["exists", "absent"].includes(e.op),
              ops: OPS.map(op => ({ op, label: OP_LABELS[op], selected: op === e.op })),
              status, tooltip: this.#statusTooltip(status, seen)
            };
          })
        };
      }),
      recording: !!currentRecording(),
      problems: setupProblems(this.test.setup),
      pathListId: `${this.id}-paths`,
      dirty: this.dirty,
      busy: this.busy,
      run: run ? { mine: run.testId === this.testId, testName: run.testName, aliases: Object.entries(run.aliases ?? {}).map(([alias, uuid]) => ({ alias, uuid })) } : null
    };
  }

  // Listeners go on the window's root element once: it survives re-renders (only the part inside is replaced).
  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    const html = this.element;

    // Field edits update the working copy without re-rendering (focus and scroll stay put).
    html.addEventListener("change", ev => this.#onField(ev.target));

    // Path fields complete like an IDE: the shared datalist is refilled with the next segment on every keystroke.
    html.addEventListener("focusin", ev => {
      if (ev.target.matches("input[name=path], input[name=expPath]")) this.#suggest(ev.target);
    });
    html.addEventListener("input", ev => {
      if (ev.target.matches("input[name=path], input[name=expPath]")) this.#suggest(ev.target);
    });
    // <details> "toggle" doesn't bubble: listen in the capture phase to remember which change lists are open.
    html.addEventListener("toggle", ev => {
      const id = ev.target.closest?.("[data-step]") && this.test.steps?.[Number(ev.target.closest("[data-step]").dataset.step)]?.id;
      if (!id || !ev.target.matches("details.dxmt-step-changes")) return;
      if (ev.target.open) this.openChanges.add(id);
      else this.openChanges.delete(id);
    }, true);

    // Drops: an actor on a fixture sets where it comes from; an item adds it; an actor on empty space adds a fixture.
    html.addEventListener("dragover", ev => ev.preventDefault());
    html.addEventListener("drop", async ev => {
      ev.preventDefault();
      const dropped = await droppedDoc(ev);
      if (!dropped) return;
      const card = ev.target.closest(".dxmt-fixture");
      const fixtures = this.test.setup.fixtures;
      let fx = card ? fixtures[Number(card.dataset.fx)] : null;
      if (dropped.documentName === "Actor") {
        if (!fx) {
          fx = newFixture(dropped.doc.type, fixtures.map(f => f.alias));
          fixtures.push(fx);
        } else {
          stripQuickDefaults(fx);      // the dropped actor's own stats replace untouched blank-actor defaults
        }
        fx.source = sourceFor(dropped.doc, dropped.uuid);
        fx.type = dropped.doc.type;
      } else if (fx) {
        const alias = uniqueAlias(slug(dropped.doc.name), fx.items.map(item => item.alias));
        fx.items.push({ alias, source: sourceFor(dropped.doc, dropped.uuid), overrides: [] });
      } else {
        return ui.notifications.warn(t("Editor.DropItemOnActor"));
      }
      this.render();
    });
  }

  _onClose(options) {
    super._onClose(options);
    Hooks.off("dxmtRunChanged", this.runHook);
    Hooks.off("dxmtRecordingChanged", this.recHook);
  }

  /** Reads one changed input into the working copy. data-fx / data-item / data-ov locate it, name is the path. */
  #onField(el) {
    if (el.name && el.closest("[data-step]")) return this.#onExpectField(el);
    if (!el.name || !el.closest("[data-fx]")) return;
    const fx = this.test.setup.fixtures[Number(el.closest("[data-fx]").dataset.fx)];
    if (!fx) return;
    const itemEl = el.closest("[data-item]");
    const ovEl = el.closest("[data-ov]");
    const owner = itemEl ? fx.items[Number(itemEl.dataset.item)] : fx;

    if (ovEl) {
      const ov = owner.overrides[Number(ovEl.dataset.ov)];
      if (el.name === "path") ov.path = el.value.trim();
      else ov.value = parseValue(el.value);
    } else if (el.name === "addEffect") {
      if (el.value && !fx.effects.includes(el.value)) fx.effects.push(el.value);
      return this.render();
    } else if (el.name === "hasToken") {
      fx.token = el.checked ? { x: 1 + this.test.setup.fixtures.indexOf(fx) * 2, y: 1 } : null;
      return this.render();
    } else if (el.name.startsWith("quick.")) {
      const def = DND5E_QUICK.find(d => d.key === el.name.slice(6));
      if (def) setQuickValue(fx, def, el.value.trim() === "" ? null : el.value.trim());
    } else if (el.name.startsWith("spellSlots.")) {
      setPath(fx, el.name, el.value === "" ? null : Math.max(0, Number(el.value) || 0));
    } else if (el.name.startsWith("token.")) {
      setPath(fx, el.name, Math.max(0, Math.round(Number(el.value) || 0)));
    } else if (el.name === "alias") {
      owner.alias = el.value.trim();
      return this.render();
    } else if (el.name === "type") {
      fx.type = el.value;
      return this.render();
    } else if (el.name === "name") {
      fx.name = el.value.trim();
    }
    this.#markDirty();
  }

  /** Documents read for suggestions, by uuid, and blank actors' default data, by type. */
  #docCache = new Map();
  #blankCache = new Map();

  async #sourceData(source) {
    if (!source || source.kind === "blank") return null;
    if (source.kind === "data") return source.data;
    if (!this.#docCache.has(source.uuid)) this.#docCache.set(source.uuid, (await fromUuid(source.uuid))?.toObject() ?? null);
    return this.#docCache.get(source.uuid);
  }

  /** The data an override path field points into: the item's data, or the actor's (defaults + source + module flags). */
  async #pathEntries(input) {
    const fx = this.test.setup.fixtures[Number(input.closest("[data-fx]")?.dataset.fx)];
    if (!fx) return [];
    const itemEl = input.closest("[data-item]");
    if (itemEl) return flattenPaths(await this.#sourceData(fx.items[Number(itemEl.dataset.item)]?.source) ?? {});
    return flattenPaths(await this.#actorShape(fx));
  }

  /**
   * What an expected-value path can point into after step `index`: each fixture as {system, statuses, effects, items}
   * (from its setup, replaced by the live setup when this test's is built), every path the recording saw change
   * (with its recorded value), and "step." for the step's own record.
   */
  async #expectEntries(index) {
    const state = {};
    for (const fx of this.test.setup.fixtures) {
      const items = {};
      for (const item of fx.items ?? []) items[item.alias] = (await this.#sourceData(item.source))?.system ?? {};
      state[fx.alias] = { system: (await this.#actorShape(fx)).system ?? {}, statuses: [], effects: [], items };
    }
    const run = currentRun();
    if (run?.testId === this.testId) Object.assign(state, snapshotRun(run));
    const entries = flattenPaths(state);
    const known = new Set(entries.map(e => e.path));
    for (const step of (this.test.steps ?? []).slice(0, index + 1)) {
      for (const [path, change] of Object.entries(step.changes ?? {})) {
        if (!known.has(path)) { known.add(path); entries.push({ path, value: change.to, leaf: true }); }
      }
    }
    const { changes, ...record } = this.test.steps?.[index] ?? {};
    return [...entries, ...flattenPaths({ step: record }, "", [], true)];
  }

  async #actorShape(fx) {
    if (!this.#blankCache.has(fx.type)) {
      // Defaults of a new actor of this type, plus every field of the system's schema: fields without a default
      // (dnd5e speeds, for one) are missing from the data but are still worth suggesting.
      let blank = {};
      try { blank = new Actor.implementation({ name: "x", type: fx.type }).toObject(); } catch { /* unknown type */ }
      const skeleton = field => field?.fields
        ? Object.fromEntries(Object.entries(field.fields).map(([k, f]) => [k, skeleton(f)])) : null;
      const system = skeleton(CONFIG.Actor.dataModels?.[fx.type]?.schema);
      if (system) blank.system = foundry.utils.mergeObject(system, blank.system ?? {}, { inplace: false });
      this.#blankCache.set(fx.type, blank);
    }
    const data = foundry.utils.mergeObject(structuredClone(this.#blankCache.get(fx.type)), await this.#sourceData(fx.source) ?? {},
      { inplace: false });
    data.flags ??= {};
    for (const mod of game.modules) if (mod.active) data.flags[mod.id] ??= {};
    for (const key of ["_id", "_stats", "folder", "sort", "ownership", "items", "effects"]) delete data[key];
    return data;
  }

  async #suggest(input) {
    const isExpect = input.name === "expPath";
    const stepIndex = Number(input.closest("[data-step]")?.dataset.step);
    const entries = isExpect ? await this.#expectEntries(stepIndex) : await this.#pathEntries(input);
    const list = this.element.querySelector("datalist.dxmt-paths");
    if (!list || document.activeElement !== input) return;
    list.replaceChildren(...completePath(entries, input.value).map(e => {
      const option = document.createElement("option");
      option.value = e.leaf ? e.path : `${e.path}.`;
      option.label = valueHint(e);
      return option;
    }));
    // The value field shows what the path holds now (or, for an expectation, what the recording saw), as a hint.
    const row = input.closest(isExpect ? "[data-exp]" : "[data-ov]");
    const valueInput = row?.querySelector(isExpect ? "input[name=expValue]" : "input[name=value]");
    const path = input.value.trim();
    const recorded = isExpect ? recordedValue(this.test.steps, stepIndex, path) : { known: false };
    const hit = recorded.known ? { leaf: true, value: recorded.value } : entries.find(e => e.path === path);
    if (valueInput) valueInput.placeholder = hit?.leaf ? valueHint(hit) : game.i18n.localize("DXMT.Editor.ValuePlaceholder");
  }

  /** ✓ / ✗ / ? for one expectation, against what the recording saw at its step. */
  #expectStatus(stepIndex, exp) {
    const recorded = recordedValue(this.test.steps ?? [], stepIndex, exp.path ?? "");
    if (!exp.path || (!recorded.known && !["exists", "absent"].includes(exp.op))) return { status: "unknown", seen: "" };
    const pass = checkValue(recorded.known ? recorded.value : undefined, exp.op, exp.value);
    return { status: pass ? "pass" : "fail", seen: recorded.known ? valueHint({ leaf: true, value: recorded.value }) : "–" };
  }

  #refreshExpectRow(row) {
    const stepIndex = Number(row.closest("[data-step]").dataset.step);
    const step = this.test.steps[stepIndex];
    const exp = this.test.expect?.[step.id]?.[Number(row.dataset.exp)];
    if (!exp) return;
    const { status, seen } = this.#expectStatus(stepIndex, exp);
    const icon = row.querySelector(".dxmt-exp-status");
    icon.className = `dxmt-exp-status dxmt-${status}`;
    icon.dataset.tooltip = this.#statusTooltip(status, seen);
  }

  #statusTooltip(status, seen) {
    return status === "unknown" ? t("Expect.Unknown") : t(status === "pass" ? "Expect.Pass" : "Expect.Fail", { value: seen });
  }

  /** Expected-value fields: a tick on a changed value, or a path / check / value of an expectation row. */
  #onExpectField(el) {
    const stepIndex = Number(el.closest("[data-step]").dataset.step);
    const step = this.test.steps?.[stepIndex];
    if (!step) return;
    if (el.name === "expectChange") {
      this.test.expect = toggleExpectation(this.test.expect, step.id, el.dataset.path, step.changes?.[el.dataset.path]?.to ?? null);
      this.openChanges.add(step.id);
      return this.render();
    }
    const row = el.closest("[data-exp]");
    const exp = row && this.test.expect?.[step.id]?.[Number(row.dataset.exp)];
    if (!exp) return;
    if (el.name === "expPath") exp.path = el.value.trim();
    else if (el.name === "expValue") exp.value = parseValue(el.value);
    else if (el.name === "expOp") {
      exp.op = el.value;
      return this.render();               // exists / absent hide the value field
    }
    this.#refreshExpectRow(row);          // no re-render while typing: focus stays where it is
    this.#markDirty();
  }

  #markDirty() {
    this.element.querySelector(".dxmt-dirty")?.toggleAttribute("hidden", !this.dirty);
  }

  #fx(target) {
    return this.test.setup.fixtures[Number(target.closest("[data-fx]").dataset.fx)];
  }

  static #onAddFixture(event, target) {
    const fixtures = this.test.setup.fixtures;
    const fx = newFixture(target.dataset.type, fixtures.map(f => f.alias));
    if (game.system.id === "dnd5e") applyQuickDefaults(fx);
    fixtures.push(fx);
    this.render();
  }

  static #onRemoveFixture(event, target) {
    this.test.setup.fixtures.splice(Number(target.closest("[data-fx]").dataset.fx), 1);
    this.render();
  }

  static #onClearSource(event, target) {
    this.#fx(target).source = { kind: "blank" };
    this.render();
  }

  static #onRemoveItem(event, target) {
    this.#fx(target).items.splice(Number(target.closest("[data-item]").dataset.item), 1);
    this.render();
  }

  static #onAddOverride(event, target) {
    const fx = this.#fx(target);
    const itemEl = target.closest("[data-item]");
    (itemEl ? fx.items[Number(itemEl.dataset.item)] : fx).overrides.push({ path: "", value: null });
    this.render();
  }

  static #onRemoveOverride(event, target) {
    const fx = this.#fx(target);
    const itemEl = target.closest("[data-item]");
    (itemEl ? fx.items[Number(itemEl.dataset.item)] : fx).overrides.splice(Number(target.closest("[data-ov]").dataset.ov), 1);
    this.render();
  }

  static #onRemoveEffect(event, target) {
    const fx = this.#fx(target);
    fx.effects = fx.effects.filter(id => id !== target.dataset.id);
    this.render();
  }

  /** Writes this test into the freshest copy of the suite. Refused if someone else changed this test meanwhile. */
  static async #onSave() {
    try {
      const suite = await loadSuite(this.moduleId);
      const onDisk = suite.tests.find(x => x.id === this.testId);
      if (!onDisk) throw new Error(t("Editor.Missing"));
      if (serializeSuite(onDisk) !== serializeSuite(this.saved)) throw new Error(t("Editor.ChangedElsewhere"));
      await saveSuite(this.moduleId, replaceTest(suite, this.test));
      this.saved = structuredClone(this.test);
      ui.notifications.info(t("Editor.Saved", { name: escapeHTML(this.test.name) }));
      Hooks.callAll("dxmtSuiteChanged", this.moduleId);
    } catch (err) {
      console.error(`${MODULE_ID} |`, err);
      ui.notifications.error(err.message);
    }
    this.render();
  }

  static async #onBuild() {
    if (this.busy) return;
    this.busy = true;
    this.render();
    try {
      await buildSetup(this.test, this.moduleId);
      ui.notifications.info(t("Setup.Built", { name: escapeHTML(this.test.name) }));
    } catch (err) {
      console.error(`${MODULE_ID} |`, err);
      ui.notifications.error(err.message);
    }
    this.busy = false;
    this.render();
  }

  /** Runs the working copy, so changes can be tried before they're saved. */
  static async #onRun() {
    if (this.busy) return;
    this.busy = true;
    this.render();
    try {
      const { ResultsApp } = await import("./results-app.js");
      await ResultsApp.run([this.test], this.moduleId);
    } finally {
      this.busy = false;
      this.render();
    }
  }

  static async #onRecord() {
    try {
      await RecorderBar.record(this.test, this.moduleId);
    } catch (err) {
      ui.notifications.error(err.message);
    }
  }

  static #onRemoveStep(event, target) {
    this.test.steps.splice(Number(target.closest("[data-step]").dataset.step), 1);
    this.test.expect = pruneExpectations(this.test.expect, this.test.steps);
    this.render();
  }

  static #onAddExpect(event, target) {
    const step = this.test.steps[Number(target.closest("[data-step]").dataset.step)];
    this.test.expect ??= {};
    (this.test.expect[step.id] ??= []).push({ path: "", op: "eq", value: null });
    this.render();
  }

  static #onRemoveExpect(event, target) {
    const step = this.test.steps[Number(target.closest("[data-step]").dataset.step)];
    this.test.expect[step.id]?.splice(Number(target.closest("[data-exp]").dataset.exp), 1);
    this.test.expect = pruneExpectations(this.test.expect, this.test.steps);
    this.render();
  }

  static async #onClearSteps() {
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: "DXMT.Editor.ClearSteps" },
      content: `<p>${t("Editor.ClearStepsConfirm", { count: this.test.steps?.length ?? 0 })}</p>`,
      rejectClose: false
    });
    if (!ok) return;
    this.test.steps = [];
    this.test.expect = {};
    this.render();
  }

  static async #onTeardown() {
    if (this.busy) return;
    this.busy = true;
    this.render();
    await teardown();
    this.busy = false;
    this.render();
  }
}
