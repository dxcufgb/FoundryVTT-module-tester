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
import { describeStep, D20_TYPES, setDieResult, setAdvantage, setCritical } from "../step-rules.js";
import { PASSES, proposeOptimisations, applyOptimisations } from "../optimiser.js";
import { currentRecording, snapshotRun } from "../recorder.js";
import { OPS, OP_LABELS, checkValue, getPath, recordedValue, toggleExpectation, pruneExpectations, isExternal } from "../expect-rules.js";
import { externalEntries } from "../world-checks.js";
import { pickElement } from "../ui.js";
import {
  ADDABLE, ROLL_TYPES, fieldsFor, newStep, setStepField, toggleInList, moveStep, addDie, removeDie, encodeItemRef
} from "../step-forms.js";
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
      dxmtOptimise: TestEditor.#onOptimise,
      dxmtUndoOptimise: TestEditor.#onUndoOptimise,
      dxmtToggleEdit: TestEditor.#onToggleEdit,
      dxmtMoveStep: TestEditor.#onMoveStep,
      dxmtAddStep: TestEditor.#onAddStep,
      dxmtAddChange: TestEditor.#onAddChange,
      dxmtRemoveChange: TestEditor.#onRemoveChange,
      dxmtRemoveExpect: TestEditor.#onRemoveExpect,
      dxmtPickElement: TestEditor.#onPickElement,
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
    this.openEdit = new Set();      // step ids whose edit form is open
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
        effects: (fx.effects ?? []).map(e => typeof e === "string" ? { id: e, name: statusName(e) } : { id: e.name, name: e.name }),
        statuses: statuses.filter(s => !(fx.effects ?? []).includes(s.id)),
        token: fx.token, hasToken: !!fx.token
      })),
      addOps: ADDABLE.map(op => ({ op, label: t(`StepOp.${op}`) })),
      steps: await Promise.all((this.test.steps ?? []).map(async (s, i) => {
        const expects = this.test.expect?.[s.id] ?? [];
        const editing = this.openEdit.has(s.id);
        const expected = new Set(expects.map(e => e.path));
        const prev = this.test.steps[i - 1];
        return {
          i, n: i + 1, kind: s.kind, text: describeStep(s), first: i === 0, last: i === this.test.steps.length - 1,
          editing, form: editing ? await this.#stepForm(s) : null,
          dieFaces: [4, 6, 8, 10, 12, 20, 100],
          // Roll steps can be steered: the replay feeds in these dice, so editing them decides the outcome.
          roll: s.op === "roll" ? {
            d20: D20_TYPES.has(s.type), damage: s.type === "damage", random: !!s.random,
            modes: [[0, "Normal"], [1, "Advantage"], [-1, "Disadvantage"]].map(([v, key]) => ({
              v, label: t(`Roll.${key}`), selected: (s.advantageMode ?? 0) === v
            })),
            critical: s.critical ?? (prev?.op === "dialog" && prev.answer?.button === "critical"),
            rolls: (s.rolls ?? []).map((r, ri) => ({
              ri, formula: r.formula, total: r.total,
              dice: r.dice.map((d, di) => ({
                di, faces: d.faces, results: d.results.map((v, k) => ({ k, v, dropped: d.dropped?.includes(k) }))
              }))
            }))
          } : null,
          answer: s.answer ? JSON.stringify(s.answer.values ?? {}) !== "{}" ? `${s.answer.button} ${JSON.stringify(s.answer.values)}` : s.answer.button : null,
          changes: Object.entries(s.changes ?? {}).map(([path, c]) => ({
            path, checked: expected.has(path), from: shortValue(c?.from), to: shortValue(c?.to)
          })),
          changeCount: Object.keys(s.changes ?? {}).length,
          changesOpen: this.openChanges.has(s.id),
          expects: expects.map((e, k) => {
            const st = this.#expectStatus(i, e);
            return {
              k, path: e.path, value: formatValue(e.value), needsValue: !["exists", "absent", "changed"].includes(e.op),
              ops: OPS.map(op => ({ op, label: OP_LABELS[op], selected: op === e.op })),
              status: st.status, tooltip: this.#statusTooltip(st)
            };
          })
        };
      })),
      recording: !!currentRecording(),
      canUndoOptimise: !!this.beforeOptimise,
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
    const pathFields = "input[name=path], input[name=expPath], input[name=chgPath]";
    html.addEventListener("focusin", ev => {
      if (ev.target.matches(pathFields)) this.#suggest(ev.target);
    });
    html.addEventListener("input", ev => {
      if (ev.target.matches(pathFields)) this.#suggest(ev.target);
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

  /**
   * The items a step can name on a fixture's actor: its own aliased items, then the items its source actor comes
   * with (by id and name). Each with its activities ({id, type, name}).
   */
  async #itemsFor(alias) {
    const fx = this.test.setup.fixtures.find(f => f.alias === alias);
    if (!fx) return [];
    const activities = data => Object.entries(data?.system?.activities ?? {})
      .map(([id, a]) => ({ id, type: a.type, name: a.name || a.type }));
    const out = [];
    for (const item of fx.items ?? []) {
      const data = await this.#sourceData(item.source);
      out.push({ value: encodeItemRef({ alias: item.alias }), label: `${item.alias} (${data?.name ?? "?"})`, activities: activities(data) });
    }
    for (const item of (await this.#sourceData(fx.source))?.items ?? []) {
      out.push({ value: encodeItemRef({ id: item._id, name: item.name }), label: item.name, activities: activities(item) });
    }
    return out;
  }

  /** Input descriptors for a step's edit form (see step-forms.js FIELDS). */
  async #stepForm(step) {
    const fixtures = this.test.setup.fixtures;
    const option = (value, label, current) => ({ value, label, selected: String(current ?? "") === String(value) });
    const actorOpts = cur => [option("", "—", cur), ...fixtures.map(f => option(f.alias, `${f.alias}${f.name ? ` (${f.name})` : ""}`, cur))];
    const tokenAliases = fixtures.filter(f => f.token).map(f => f.alias);
    const items = await this.#itemsFor(step.actor);
    const itemValue = encodeItemRef(step.item);
    const form = [];
    for (const f of fieldsFor(step)) {
      const value = getPath(step, f.key);
      const field = { key: f.key, type: f.type, label: t(`StepField.${f.key}`), kind: "select", value };
      switch (f.type) {
        case "actor": field.options = actorOpts(value); break;
        case "token": field.options = [option("", "—", value), ...tokenAliases.map(a => option(a, a, value))]; break;
        case "tokens":
          field.kind = "checks";
          field.options = tokenAliases.map(a => ({ value: a, label: a, checked: (value ?? []).includes(a) }));
          field.empty = !tokenAliases.length;
          break;
        case "item": {
          field.options = [option("", "—", itemValue), ...items.map(i => option(i.value, i.label, itemValue))];
          if (itemValue && !items.some(i => i.value === itemValue)) field.options.push(option(itemValue, `${step.item.alias ?? step.item.name} (?)`, itemValue));
          break;
        }
        case "activity": {
          const acts = items.find(i => i.value === itemValue)?.activities ?? [];
          const cur = step.activity?.id ?? "";
          field.options = [option("", "—", cur), ...acts.map(a => option(`${a.id}|${a.type}|${a.name}`, `${a.name} (${a.type})`, cur ? `${cur}|${step.activity.type}|${step.activity.name}` : ""))];
          for (const o of field.options) o.selected = o.value.split("|")[0] === cur;
          break;
        }
        case "rollType": field.options = ROLL_TYPES.map(r => option(r, t(`RollType.${r}`), value)); break;
        case "skill": field.options = Object.entries(CONFIG.DND5E?.skills ?? {}).map(([k, s]) => option(k, game.i18n.localize(s.label), value)); break;
        case "ability": field.options = Object.entries(CONFIG.DND5E?.abilities ?? {}).map(([k, a]) => option(k, game.i18n.localize(a.label), value)); break;
        case "status": field.options = CONFIG.statusEffects.map(s => option(s.id, game.i18n.localize(s.name ?? s.id), value)); break;
        case "slot": field.options = [option("", "—", value), ...SLOT_KEYS.map(k => option(k, k === "pact" ? t("Editor.Pact") : k.replace("spell", t("StepField.level") + " "), value))]; break;
        case "number": field.kind = "number"; break;
        case "bool": field.kind = "checkbox"; break;
        case "changes":
          field.kind = "changes";
          field.rows = Object.entries(value ?? {}).map(([path, v], k) => ({ k, path, value: formatValue(v) }));
          break;
        default: field.kind = "text";
      }
      form.push(field);
    }
    return form;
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
    let entries;
    if (isExpect) entries = [...await this.#expectEntries(stepIndex), ...externalEntries(input.value.trim())];
    else if (input.name === "chgPath") {
      // A sheet-edit step's paths point into its actor's data.
      const fx = this.test.setup.fixtures.find(f => f.alias === this.test.steps[stepIndex]?.actor);
      entries = fx ? flattenPaths(await this.#actorShape(fx)) : [];
    } else entries = await this.#pathEntries(input);
    const list = this.element.querySelector("datalist.dxmt-paths");
    if (!list || document.activeElement !== input) return;
    list.replaceChildren(...completePath(entries, input.value).map(e => {
      const option = document.createElement("option");
      option.value = e.leaf ? e.path : `${e.path}.`;
      option.label = valueHint(e);
      return option;
    }));
    // The value field shows what the path holds now (or, for an expectation, what the recording saw), as a hint.
    const row = input.closest("[data-exp], [data-ov], [data-chg]");
    const valueInput = row?.querySelector("input[name=expValue], input[name=value], input[name=chgValue]");
    const path = input.value.trim();
    const recorded = isExpect ? recordedValue(this.test.steps, stepIndex, path) : { known: false };
    const hit = recorded.known ? { leaf: true, value: recorded.value } : entries.find(e => e.path === path);
    if (valueInput) valueInput.placeholder = hit?.leaf ? valueHint(hit) : game.i18n.localize("DXMT.Editor.ValuePlaceholder");
  }

  /** ✓ / ✗ / ? for one expectation, against what the recording saw at its step. */
  #expectStatus(stepIndex, exp) {
    if (isExternal(exp.path)) return { status: "unknown", seen: "", external: true };
    const recorded = recordedValue(this.test.steps ?? [], stepIndex, exp.path ?? "");
    if (!exp.path || exp.op === "changed" || (!recorded.known && !["exists", "absent"].includes(exp.op))) return { status: "unknown", seen: "" };
    const pass = checkValue(recorded.known ? recorded.value : undefined, exp.op, exp.value);
    return { status: pass ? "pass" : "fail", seen: recorded.known ? valueHint({ leaf: true, value: recorded.value }) : "–" };
  }

  #refreshExpectRow(row) {
    const stepIndex = Number(row.closest("[data-step]").dataset.step);
    const step = this.test.steps[stepIndex];
    const exp = this.test.expect?.[step.id]?.[Number(row.dataset.exp)];
    if (!exp) return;
    const st = this.#expectStatus(stepIndex, exp);
    const icon = row.querySelector(".dxmt-exp-status");
    icon.className = `dxmt-exp-status dxmt-${st.status}`;
    icon.dataset.tooltip = this.#statusTooltip(st);
  }

  #statusTooltip({ status, seen, external }) {
    if (external) return t("Expect.External");
    return status === "unknown" ? t("Expect.Unknown") : t(status === "pass" ? "Expect.Pass" : "Expect.Fail", { value: seen });
  }

  /** Step fields: roll steering, a tick on a changed value, or a path / check / value of an expectation row. */
  #onExpectField(el) {
    const stepIndex = Number(el.closest("[data-step]").dataset.step);
    const step = this.test.steps?.[stepIndex];
    if (!step) return;
    // Hand edits of a step's own fields (the edit form).
    if (el.name === "stepField") {
      if (el.dataset.type === "activity") {
        const [id, type, ...name] = el.value.split("|");
        setStepField(step, el.dataset.key, "activity", id, id ? { id, type, name: name.join("|") } : null);
      } else {
        setStepField(step, el.dataset.key, el.dataset.type, el.type === "checkbox" ? el.checked : el.value.trim());
      }
      return this.render();
    }
    if (el.name === "stepCheck") { toggleInList(step, el.dataset.key, el.value, el.checked); return this.render(); }
    if (el.name === "chgPath" || el.name === "chgValue") {
      const entries = Object.entries(step.values ?? {});
      const row = entries[Number(el.closest("[data-chg]").dataset.chg)];
      if (!row) return;
      if (el.name === "chgPath") row[0] = el.value.trim();
      else row[1] = parseValue(el.value);
      step.values = Object.fromEntries(entries);
      // A finished path (change fires on leaving the field) updates the step's summary; values don't need it.
      return el.name === "chgPath" ? this.render() : this.#markDirty();
    }
    if (el.name === "rollAddDie") { addDie(step, el.value); return this.render(); }
    if (el.name === "rollDie") {
      const [r, d, k] = ["r", "d", "k"].map(x => Number(el.dataset[x]));
      if (el.value.trim() === "") removeDie(step, r, d, k);       // an emptied box removes that die
      else setDieResult(step, r, d, k, el.value);
      return this.render();
    }
    if (el.name === "rollMode") { setAdvantage(step, Number(el.value)); return this.render(); }
    if (el.name === "rollCritical") { setCritical(step, el.checked); return this.render(); }
    if (el.name === "rollRandom") {
      if (el.checked) step.random = true; else delete step.random;
      return this.render();
    }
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
    fx.effects = fx.effects.filter(e => (typeof e === "string" ? e : e.name) !== target.dataset.id);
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
      this.beforeOptimise = null;           // saved: the optimised version is the test now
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

  /** Lists what the optimiser proposes, grouped by pass, each with a tick box; applies the ticked ones. */
  static async #onOptimise() {
    const proposals = proposeOptimisations(this.test);
    if (!proposals.length) return ui.notifications.info(t("Optimise.Nothing"));
    const groups = PASSES.map(pass => ({ pass, items: proposals.filter(p => p.pass === pass) })).filter(g => g.items.length);
    const content = groups.map(g => `
      <fieldset class="dxmt-opt-group"><legend>${t(`Optimise.Pass.${g.pass}`)}</legend>
        <p class="dxmt-hint">${t(`Optimise.Hint.${g.pass}`)}</p>
        ${g.items.map(p => `<label><input type="checkbox" name="${p.id}" ${p.checked ? "checked" : ""}> ${escapeHTML(p.text)}</label>`).join("")}
      </fieldset>`).join("");
    const picked = await foundry.applications.api.DialogV2.prompt({
      window: { title: "DXMT.Optimise.Title", icon: "fa-solid fa-wand-magic-sparkles" },
      classes: ["dxmt-optimise"],
      position: { width: 560 },
      content: `<div class="dxmt-opt">${content}</div>`,
      ok: {
        label: "DXMT.Optimise.Apply", icon: "fa-solid fa-check",
        callback: (ev, button) => new Set(proposals.filter(p => button.form.elements[p.id]?.checked).map(p => p.id))
      },
      rejectClose: false
    }).catch(() => null);
    if (!picked?.size) return;
    this.beforeOptimise = structuredClone(this.test);
    this.test = applyOptimisations(this.test, proposals, picked);
    ui.notifications.info(t("Optimise.Applied", { count: picked.size }));
    this.render();
  }

  static #onUndoOptimise() {
    if (!this.beforeOptimise) return;
    this.test = this.beforeOptimise;
    this.beforeOptimise = null;
    this.render();
  }

  static #onToggleEdit(event, target) {
    const id = this.test.steps[Number(target.closest("[data-step]").dataset.step)]?.id;
    if (!id) return;
    if (this.openEdit.has(id)) this.openEdit.delete(id); else this.openEdit.add(id);
    this.render();
  }

  static #onMoveStep(event, target) {
    moveStep(this.test.steps, Number(target.closest("[data-step]").dataset.step), Number(target.dataset.dir));
    this.render();
  }

  /** Adds a step of the picked type at the end, with its form open. */
  static #onAddStep(event, target) {
    const op = target.closest(".dxmt-add-step")?.querySelector("select[name=addOp]")?.value;
    if (!op) return;
    const fixtures = this.test.setup.fixtures;
    const step = newStep(op, foundry.utils.randomID(8), {
      actor: fixtures[0]?.alias ?? null, token: fixtures.find(f => f.token)?.alias ?? null
    });
    this.test.steps.push(step);
    this.openEdit.add(step.id);
    this.render();
  }

  static #onAddChange(event, target) {
    const step = this.test.steps[Number(target.closest("[data-step]").dataset.step)];
    step.values ??= {};
    let n = 1;
    while (`new.path${n}` in step.values) n++;
    step.values[`new.path${n}`] = null;
    this.render();
  }

  static #onRemoveChange(event, target) {
    const step = this.test.steps[Number(target.closest("[data-step]").dataset.step)];
    const entries = Object.entries(step.values ?? {});
    entries.splice(Number(target.closest("[data-chg]").dataset.chg), 1);
    step.values = Object.fromEntries(entries);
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

  /** Fills an expectation from an element the user clicks in another window: its screen path, "contains" its text. */
  static async #onPickElement(event, target) {
    const step = this.test.steps[Number(target.closest("[data-step]").dataset.step)];
    const exp = this.test.expect?.[step.id]?.[Number(target.closest("[data-exp]").dataset.exp)];
    if (!exp) return;
    ui.notifications.info(t("Expect.PickHint"));
    await this.minimize();                 // out of the way of the window being checked
    const picked = await pickElement();
    await this.maximize();
    if (!picked) return;
    exp.path = picked.path;
    if (["eq", "ne", "exists", "absent"].includes(exp.op) || exp.value === null || exp.value === "") {
      exp.op = "contains";
      exp.value = picked.text;
    }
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
