// Runs a test: builds its setup, replays its action steps, checks its expected values, tears down.
//
// - Dice: a "dxmt" fulfillment method (CONFIG.Dice.fulfillment) is the default method during a run. It serves the
//   recorded results of the roll steps, in order, and leaves a die random when nothing matching is queued. A per-die
//   method the GM picked in the dice configuration still wins.
// - Activities and rolls replay without their configuration dialogs (configure: false); the dialog steps that
//   recorded those answers are fed into the calls instead (advantage, attack mode, critical).
// - Other dialogs (a module's prompt) are answered when they open, with the button and form values the next matching
//   dialog step recorded. A dialog nothing recorded is closed and noted on the step.
// - A roll the replayed action makes by itself (a module rolling a save) is claimed by the matching roll step
//   instead of being rolled twice.
import { MODULE_ID } from "./suite.js";
import { buildSetup, teardown, currentRun, trackInRun } from "./fixtures.js";
import { resolveAliasRefs } from "./fixture-rules.js";
import { snapshotRun, currentRecording } from "./recorder.js";
import { rollRecord, reverseAliases, describeStep } from "./step-rules.js";
import { diceQueue, takeResult, borrowDie, frontLoad, rollsItself, advantageConfig, CONFIG_DIALOG, chatMatches, checkStep, stepStatus, testStatus, eventSummary } from "./run-rules.js";
import { findClickTarget } from "./ui.js";
import { externalValues } from "./world-checks.js";

const SETTLE = 400;
const STEP_TIMEOUT = 15000;
const DRAIN = 5000;   // longest wait for the rolls a use makes by itself to take its recorded dice
const WATCHED = ["ChatMessage", "Actor", "Item", "ActiveEffect", "Token", "Combat", "Combatant", "MeasuredTemplate"];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export const RESULTS_SETTING = "results";

// Undo functions of the patches a step's wrappers put in place (placingTemplates, placingTokens, clickingCanvas). A
// wrapper removes its own when it ends; a step that times out never gets there, so the runner calls abortPatches.
const patches = new Set();

/** Restores every patch still in place and stops the canvas click pump (a step timed out and its use never returned). */
export function abortPatches() {
  for (const undo of [...patches]) undo();
}

/**
 * Runs `fn` while closing (and noting on the result) any prompt that opens: other modules react to the test scene
 * being created or the previous scene viewed again (a soundtrack module asking about it, say). The run caused
 * those, so they never stay behind.
 */
async function closingPrompts(result, phase, fn) {
  const hook = Hooks.on("renderApplicationV2", (app, element, context, options) => {
    if (!isPrompt(app, options)) return;
    result.notes.push(`closed a dialog opened while ${phase}: ${app.title}`);
    setTimeout(() => app.close(), 50);
  });
  try {
    return await fn();
  } finally {
    Hooks.off("renderApplicationV2", hook);
  }
}

/** A dialog or prompt just opened (not a sheet, not one of this module's own windows). */
/**
 * Runs `fn` with dnd5e's template placement answered from the recording: each template the activity wants placed is
 * created where the recorded one went, without waiting for the mouse. One the recording didn't place is skipped.
 */
let restoreTemplates = null;
export async function placingTemplates(placements, fn) {
  const AbilityTemplate = globalThis.dnd5e?.canvas?.AbilityTemplate;
  if (!placements?.length || !AbilityTemplate) return fn();
  const queue = structuredClone(placements);
  restoreTemplates?.();   // an earlier use's delayed restore still pending: this one must not save its patch as the original
  const original = AbilityTemplate.prototype.drawPreview;
  AbilityTemplate.prototype.drawPreview = function () {
    const at = queue.shift();
    if (!at) return Promise.resolve(null);
    this.document.updateSource(at);
    return canvas.scene.createEmbeddedDocuments("MeasuredTemplate", [this.document.toObject()]);
  };
  const restore = restoreTemplates = () => {
    patches.delete(restore);
    if (restoreTemplates === restore) restoreTemplates = null;
    AbilityTemplate.prototype.drawPreview = original;
  };
  patches.add(restore);
  try { return await fn(); } finally {
    // A placement left over is a module's own area placed just after the use (unawaited postUseActivity): it gets a moment.
    if (queue.length) setTimeout(restore, 3000); else restore();
  }
}

/**
 * Answers dnd5e's token placement for summons without the mouse: each creature goes one square further right of the
 * summoner. Actors a summon imports into the world are added to what teardown deletes.
 */
export async function placingTokens(fn) {
  const TP = globalThis.dnd5e?.canvas?.TokenPlacement;
  if (!TP) return fn();
  const original = TP.place;
  TP.place = async config => {
    const origin = config.origin?.object ?? config.origin;
    const size = canvas.grid?.size ?? 100;
    // index: dnd5e's appendNumber numbering reads it (TokenPlacement.adjustAppendedNumber).
    return (config.tokens ?? []).map((prototypeToken, i) => ({ prototypeToken, rotation: 0, index: { total: i, unique: i },
      x: (origin?.document?.x ?? origin?.x ?? 0) + (i + 1) * size, y: (origin?.document?.y ?? origin?.y ?? 0) + size }));
  };
  // A summon or transform by CR asks for a creature in dnd5e's Compendium Browser: take the first one it lists.
  const CB = globalThis.dnd5e?.applications?.CompendiumBrowser;
  const select = CB?.select;
  if (CB) CB.select = options => new Promise(resolve => {
    const browser = new CB(options);
    browser.addEventListener("close", () => resolve(browser.selected?.size ? browser.selected : null), { once: true });
    browser.render({ force: true }).then(async () => {
      for (let i = 0; i < 50; i++) {
        // dnd5e 5.2 lists each creature as li[data-uuid] (no selection checkbox); older versions had input[name="selected"].
        const row = browser.element?.querySelector("li[data-uuid]"), box = browser.element?.querySelector('input[name="selected"]');
        if (row || box) { browser.selected.add(row?.dataset.uuid ?? box.value); break; }
        await wait(200);
      }
      browser.close();
    });
  });
  const hook = Hooks.on("createActor", doc => trackInRun(doc.uuid));
  const restore = () => { patches.delete(restore); TP.place = original; if (CB) CB.select = select; Hooks.off("createActor", hook); };
  patches.add(restore);
  try { return await fn(); } finally { restore(); }
}

/**
 * Answers canvas clicks a use asks for (a teleport's destination): each time something new listens for a click on the
 * canvas, sends it the next point ({x, y} in grid squares; `next` may be a list or a function giving the next one).
 */
export async function clickingCanvas(next, fn) {
  const queue = typeof next === "function" ? null : [...(next ?? [])];
  const points = queue ? () => queue.shift() : next;
  const stage = canvas.stage;
  if (!stage || !(typeof next === "function" || next?.length)) return fn();
  const base = stage.listenerCount("pointerdown");
  let done = false, waiting = false;
  const pump = async () => {
    while (!done) {
      await wait(150);
      if (done || stage.listenerCount("pointerdown") <= base || waiting) continue;
      const p = points();
      if (!p) return;
      const size = canvas.grid?.size || 100;
      const ev = new PIXI.FederatedPointerEvent(canvas.app.renderer.events.rootBoundary);
      ev.type = "pointerdown"; ev.button = 0; ev.pointerType = "mouse";
      ev.global.copyFrom(stage.toGlobal({ x: p.x * size, y: p.y * size }));
      waiting = true;
      try { stage.emit("pointerdown", ev); } catch (err) { console.warn(`${MODULE_ID} | canvas click`, err); }
      // The next click waits until that listener is gone (the pick ended) and a new one comes, or goes to the same pick
      // when it refused this one (out of range) and is still listening after 1.5 s.
      for (let t = 0; t < 15 && !done && stage.listenerCount("pointerdown") > base; t++) await wait(100);
      waiting = false;
    }
  };
  const stop = () => { patches.delete(stop); done = true; };
  patches.add(stop);
  pump();
  try { return await fn(); } finally {
    // A pick may open after the use returns (a module's on-use action, Misty Step's teleport, a reaction's): keep
    // answering a moment, while one is open, and while recorded clicks are left (at most 10 s).
    await wait(500);
    for (let t = 0; t < 100 && !done && (stage.listenerCount("pointerdown") > base || queue?.length); t++) await wait(100);
    stop();
  }
}

function isPrompt(app, options) {
  if (!options?.isFirstRender || app.document || /^(SuiteApp|TestEditor|RecorderBar|ResultsApp|DataViewer)$/.test(app.constructor.name)) return false;
  for (let c = app.constructor; c?.name; c = Object.getPrototypeOf(c)) {
    if (/DialogV2|Dialog5e|Dialog$|Prompt$/.test(c.name)) return true;
  }
  return false;
}
let running = null;
export const currentTestRun = () => running;

/** Last results per module and test: {[moduleId]: {[testId]: {status, at, duration, failed}}}. */
export function lastResults(moduleId) {
  return game.settings.get(MODULE_ID, RESULTS_SETTING)?.[moduleId] ?? {};
}

async function saveResult(moduleId, result) {
  const all = foundry.utils.deepClone(game.settings.get(MODULE_ID, RESULTS_SETTING) ?? {});
  all[moduleId] ??= {};
  all[moduleId][result.testId] = {
    status: result.status, at: result.startedAt, duration: result.duration,
    failed: result.steps.filter(s => ["fail", "error"].includes(s.status)).length
  };
  await game.settings.set(MODULE_ID, RESULTS_SETTING, all);
}

class TestRun {
  constructor(test, moduleId, { keep = false } = {}) {
    this.test = test;
    this.moduleId = moduleId;
    this.keep = keep;   // leave the setup in the world when the run ends, for someone to look at and tear down
    this.queue = [];               // dice results the "dxmt" method serves next
    this.chats = [];               // chat records not yet matched by a chat step
    this.rolls = [];               // [{type, actor, rolls, claimed}] made since the last action
    this.consumed = new Set();     // dialog step ids already answered
    this.notes = [];               // things worth reporting on the current step
    this.lastEvent = Date.now();
    this.hooks = [];
    this.index = 0;
  }

  // ---- environment

  install() {
    const touch = () => { this.lastEvent = Date.now(); };
    const on = (name, fn) => this.hooks.push([name, Hooks.on(name, (...args) => {
      touch();
      try { fn?.apply(this, args); } catch (err) { console.error(`${MODULE_ID} | runner ${name}`, err); }
    })]);
    for (const type of WATCHED) for (const verb of ["create", "update", "delete"]) on(`${verb}${type}`);
    on("createChatMessage", this.#onChat);
    on("dnd5e.postRollConfiguration", this.#onRoll);
    on("renderApplicationV2", this.#onDialog);
    // World actors the run makes (a summon, a transformation) go to teardown, also when a timed-out step makes them late.
    on("createActor", doc => trackInRun(doc.uuid));
    // What the automation did, for "step.events.…" checks (eventSummary): rolls by kind, chat cards, effects, animations.
    this.events = [];
    this.sinceCheckpoint = [];
    const alias = doc => this.aliasOf?.get(doc?.uuid) ?? null;
    const actorOf = subject => subject?.documentName === "Actor" ? subject : subject?.actor ?? subject?.item?.actor ?? null;
    const log = event => this.events.push(event);
    on("dnd5e.rollAttackV2", (rolls, data) => log({ kind: "roll", type: "attack", alias: alias(actorOf(data?.subject)) }));
    on("dnd5e.rollDamageV2", (rolls, data) => {
      const types = (rolls ?? []).flatMap(r => r.options?.type ? [r.options.type] : [...(r.options?.types ?? [])]);
      const healing = types.length && types.every(t => t === "healing" || t === "temphp");
      log({ kind: "roll", type: healing ? "healing" : "damage", alias: alias(actorOf(data?.subject)), types });
    });
    on("dnd5e.rollSavingThrow", (rolls, data) => log({ kind: "roll", type: "save", alias: alias(actorOf(data?.subject)), ability: data?.ability ?? rolls?.[0]?.options?.ability }));
    for (const hook of ["dnd5e.rollAbilityCheck", "dnd5e.rollSkill", "dnd5e.rollToolCheck"]) on(hook, (rolls, data) => log({ kind: "roll", type: "check", alias: alias(actorOf(data?.subject)) }));
    on("dnd5e.rollConcentration", (rolls, data) => log({ kind: "roll", type: "concentration", alias: alias(actorOf(data?.subject)) }));
    on("createChatMessage", message => log({ kind: "chat", sort: message.flags?.dnd5e?.messageType === "usage" || message.flags?.dnd5e?.activity ? "usage" : message.rolls?.length ? "roll" : "other" }));
    on("createActiveEffect", effect => log({ kind: "effect", alias: alias(effect.parent?.documentName === "Actor" ? effect.parent : effect.parent?.actor), name: effect.name }));
    on("dxcs.preAnimation", () => log({ kind: "animation", source: "suite" }));
    on("createSequencerEffect", () => log({ kind: "animation", source: "sequencer" }));
    on("aa.animationStart", () => log({ kind: "animation", source: "aa" }));

    // Faster runs: no Dice So Nice animations (its own switch for modules that roll silently).
    if (game.dice3d) {
      this.prevDsn = game.dice3d.messageHookDisabled;
      game.dice3d.messageHookDisabled = true;
    }
    this.prevMethod = CONFIG.Dice.fulfillment.defaultMethod;
    CONFIG.Dice.fulfillment.methods.dxmt = {
      label: "Module Tester (recorded dice)", interactive: false,
      handler: term => takeResult(this.queue, term.faces) ?? borrowDie(this.test.steps ?? [], this.index ?? -1, term.faces, this.borrowed ??= new Map())
    };
    CONFIG.Dice.fulfillment.defaultMethod = "dxmt";
  }

  uninstall() {
    for (const [name, id] of this.hooks) Hooks.off(name, id);
    this.hooks = [];
    CONFIG.Dice.fulfillment.defaultMethod = this.prevMethod ?? "";
    delete CONFIG.Dice.fulfillment.methods.dxmt;
    if (game.dice3d) {
      if (this.prevDsn === undefined) delete game.dice3d.messageHookDisabled;   // exactly as it was
      else game.dice3d.messageHookDisabled = this.prevDsn;
    }
  }

  /** Waits until nothing has happened for SETTLE ms (at most STEP_TIMEOUT). */
  async settle() {
    const start = Date.now();
    while (Date.now() - this.lastEvent < SETTLE && Date.now() - start < STEP_TIMEOUT) await wait(50);
  }

  /**
   * Waits (at most DRAIN ms) for the rolls a use makes by itself to take its recorded dice. A module's damage after a hit
   * can land later than a quiet SETTLE; the next step would then replace the queue under it (a combat end empties it and
   * deletes the fight the damage's riders check), leaving the dice random and the riders off.
   */
  async drain() {
    const start = Date.now();
    while (this.queue.length && Date.now() - start < DRAIN) await wait(50);
    if (this.queue.length) this.notes.push(`${this.queue.length} recorded dice weren't used`);
    else await this.settle();
  }

  // ---- lookups

  #doc(alias) { return alias ? fromUuidSync(this.setup.aliases[alias]) : null; }
  #token(alias) { return this.#doc(`${alias}.token`)?.object ?? null; }

  #item(actor, ref) {
    if (!actor || !ref) return null;
    if (ref.alias) return this.#doc(`${this.aliasOf.get(actor.uuid)}.${ref.alias}`);
    return actor.items.get(ref.id) ?? actor.items.getName(ref.name) ?? null;
  }

  #activity(item, ref) {
    const list = item?.system.activities;
    // By id, else by name (an item's activities made at setup get new ids: Warm Shield and Chill Shield are both
    // utilities), else the first of its type.
    return list?.get(ref?.id) ?? list?.find(a => a.type === ref?.type && a.name === ref?.name)
      ?? list?.find(a => a.type === ref?.type) ?? null;
  }

  /** Closes the windows opened since `before` (a dialog, the Compendium Browser), not sheets or this module's own. */
  #closeOpenedSince(before) {
    for (const [id, app] of foundry.applications.instances) {
      if (before.has(id) || app.document || /^(SuiteApp|TestEditor|RecorderBar|ResultsApp|DataViewer)$/.test(app.constructor.name)) continue;
      this.notes.push(`closed ${app.title || app.constructor.name}, left open by the timed-out step`);
      app.close();
    }
  }

  /** The answer the dialog step right before a roll recorded (advantage, attack mode, critical…). */
  #configAnswer(index) {
    const prev = this.test.steps[index - 1];
    return prev?.op === "dialog" && CONFIG_DIALOG.test(prev.app) ? prev.answer : null;
  }

  // ---- hook handlers

  #onChat(message) {
    trackInRun(message.uuid);
    const actor = message.speaker?.actor ? game.actors.get(message.speaker.actor) : null;
    const flags = message.flags?.dnd5e ?? {};
    this.chats.push({
      speaker: this.aliasOf.get(actor?.uuid) ?? message.speaker?.alias ?? null,
      messageType: flags.messageType ?? null, rollType: flags.roll?.type ?? null,
      flavor: message.flavor ? message.flavor.replace(/<[^>]*>/g, "").trim() : null,
      text: (message.content ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200),
      totals: message.rolls?.map(r => r.total) ?? []
    });
  }

  #onRoll(rolls, config) {
    const subject = config.subject;
    const actor = this.aliasOf.get((subject?.item ? subject.actor : subject)?.uuid);
    if (actor) this.rolls.push({ type: config.hookNames?.[0], actor, rolls, claimed: false });
  }

  /** Answers a prompt with what the next matching dialog step recorded; closes one nothing recorded. */
  #onDialog(app, element, context, options) {
    if (!isPrompt(app, options)) return;
    const step = this.test.steps.slice(this.index).find(s => s.op === "dialog" && !this.consumed.has(s.id)
      && s.app === app.constructor.name);
    setTimeout(() => {
      // A roll dialog a module opened by itself (the optimiser folded its answer into the roll step): roll it the
      // way the next roll step was recorded, instead of closing it, which would cancel the roll.
      const roll = !step?.answer && /RollConfigurationDialog$/.test(app.constructor.name)
        && this.test.steps.slice(this.index).find(s => s.op === "roll");
      const how = roll && (roll.type === "damage" ? (roll.critical ? "critical" : "normal") : (roll.advantageMode > 0 ? "advantage" : roll.advantageMode < 0 ? "disadvantage" : "normal"));
      const press = how && element.querySelector(`button[data-action="${how}"], button[name="${how}"]`);
      if (press) return press.click();
      // No roll step to follow: press the button a module marked as its suggestion, else a normal roll.
      const fallback = !step?.answer && /RollConfigurationDialog$/.test(app.constructor.name)
        && (element.querySelector("button.dxcs-suggested")
          ?? element.querySelector('button[data-action="normal"], button[name="normal"]'));
      if (fallback) return fallback.click();
      // dnd5e's usage dialog a module opened by itself (a reaction that casts a spell: the smites): submit it as it opens,
      // the way the recording did, instead of closing it, which would cancel the use.
      const submit = !step?.answer && /ActivityUsageDialog$/.test(app.constructor.name)
        && element.querySelector('button[type="submit"], button[data-action="use"]');
      if (submit) return submit.click();
      if (!step?.answer) {
        this.notes.push(`closed an unexpected dialog: ${app.title}`);
        return app.close();
      }
      this.consumed.add(step.id);
      const form = element.querySelector("form") ?? element;
      for (const [name, value] of Object.entries(step.answer.values ?? {})) {
        const field = form.querySelector(`[name="${CSS.escape(name)}"]`);
        if (field) field.value = value;
      }
      const button = element.querySelector(`button[data-action="${CSS.escape(step.answer.button)}"]`)
        ?? element.querySelector(`button[name="${CSS.escape(step.answer.button)}"]`);
      if (button) button.click();
      else { this.notes.push(`no "${step.answer.button}" button in ${app.title}`); app.close(); }
    }, 50);
  }

  // ---- steps

  /** Runs one step; returns its record (for "step." expectations) or throws. */
  async #execute(step, index) {
    const actor = this.#doc(step.actor);
    switch (step.op) {
      case "target": {
        for (const t of [...game.user.targets]) t.setTarget(false, { releaseOthers: false });
        step.targets.forEach((alias, i) => this.#token(alias)?.setTarget(true, { releaseOthers: i === 0 }));
        return { targets: step.targets };
      }
      case "useActivity": {
        const item = this.#item(actor, step.item);
        const activity = this.#activity(item, step.activity);
        if (!activity) throw new Error(`${step.actor} has no "${step.item?.alias ?? step.item?.name}" to use`);
        if (step.targets?.length) step.targets.forEach((alias, i) => this.#token(alias)?.setTarget(true, { releaseOthers: i === 0 }));
        this.rolls = [];
        // Dice of the rolls this use may make by itself (the roll steps before the next other action) are served first.
        // Every die the recording saw after this use, in rolling order (a module's plain formula rolls included); an
        // older recording without that log: the dice of the roll steps up to the next other action.
        this.queue = step.dice ? structuredClone(step.dice) : [];
        if (!step.dice) for (const next of this.test.steps.slice(index + 1)) {
          if (next.kind === "action" && next.op !== "roll") break;
          if (next.op === "roll") this.queue.push(...diceQueue(next));
        }
        // Roll steps after it make its rolls themselves; without any (a test that only logs the dice), the use rolls what
        // it rolls when used by hand (dnd5e's subsequent actions), served from the dice log.
        const ownRolls = !rollsItself(this.test.steps, index);
        // The placements hold through the settle: a reaction the use sets off places its template or summons there too
        // (Death Throes' blast when its creature drops), after activity.use has returned.
        const results = await clickingCanvas(step.clicks, () => placingTokens(() => placingTemplates(step.templates, async () => {
          const used = await activity.use({ ...structuredClone(step.usage ?? {}), ...(ownRolls ? { subsequentActions: false } : {}) }, { configure: false }, {});
          await this.settle();
          if (!ownRolls) await this.drain();
          return used;
        })));
        return { usage: step.usage, message: !!results?.message };
      }
      case "roll": return this.#roll(step, index, actor);
      case "move": {
        const token = this.#doc(`${step.token}.token`);
        const size = token?.parent?.grid?.size || 100;
        await token?.update({ x: step.x * size, y: step.y * size }, { animate: false });
        return { x: step.x, y: step.y };
      }
      case "update": {
        const target = step.token ? this.#doc(`${step.actor}.token`) : step.item ? this.#item(actor, step.item) : actor;
        if (!target) throw new Error(`nothing to update for ${step.actor}`);
        // A copy (Foundry expands, mutates, what it's given), with "@alias:pc2.token.id" made pc2's token id.
        await target.update(resolveAliasRefs(structuredClone(step.values ?? {}), this.setup.aliases));
        return { values: step.values };
      }
      case "effect": await actor.toggleStatusEffect(step.status, { active: step.active }); return {};
      case "createItem": await actor.createEmbeddedDocuments("Item", [structuredClone(step.data)]); return {};
      case "deleteItem": await this.#item(actor, step.item)?.delete(); return {};
      case "enchant": {   // the enchantment dropped on an item from its use's card (dnd5e's enchant activity)
        const by = this.#doc(step.by) ?? actor;
        const source = this.#item(by, step.item);
        const activity = this.#activity(source, step.activity);
        const target = this.#item(actor, step.target);
        if (!activity || !target) throw new Error(`${activity ? `${step.actor} has no item to enchant` : `${step.by} has no enchant activity`}`);
        // The profile the recording used, else the first one the use offers (an item made at setup gets new effect ids).
        const profile = source.effects.has(step.profile) ? step.profile : activity.availableEnchantments?.[0]?._id ?? activity.effects?.[0]?._id;
        const chatMessage = game.messages.contents.findLast(m => m.getFlag("dnd5e", "activity.uuid") === activity.uuid);
        const concentration = step.concentration ? by.effects.find(e => e.statuses.has("concentrating")) ?? null : null;
        const effect = await activity.applyEnchantment(profile, target, { chatMessage, concentration, strict: false });
        await this.settle();
        if (!effect) throw new Error(`the enchantment didn't land on ${target.name}`);
        return { enchanted: target.name };
      }
      case "dialog": {
        if (CONFIG_DIALOG.test(step.app)) return { skipped: true, answer: step.answer };
        const start = Date.now();
        while (!this.consumed.has(step.id) && Date.now() - start < 3000) await wait(50);
        return this.consumed.has(step.id) ? { answer: step.answer } : { missing: true };
      }
      case "chat": {
        await this.settle();
        const i = this.chats.findIndex(c => chatMatches(step, c));
        if (i === -1) return { missing: true };
        return this.chats.splice(i, 1)[0];
      }
      case "combat": return this.#combat(step);
      case "rest": this.queue = step.dice ? structuredClone(step.dice) : []; await actor[step.rest === "long" ? "longRest" : "shortRest"]({ dialog: false, chat: false }); return { rest: step.rest };
      case "checkpoint": return {};
      case "wait": await wait(Math.min(Number(step.ms) || 0, STEP_TIMEOUT - 1000)); return {};
      case "click": {   // a dialog it opens is answered by the next dialog step
        // The tokens the button acts on (dnd5e's Transform: the controlled ones), controlled first.
        (step.control ?? []).forEach((alias, i) => this.#token(alias)?.control({ releaseOthers: i === 0 }));
        findClickTarget(step).click();
        return {};
      }
      default: return { skipped: true };
    }
  }

  /** A recorded combat step: start one with the run's creatures at their initiative, change turn, or end it. */
  async #combat(step) {
    this.queue = this.borrowed?.get(step.id) ?? (step.dice ? structuredClone(step.dice) : []);   // less what an earlier step borrowed
    if (step.do === "start") {
      const scene = canvas.scene;
      const combat = await Combat.implementation.create({ scene: scene.id, active: true });
      trackInRun(combat.uuid);
      await combat.createEmbeddedDocuments("Combatant", step.combatants.map(c => {
        const token = this.#doc(`${c.alias}.token`);
        return { tokenId: token?.id, sceneId: scene.id, actorId: token?.actorId, initiative: c.initiative };
      }));
      await combat.startCombat();
      // The tracker views it (game.combat can still be the last test's deleted fight) and modules finish their turn start.
      await ui.combat?.render({ combat }).catch?.(() => null);
      await this.settle();
      return { combatants: step.combatants.map(c => c.alias) };
    }
    const combat = game.combats.find(c => c.started && c.scene?.id === canvas.scene?.id);
    if (!combat) throw new Error("no combat running");
    if (step.do === "end") { await combat.delete(); return {}; }
    const actor = this.#doc(step.turnOf);
    const turn = combat.turns.findIndex(c => c.actor?.uuid === actor?.uuid);
    if (turn < 0) throw new Error(`${step.turnOf} isn't in the combat`);
    await combat.update({ round: step.round, turn });
    await this.settle();   // modules' turn-start work lands before the next step
    return { round: step.round, turnOf: step.turnOf };
  }

  async #roll(step, index, actor) {
    // A roll the previous action already made by itself is claimed, not rolled again.
    const find = () => this.rolls.find(r => !r.claimed && r.type === step.type && r.actor === step.actor);
    let auto = find();
    if (!auto) { await this.settle(); auto = find(); }   // a module's own roll can come a moment later
    if (auto) {
      auto.claimed = true;
      return { rolls: auto.rolls.filter(r => r._evaluated).map(rollRecord), claimed: true };
    }
    // Its dice may already head the queue (served from the use before it); keep the dice queued behind them too,
    // for a roll the module makes next by itself (the damage after its attack).
    const own = diceQueue(step);
    if (JSON.stringify(this.queue.slice(0, own.length)) !== JSON.stringify(own)) this.queue = frontLoad(this.queue, own);
    const before = this.rolls.length;
    const answer = this.#configAnswer(index);
    const adv = { ...advantageConfig(step.advantageMode), ...(step.target ? { target: step.target } : {}) };
    const dialog = { configure: false };
    const activity = step.activity ? this.#activity(this.#item(actor, step.item), step.activity) : null;
    switch (step.type?.replace(/^./, c => c.toLowerCase())) {   // dnd5e names the save hook "SavingThrow"
      case "attack":
        if (!activity) throw new Error(`no attack for ${step.actor}`);
        const attackMode = step.attackMode ?? answer?.values?.attackMode;   // on the step once the optimiser folded the dialog
        await activity.rollAttack({ ...adv, ...(attackMode ? { attackMode } : {}) }, dialog, {});
        break;
      case "damage":
        if (!activity) throw new Error(`no damage roll for ${step.actor}`);
        await activity.rollDamage({ isCritical: step.critical ?? answer?.button === "critical" }, dialog, {});
        break;
      case "skill": await actor.rollSkill({ skill: step.skill, ...adv }, dialog); break;
      case "tool": case "toolCheck": await actor.rollToolCheck({ tool: step.tool, ...adv }, dialog); break;
      case "abilityCheck": case "check": await actor.rollAbilityCheck({ ability: step.ability, ...adv }, dialog); break;
      case "savingThrow": case "save": await actor.rollSavingThrow({ ability: step.ability, ...adv }, dialog); break;
      case "concentration": await actor.rollConcentration({ ...adv }, dialog); break;
      case "deathSave": await actor.rollDeathSave({ ...adv }, dialog); break;
      default: return { skipped: true, note: `"${step.type}" rolls can't be replayed yet` };
    }
    if (this.queue.length) this.notes.push(`${this.queue.length} recorded dice weren't used`);
    const made = this.rolls.slice(before);
    made.forEach(r => { r.claimed = true; });
    return { rolls: made.flatMap(r => r.rolls.filter(x => x._evaluated).map(rollRecord)) };
  }

  // ---- the run

  async run() {
    const startedAt = Date.now();
    const result = { testId: this.test.id, name: this.test.name, moduleId: this.moduleId, startedAt, steps: [], notes: [] };
    await closingPrompts(result, "building the setup", () => buildSetup(this.test, this.moduleId));
    this.setup = currentRun();
    this.aliasOf = reverseAliases(this.setup.aliases);
    this.install();
    let atCheckpoint = snapshotRun(this.setup);   // what "changed" expectations compare with
    try {
      for (const [index, step] of (this.test.steps ?? []).entries()) {
        this.index = index;
        this.notes = [];
        const t0 = Date.now();
        let record = {};
        let error = null;
        const opened = new Set(foundry.applications.instances.keys());
        let timer;
        try {
          record = await Promise.race([
            this.#execute(step, index),
            new Promise((resolve, reject) => { timer = setTimeout(() => {
              // The step's promise keeps running: nothing it patched or opened may outlive it into later steps or tests.
              abortPatches();
              this.#closeOpenedSince(opened);
              reject(new Error("timed out"));
            }, STEP_TIMEOUT); })
          ]).finally(() => clearTimeout(timer)) ?? {};
          await this.settle();
          // The step's events; a checkpoint gets everything since the one before it.
          const own = this.events.splice(0);
          (this.sinceCheckpoint ??= []).push(...own);
          record.events = eventSummary(step.kind === "checkpoint" ? this.sinceCheckpoint.splice(0) : own);
        } catch (err) {
          error = err.message ?? String(err);
          console.error(`${MODULE_ID} | step ${index + 1}`, err);
        }
        const expected = this.test.expect?.[step.id];
        const stepRecord = { ...step, ...record };
        const outside = error ? {} : await externalValues(expected, { aliases: this.setup.aliases, record: stepRecord }, n => this.notes.push(n));
        const state = error ? null : snapshotRun(this.setup);
        const checks = error ? [] : checkStep(expected, state, stepRecord, outside, atCheckpoint);
        if (state && step.kind === "checkpoint") atCheckpoint = state;
        const status = stepStatus({ error, skipped: record.skipped && !checks.length, checks, missing: record.missing });
        if (record.note) this.notes.push(record.note);
        if (record.missing) this.notes.push(step.op === "chat" ? "no matching chat message" : "the dialog didn't appear");
        result.steps.push({ stepId: step.id, index, text: describeStep(step), status, error, checks, notes: [...this.notes], duration: Date.now() - t0 });
        Hooks.callAll("dxmtTestProgress", this, result);
        // Stop right here and leave the world as it is now, so the failure can be looked at.
        if (["fail", "error"].includes(status) && game.settings.get(MODULE_ID, "pauseOnFailure")) {
          result.paused = { stepIndex: index };
          for (const [i, rest] of this.test.steps.slice(index + 1).entries()) {
            result.steps.push({ stepId: rest.id, index: index + 1 + i, text: describeStep(rest), status: "notrun", checks: [], notes: [], duration: 0 });
          }
          break;
        }
      }
    } finally {
      this.uninstall();
      result.status = testStatus(result.steps);
      result.duration = Date.now() - startedAt;
      if (this.keep && !result.paused) result.kept = true;
      if (!result.paused && !result.kept) await closingPrompts(result, "tearing down", async () => { await teardown(); await wait(SETTLE); });
    }
    if (result.paused || result.kept) {
      ui.sidebar?.changeTab?.("chat", "primary");
      const scene = this.#doc(Object.keys(this.setup.aliases).find(a => a.endsWith(".token")))?.parent;
      if (scene && game.scenes.viewed?.id !== scene.id) await scene.view();
    }
    await saveResult(this.moduleId, result);
    return result;
  }
}

/** Runs one test (the copy given, so an unsaved editor version can be tried). Returns its result. */
export async function runTest(test, moduleId, { keep = false } = {}) {
  if (running) throw new Error(game.i18n.localize("DXMT.Run.Busy"));
  if (currentRecording()) throw new Error(game.i18n.localize("DXMT.Run.Recording"));
  if (currentRun()) throw new Error(game.i18n.localize("DXMT.Setup.AlreadyBuilt"));
  running = new TestRun(structuredClone(test), moduleId, { keep });
  Hooks.callAll("dxmtTestRunChanged", running);
  try {
    return await running.run();
  } finally {
    running = null;
    Hooks.callAll("dxmtTestRunChanged", null);
  }
}

/** Runs tests one after another. A test that stopped at a failure (setup left in the world) ends the batch there. */
export async function runTests(tests, moduleId, onResult = () => {}) {
  const results = [];
  for (const test of tests) {
    try {
      results.push(await runTest(test, moduleId));
    } catch (err) {
      results.push({ testId: test.id, name: test.name, moduleId, status: "error", error: err.message, steps: [] });
    }
    const last = results.at(-1);
    onResult(last);
    if (last.paused || (last.status !== "pass" && game.settings.get(MODULE_ID, "pauseOnFailure"))) break;
  }
  return results;
}
