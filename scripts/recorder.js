// Records what the GM does to a built setup as test steps, by listening to hooks (never mouse positions).
// Events come in bursts (an attack: the use, its dialog, the roll, chat). A burst ends when nothing has happened for
// SETTLE ms and no tracked dialog is open; then the watched state is snapshotted and the diff goes on the burst's
// last step. Sheet edits and status changes count as actions only outside an activity or roll burst; inside one
// they are consequences and show up in the diff.
import { MODULE_ID } from "./suite.js";
import { currentRun, trackInRun } from "./fixtures.js";
import { cleanDocData, slug, uniqueAlias } from "./fixture-rules.js";
import { plainData, snapshotDiff, reverseAliases, rollRecord, cleanChanges } from "./step-rules.js";
import { clickTarget } from "./ui.js";

const SETTLE = 400;
const HEADER_ACTIONS = new Set(["close", "toggleControls", "minimize", "maximize", "copyUuid", "configureSheet"]);
const OWN_APPS = /^(SuiteApp|TestEditor|RecorderBar)$/;

let active = null;

export const currentRecording = () => active;

/**
 * The watched state of a built setup: each fixture actor as {system, statuses, effects, items, token: {x, y}}, keyed by
 * alias (token: its grid square, for a placed fixture).
 * Items are keyed by their alias, else by a slug of their name. This is the shape expectation paths point into.
 */
export function snapshotRun(run) {
  const alias = reverseAliases(run.aliases);
  const snap = {};
  for (const [name, uuid] of Object.entries(run.aliases)) {
    if (name.includes(".")) continue;
    const actor = fromUuidSync(uuid);
    if (!actor) continue;
    const items = {};
    const used = [];
    for (const item of actor.items) {
      const key = alias.get(item.uuid)?.split(".").pop() ?? uniqueAlias(slug(item.name), used);
      used.push(key);
      items[key] = plainData(item.system);
    }
    // Where its token stands, in grid squares: a push, a teleport or a redirected attack shows only here.
    const token = fromUuidSync(run.aliases[`${name}.token`] ?? "");
    const size = canvas?.grid?.size || 100;
    snap[name] = {
      system: plainData(actor.system),
      statuses: [...actor.statuses].sort(),
      effects: actor.effects.map(e => e.name).sort(),
      items,
      // A token now played by another actor (dnd5e's transform, polymorph): that actor's name, under the token.
      ...(token ? { token: { x: Math.round(token.x / size), y: Math.round(token.y / size),
        ...(token.actorId && token.actorId !== actor.id ? { actor: game.actors?.get(token.actorId)?.name ?? token.actorId } : {}) } } : {})
    };
  }
  // How many tokens the run's scene has: a summon or a transformation into a new creature shows only here. And where
  // every token that isn't a fixture's stands (a summon, a proxy an ability moves), keyed by a slug of its name
  // (spectral-mind, spectral-mind2, … in scene order). Expect these with "changed": a summon lands where it can.
  const fixtureTokens = new Set(Object.entries(run.aliases).filter(([k]) => k.endsWith(".token")).map(([, uuid]) => uuid));
  const scene = fromUuidSync([...fixtureTokens][0] ?? "")?.parent;
  if (scene && !("scene" in snap)) {
    snap.scene = { tokens: scene.tokens.size };
    const size = scene.grid?.size || 100;
    const others = {};
    for (const t of scene.tokens) {
      if (fixtureTokens.has(t.uuid)) continue;
      others[uniqueAlias(slug(t.name), Object.keys(others))] = { x: Math.round(t.x / size), y: Math.round(t.y / size) };
    }
    if (Object.keys(others).length) snap.scene.others = others;
  }
  return snap;
}

export class Recording {
  constructor(test, moduleId) {
    this.test = test;
    this.moduleId = moduleId;
    this.steps = [];
    this.paused = false;
    this.run = currentRun();
    this.alias = reverseAliases(this.run.aliases);
    this.hooks = [];
    this.timer = null;
    this.inAction = false;           // the current burst started with an activity use or a roll
    this.burstStart = 0;             // index of the first step in the current burst
    this.pendingRolls = [];          // [{step, rolls}] read once the burst settles (rolls are evaluated by then)
    this.useSteps = new Map();       // activity uuid -> its useActivity step, until postUseActivity fills the usage
    this.dialogs = new Set();
    this.snapshot = null;
    this.combats = new Set();        // ids of the combats this recording started (their turns are steps)
  }

  // ---- lifecycle

  async start() {
    this.snapshot = this.#takeSnapshot();
    const on = (name, fn) => this.hooks.push([name, Hooks.on(name, (...args) => {
      if (this.paused) return;
      try { fn.apply(this, args); } catch (err) { console.error(`${MODULE_ID} | recorder ${name}`, err); }
    })]);
    on("dnd5e.preUseActivity", this.#onPreUse);
    on("dnd5e.postUseActivity", this.#onPostUse);
    on("dnd5e.postRollConfiguration", this.#onRoll);
    on("targetToken", this.#onTarget);
    on("updateToken", this.#onMove);
    on("updateActor", (doc, changes, options, userId) => this.#onUpdate(doc, null, changes, userId));
    on("updateItem", (doc, changes, options, userId) => doc.parent && this.#onUpdate(doc.parent, doc, changes, userId));
    on("createItem", this.#onCreateItem);
    on("deleteItem", this.#onDeleteItem);
    on("createActiveEffect", (doc, options, userId) => this.#onEffect(doc, true, userId));
    on("deleteActiveEffect", (doc, options, userId) => this.#onEffect(doc, false, userId));
    on("renderApplicationV2", this.#onRender);
    on("closeApplicationV2", app => { if (this.dialogs.delete(app)) this.#touch(); });
    on("createChatMessage", this.#onChat);
    on("createMeasuredTemplate", doc => { trackInRun(doc.uuid); this.#onTemplate(doc); });
    on("createCombat", doc => trackInRun(doc.uuid));
    on("updateCombat", this.#onCombat);
    on("dnd5e.restCompleted", (actor, result) => {
      const alias = this.#aliasOf(actor);
      if (!alias) return;
      this.inAction = true;
      // Dice rolled after it (a feature that spends Hit Dice when the rest ends) are logged on it, like a use's.
      this.diceStep = this.#push({ kind: "action", op: "rest", actor: alias, rest: result?.longRest ? "long" : "short" });
    });
    on("deleteCombat", combat => this.combats.delete(combat.id) && this.#push({ kind: "action", op: "combat", do: "end" }));
    // Buttons in module windows (data-action). Capture phase: the step is in before whatever the click opens.
    this.onClick = event => {
      if (this.paused) return;
      const target = clickTarget(event.target);
      if (target) this.#push({ kind: "action", op: "click", ...target });
    };
    document.addEventListener("click", this.onClick, true);
    // A left click on the canvas while something asks for one (more listeners than when the recording started: a
    // teleport's destination, a wall's points) answers the latest use: logged on its step in grid squares (`clicks`),
    // and sent to the canvas again in the replay. Plain clicks (selecting a token) aren't.
    this.onCanvasClick = ev => {
      if (this.paused || ev.button !== 0 || canvas.stage.listenerCount("pointerdown") <= this.canvasListeners) return;
      const use = this.steps.findLast(s => s.op === "useActivity");
      if (!use) return;
      const p = ev.getLocalPosition(canvas.stage), size = canvas.grid?.size || 100;
      (use.clicks ??= []).push({ x: Math.round(p.x / size * 100) / 100, y: Math.round(p.y / size * 100) / 100 });
    };
    canvas.stage?.on("pointerdown", this.onCanvasClick);
    this.canvasListeners = canvas.stage?.listenerCount("pointerdown") ?? 0;
    // Every die rolled from now on comes through here (a module's plain formula rolls too, which no dnd5e hook shows),
    // and is logged on the activity use it follows, so the replay can serve the same dice in the same order.
    this.prevMethod = CONFIG.Dice.fulfillment.defaultMethod;
    CONFIG.Dice.fulfillment.methods.dxmtRecord = { label: "Module Tester (recording)", interactive: false, handler: term => this.#onDie(term) };
    CONFIG.Dice.fulfillment.defaultMethod = "dxmtRecord";
    active = this;
    Hooks.callAll("dxmtRecordingChanged", this);
  }

  pause() { this.#closeBurst(); this.paused = true; Hooks.callAll("dxmtRecordingChanged", this); }
  resume() { this.paused = false; this.snapshot = this.#takeSnapshot(); Hooks.callAll("dxmtRecordingChanged", this); }

  checkpoint(label = "") {
    this.#closeBurst();
    this.#push({ kind: "checkpoint", op: "checkpoint", label });
    this.#closeBurst();
  }

  /** Ends the recording and returns its steps. */
  stop() {
    this.#closeBurst();
    for (const [name, id] of this.hooks) Hooks.off(name, id);
    this.hooks = [];
    document.removeEventListener("click", this.onClick, true);
    canvas.stage?.off("pointerdown", this.onCanvasClick);
    if (CONFIG.Dice.fulfillment.defaultMethod === "dxmtRecord") CONFIG.Dice.fulfillment.defaultMethod = this.prevMethod;
    delete CONFIG.Dice.fulfillment.methods.dxmtRecord;
    active = null;
    Hooks.callAll("dxmtRecordingChanged", null);
    return this.steps;
  }

  // ---- helpers

  #aliasOf(doc) { return doc ? this.alias.get(doc.uuid) ?? null : null; }

  /** An item as a step names it: its alias, or its id and name (stable for items that came with a source actor). */
  #itemRef(item) {
    const alias = this.#aliasOf(item);
    return alias ? { alias: alias.split(".").pop() } : { id: item.id, name: item.name };
  }

  #activityRef(activity) {
    return { id: activity.id, type: activity.type, name: activity.name };
  }

  #targets() {
    return [...game.user.targets].map(t => this.#aliasOf(t.document)?.replace(/\.token$/, "")).filter(Boolean);
  }

  #push(step) {
    step.id = foundry.utils.randomID(8);
    this.steps.push(step);
    this.#touch();
    Hooks.callAll("dxmtRecordingChanged", this);
    return step;
  }

  #touch() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => (this.dialogs.size ? this.#touch() : this.#closeBurst()), SETTLE);
  }

  #takeSnapshot() {
    return snapshotRun(this.run);
  }

  #closeBurst() {
    clearTimeout(this.timer);
    this.timer = null;
    for (const { step, rolls } of this.pendingRolls) step.rolls = rolls.filter(r => r._evaluated).map(rollRecord);
    this.pendingRolls = [];
    const last = this.steps.at(-1);
    if (last && this.steps.length > this.burstStart) {
      const next = this.#takeSnapshot();
      const changes = snapshotDiff(this.snapshot, next);
      if (Object.keys(changes).length) last.changes = changes;
      this.snapshot = next;
    }
    this.burstStart = this.steps.length;
    this.inAction = false;
    Hooks.callAll("dxmtRecordingChanged", this);
  }

  // ---- hook handlers (called with `this` bound to the recording)

  #onPreUse(activity) {
    const actor = this.#aliasOf(activity.actor);
    if (!actor) return;
    this.inAction = true;
    const step = this.#push({
      kind: "action", op: "useActivity", actor, item: this.#itemRef(activity.item),
      activity: this.#activityRef(activity), targets: this.#targets()
    });
    this.useSteps.set(activity.uuid, step);
    this.diceStep = step;
  }

  #onPostUse(activity, usage) {
    const step = this.useSteps.get(activity.uuid);
    if (!step) return;
    this.useSteps.delete(activity.uuid);
    const { event, ...rest } = usage ?? {};
    step.usage = plainData(rest);
    this.#touch();
  }

  /**
   * A combat of the run's creatures starting or changing turn: the first update that gives it a round is "start" (with
   * each fighter's initiative), later turn or round changes are "turn" (whose turn it now is). Dice rolled after it
   * (a zone's damage at the start of a turn) are logged on it, like an activity use's.
   */
  #onCombat(combat, changes) {
    if (!("turn" in changes) && !("round" in changes)) return;
    const fighters = combat.combatants.map(c => ({ alias: this.#aliasOf(c.actor), initiative: c.initiative }));
    if (!fighters.length || fighters.some(f => !f.alias)) return;
    const step = this.combats.has(combat.id)
      ? this.#push({ kind: "action", op: "combat", do: "turn", round: combat.round, turnOf: this.#aliasOf(combat.combatant?.actor) })
      : this.#push({ kind: "action", op: "combat", do: "start", combatants: fighters });
    this.combats.add(combat.id);
    this.diceStep = step;
  }

  /** A die rolled while recording: a random face, logged on the latest activity use (`dice`, in rolling order). */
  #onDie(term) {
    const result = term.randomFace();
    if (!this.paused && this.diceStep) (this.diceStep.dice ??= []).push({ faces: term.faces, result });
    return result;
  }

  /** A template placed while an activity is being used: where it went, so the replay places it there too. */
  #onTemplate(doc) {
    // A module's own area placed just after the use (in postUseActivity, after that use's step closed) is the use's too.
    const step = [...this.useSteps.values()].at(-1) ?? (this.diceStep?.op === "useActivity" ? this.diceStep : null);
    if (!step) return;
    (step.templates ??= []).push({ x: doc.x, y: doc.y, direction: doc.direction, distance: doc.distance });
  }

  #onRoll(rolls, config) {
    const subject = config.subject;
    const isActivity = !!subject?.item;
    const actorDoc = isActivity ? subject.actor : subject;
    const actor = this.#aliasOf(actorDoc);
    if (!actor) return;
    this.inAction = true;
    const step = { kind: "action", op: "roll", actor, type: config.hookNames?.[0] ?? "roll" };
    if (isActivity) Object.assign(step, { item: this.#itemRef(subject.item), activity: this.#activityRef(subject) });
    for (const key of ["ability", "skill", "tool"]) if (config[key]) step[key] = config[key];
    const mode = rolls[0]?.options?.advantageMode;
    if (mode) step.advantageMode = mode;
    const dc = config.target ?? rolls[0]?.options?.target;   // a check or save against a DC
    if (dc) step.target = dc;
    this.#push(step);
    this.pendingRolls.push({ step, rolls });
  }

  #onTarget(user) {
    if (!user.isSelf) return;
    const targets = this.#targets();
    const last = this.steps.at(-1);
    if (last?.op === "target" && this.steps.length > this.burstStart) {
      last.targets = targets;          // clicking through several tokens is one targeting step
      this.#touch();
    } else {
      this.#push({ kind: "action", op: "target", targets });
    }
  }

  #onMove(doc, changes, options, userId) {
    if (userId !== game.user.id || !("x" in changes || "y" in changes)) return;
    const token = this.#aliasOf(doc)?.replace(/\.token$/, "");
    if (!token) return;
    const size = doc.parent?.grid?.size || 100;
    this.#push({ kind: "action", op: "move", token, x: Math.round(doc._source.x / size), y: Math.round(doc._source.y / size) });
  }

  #onUpdate(actorDoc, item, changes, userId) {
    if (userId !== game.user.id || this.inAction) return;
    const actor = this.#aliasOf(actorDoc);
    if (!actor) return;
    const clean = cleanChanges(changes);
    if (!Object.keys(clean).length) return;
    // `values`, not `changes`: `changes` is where every step's burst diff goes, and would overwrite this.
    const step = { kind: "action", op: "update", actor, values: clean };
    if (item) step.item = this.#itemRef(item);
    this.#push(step);
  }

  #onCreateItem(doc, options, userId) {
    if (userId !== game.user.id || this.inAction) return;
    const actor = this.#aliasOf(doc.parent);
    if (actor) this.#push({ kind: "action", op: "createItem", actor, data: cleanDocData(doc.toObject()) });
  }

  #onDeleteItem(doc, options, userId) {
    if (userId !== game.user.id || this.inAction) return;
    const actor = this.#aliasOf(doc.parent);
    if (actor) this.#push({ kind: "action", op: "deleteItem", actor, item: this.#itemRef(doc) });
  }

  #onEffect(doc, active, userId) {
    if (userId !== game.user.id || this.inAction) return;
    if (doc.type === "enchantment" && doc.parent instanceof Item) return active ? this.#onEnchant(doc) : undefined;
    if (!doc.statuses?.size) return;
    const actor = this.#aliasOf(doc.parent);
    if (!actor) return;
    for (const status of doc.statuses) this.#push({ kind: "action", op: "effect", actor, status, active });
  }

  /** An enchantment put on an item after its use (dropped on the card): the item, and the activity it came from (its origin). */
  #onEnchant(doc) {
    const activity = fromUuidSync(doc.origin, { strict: false });
    const actor = this.#aliasOf(doc.parent.parent), by = activity?.actor ? this.#aliasOf(activity.actor) : null;
    if (!actor || !by) return;
    this.#push({ kind: "action", op: "enchant", actor, target: this.#itemRef(doc.parent), by, item: this.#itemRef(activity.item),
      activity: this.#activityRef(activity), profile: doc.getFlag("dnd5e", "enchantmentProfile") ?? null,
      concentration: !!doc.getFlag("dnd5e", "dependentOn") });
  }

  /** Dialogs and prompts (DialogV2, dnd5e's Dialog5e family, anything named …Dialog / …Prompt); never sheets. */
  #onRender(app, element, context, options) {
    if (!options?.isFirstRender || this.dialogs.has(app) || OWN_APPS.test(app.constructor.name) || app.document) return;
    const chain = [];
    for (let c = app.constructor; c?.name; c = Object.getPrototypeOf(c)) chain.push(c.name);
    if (!chain.some(name => /DialogV2|Dialog5e|Dialog$|Prompt$/.test(name))) return;
    const step = this.#push({ kind: "observation", op: "dialog", app: app.constructor.name, title: app.title });
    this.dialogs.add(app);
    element.addEventListener("click", ev => {
      const button = ev.target.closest("button");
      const action = button?.dataset.action ?? (button?.type === "submit" ? button.name || "submit" : null);
      if (!action || HEADER_ACTIONS.has(action)) return;
      const form = element.querySelector("form") ?? (element.tagName === "FORM" ? element : null);
      const values = form ? Object.fromEntries(new FormData(form)) : {};
      step.answer = { button: action, ...(Object.keys(values).length ? { values } : {}) };
    }, { capture: true });
  }

  #onChat(message) {
    trackInRun(message.uuid);
    const speakerActor = message.speaker?.actor ? game.actors.get(message.speaker.actor) : null;
    const flags = message.flags?.dnd5e ?? {};
    const text = (message.content ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
    this.#push({
      kind: "observation", op: "chat", speaker: this.#aliasOf(speakerActor) ?? message.speaker?.alias ?? null,
      messageType: flags.messageType ?? null, rollType: flags.roll?.type ?? null,
      flavor: message.flavor ? message.flavor.replace(/<[^>]*>/g, "").trim() : null,
      ...(text ? { text } : {}),
      ...(message.rolls?.length ? { totals: message.rolls.map(r => r.total) } : {})
    });
  }
}

/** Starts recording a test whose setup is in the world. */
export async function startRecording(test, moduleId) {
  if (active) throw new Error(game.i18n.localize("DXMT.Recorder.Already"));
  const run = currentRun();
  if (!run || run.testId !== test.id) throw new Error(game.i18n.localize("DXMT.Recorder.NeedSetup"));
  const rec = new Recording(test, moduleId);
  await rec.start();
  return rec;
}
