// Pure rules for adding and editing steps by hand. No Foundry globals: imported by `node tests/run-node.mjs`.
import { setPath, slug } from "./fixture-rules.js";
import { D20_TYPES } from "./step-rules.js";

/** Step types that can be added by hand, in menu order. */
export const ADDABLE = ["useActivity", "roll", "target", "move", "update", "effect", "deleteItem", "click", "dialog", "chat", "checkpoint", "wait"];

export const ROLL_TYPES = ["attack", "damage", "skill", "abilityCheck", "savingThrow", "tool", "concentration", "deathSave"];

/**
 * The fields of each step type. `type` picks the input: actor / token (a fixture alias), tokens (several),
 * item, activity, rollType, skill, ability, status, slot, text, number, bool, changes. `when` limits a field to
 * some roll types.
 */
export const FIELDS = {
  useActivity: [{ key: "actor", type: "actor" }, { key: "item", type: "item" }, { key: "activity", type: "activity" },
    { key: "targets", type: "tokens" }, { key: "usage.spell.slot", type: "slot" }],
  roll: [{ key: "actor", type: "actor" }, { key: "type", type: "rollType" },
    { key: "item", type: "item", when: ["attack", "damage"] }, { key: "activity", type: "activity", when: ["attack", "damage"] },
    { key: "skill", type: "skill", when: ["skill"] }, { key: "ability", type: "ability", when: ["abilityCheck", "savingThrow"] },
    { key: "tool", type: "text", when: ["tool"] }],
  target: [{ key: "targets", type: "tokens" }],
  move: [{ key: "token", type: "token" }, { key: "x", type: "number" }, { key: "y", type: "number" }],
  update: [{ key: "actor", type: "actor" }, { key: "values", type: "changes" }],
  effect: [{ key: "actor", type: "actor" }, { key: "status", type: "status" }, { key: "active", type: "bool" }],
  deleteItem: [{ key: "actor", type: "actor" }, { key: "item", type: "item" }],
  dialog: [{ key: "app", type: "text" }, { key: "title", type: "text" }, { key: "answer.button", type: "text" }],
  chat: [{ key: "speaker", type: "actor" }, { key: "messageType", type: "text" }, { key: "rollType", type: "text" }],
  checkpoint: [{ key: "label", type: "text" }],
  wait: [{ key: "ms", type: "number" }],
  click: [{ key: "app", type: "text" }, { key: "action", type: "text" }, { key: "rowLabel", type: "text" }],
  createItem: [{ key: "actor", type: "actor" }]
};

const KIND = { action: ["useActivity", "roll", "target", "move", "update", "effect", "deleteItem", "createItem", "enchant", "wait", "click", "combat"],
  observation: ["dialog", "chat"], checkpoint: ["checkpoint"] };
const kindOf = op => Object.keys(KIND).find(k => KIND[k].includes(op)) ?? "action";

/** The fields to show for a step (roll fields depend on the roll type). */
export function fieldsFor(step) {
  return (FIELDS[step.op] ?? []).filter(f => !f.when || f.when.includes(step.type));
}

/** The default dice of a hand-made roll: one d20 showing 10 for d20 rolls; damage starts random (add dice to fix it). */
export function defaultRolls(type) {
  return D20_TYPES.has(type) ? { rolls: [{ formula: "1d20", total: null, dice: [{ faces: 20, results: [10] }] }] }
    : { rolls: [], random: true };
}

/** A new step of `op`, filled with the first fixture alias where one is needed. */
export function newStep(op, id, { actor = null, token = null } = {}) {
  const step = { id, kind: kindOf(op), op };
  switch (op) {
    case "useActivity": Object.assign(step, { actor, item: null, activity: null, targets: [] }); break;
    case "roll": Object.assign(step, { actor, type: "skill", skill: "acr" }, defaultRolls("skill")); break;
    case "target": step.targets = []; break;
    case "move": Object.assign(step, { token, x: 0, y: 0 }); break;
    case "update": Object.assign(step, { actor, values: {} }); break;
    case "effect": Object.assign(step, { actor, status: "prone", active: true }); break;
    case "deleteItem": Object.assign(step, { actor, item: null }); break;
    case "dialog": Object.assign(step, { app: "DialogV2", title: "", answer: { button: "ok" } }); break;
    case "chat": Object.assign(step, { speaker: actor, messageType: null, rollType: null }); break;
    case "checkpoint": step.label = ""; break;
    case "wait": step.ms = 1000; break;
    case "click": Object.assign(step, { app: "", action: "", rowId: null, rowLabel: null }); break;
  }
  return step;
}

/** An item reference as a select value, and back: {alias} <-> "alias:shield", {id, name} <-> "id:<id>:<name>". */
export function encodeItemRef(ref) {
  if (!ref) return "";
  return ref.alias ? `alias:${ref.alias}` : `id:${ref.id}:${ref.name ?? ""}`;
}
export function decodeItemRef(value) {
  if (!value) return null;
  if (value.startsWith("alias:")) return { alias: value.slice(6) };
  const [, id, ...name] = value.split(":");
  return { id, name: name.join(":") };
}

/**
 * Sets one field from its input's raw value. `extra` carries what a select knows beyond its value
 * (an activity's {id, type, name}). Changing a roll's type gives it fresh default dice.
 */
export function setStepField(step, key, type, raw, extra = null) {
  switch (type) {
    case "item": step[key] = decodeItemRef(raw); if (step.op !== "deleteItem") step.activity = null; break;
    case "activity": step.activity = raw ? (extra ?? { id: raw }) : null; break;
    case "number": setPath(step, key, Math.max(0, Number(raw) || 0)); break;
    case "bool": setPath(step, key, !!raw); break;
    case "rollType":
      step.type = raw;
      for (const k of ["skill", "ability", "tool", "item", "activity", "advantageMode", "critical", "random", "rolls"]) delete step[k];
      if (raw === "skill") step.skill = "acr";
      if (raw === "abilityCheck" || raw === "savingThrow") step.ability = "str";
      Object.assign(step, defaultRolls(raw));
      break;
    case "slot":
      if (raw) setPath(step, key, raw);
      else if (step.usage?.spell) { delete step.usage.spell.slot; if (!Object.keys(step.usage.spell).length) delete step.usage.spell; }
      break;
    default: setPath(step, key, raw === "" ? null : raw);
  }
  return step;
}

/** Ticks or unticks one alias in a list field (targets). */
export function toggleInList(step, key, alias, on) {
  const list = new Set(step[key] ?? []);
  if (on) list.add(alias); else list.delete(alias);
  step[key] = [...list];
  return step;
}

/** Moves a step up (-1) or down (+1); out-of-range moves do nothing. */
export function moveStep(steps, index, dir) {
  const to = index + dir;
  if (to < 0 || to >= steps.length) return steps;
  [steps[index], steps[to]] = [steps[to], steps[index]];
  return steps;
}

/** Adds a die (showing its middle face) to a roll step's first roll; the roll stops being random. */
export function addDie(step, faces) {
  faces = Number(faces);
  if (!faces) return step;
  step.rolls ??= [];
  if (!step.rolls.length) step.rolls.push({ formula: "", total: null, dice: [] });
  const roll = step.rolls[0];
  const die = roll.dice.find(d => d.faces === faces);
  const value = Math.ceil(faces / 2);
  if (die) die.results.push(value); else roll.dice.push({ faces, results: [value] });
  roll.total = null;
  delete step.random;
  return step;
}

/** Removes one die result; an emptied die term and an emptied roll go too. */
export function removeDie(step, r, d, k) {
  const roll = step.rolls?.[r];
  const die = roll?.dice?.[d];
  if (!die) return step;
  die.results.splice(k, 1);
  if (die.dropped) delete die.dropped;
  if (!die.results.length) roll.dice.splice(d, 1);
  if (!roll.dice.length) step.rolls.splice(r, 1);
  else roll.total = null;
  return step;
}

/** A label for an item select option. */
export const itemLabel = ref => (ref.alias ? ref.alias : `${ref.name ?? slug(ref.id)}`);
