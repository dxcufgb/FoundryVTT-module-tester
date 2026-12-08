// Pure rules for recorded steps. No Foundry globals: imported by `node tests/run-node.mjs`.
//
// A step: {id, kind: "action" | "observation" | "checkpoint", op, …, changes?}
//   action       useActivity {actor, item, activity, targets, usage, templates?: [{x, y, direction, distance}],
//                dice?: [{faces, result}] (every die rolled after it, in order)} · roll {actor, type, activity?, ability?, skill?,
//                tool?, advantageMode?, rolls} · target {targets} · move {token, x, y} · update {actor, item?, values}
//                · effect {actor, status, active} · createItem {actor, data} · deleteItem {actor, item}
//                · combat {do: "start", combatants: [{alias, initiative}] | "turn", round, turnOf | "end", dice?}
//                · rest {actor, rest: "short" | "long"}
//                update with token: true changes the actor's placed token instead ({actor, token: true, values});
//                "@alias:<alias>" in values becomes that alias's uuid, "@alias:<alias>.id" its document id
//                ("@alias:pc2.token.id": pc2's token id)
//   observation  dialog {app, title, answer?} · chat {speaker, messageType, rollType, flavor, text, totals}
//   checkpoint   {label}
//   changes      what the watched state looked like after the burst this step ended: {path: {from, to}}
import { flattenPaths } from "./paths.js";

const SKIP_KEYS = new Set(["parent", "_source", "schema", "apps", "collection"]);

/**
 * A JSON-safe copy of live data, derived values included (DataModels keep them as own properties).
 * Sets become sorted arrays, Maps objects; documents, DOM nodes, functions and `_private` keys are left out.
 * A PseudoDocument (a dnd5e activity) with its own uses keeps only `{uses: {spent, max, value}}`, so a use that spends
 * an activity's uses shows in the diff; one without uses (max empty) is left out like a document.
 */
export function plainData(value, depth = 12, seen = new WeakSet()) {
  if (value === null || typeof value !== "object") {
    if (typeof value === "function" || typeof value === "symbol") return undefined;
    if (typeof value === "number" && !Number.isFinite(value)) return null;
    return value;
  }
  if (depth <= 0 || seen.has(value) || value.nodeType) return undefined;
  if (value.documentName) {
    const Doc = globalThis.foundry?.abstract?.Document;
    if (!Doc || value instanceof Doc || !value.uses?.max) return undefined;
    const { spent, max, value: left } = value.uses;
    return { uses: plainData({ spent, max, value: left }, depth - 1, seen) };
  }
  seen.add(value);
  if (value instanceof Set) return [...value].map(v => plainData(v, depth - 1, seen)).sort();
  // A Foundry Collection is a Map whose iterator yields values: its entries() gives the pairs.
  if (value instanceof Map) value = Object.fromEntries(value.entries());
  if (Array.isArray(value)) return value.map(v => plainData(v, depth - 1, seen) ?? null);
  const out = {};
  for (const key of Object.keys(value)) {
    if (key.startsWith("_") || SKIP_KEYS.has(key)) continue;
    const v = plainData(value[key], depth - 1, seen);
    if (v !== undefined) out[key] = v;
  }
  return out;
}

const leaves = obj => new Map(flattenPaths(obj).filter(e => e.leaf).map(e => [e.path, e.value]));

/** What changed between two snapshots, leaf by leaf: {path: {from, to}} (a missing side is null). */
export function snapshotDiff(before, after) {
  const a = leaves(before);
  const b = leaves(after);
  const out = {};
  for (const path of new Set([...a.keys(), ...b.keys()])) {
    const from = a.has(path) ? a.get(path) : null;
    const to = b.has(path) ? b.get(path) : null;
    if (JSON.stringify(from) !== JSON.stringify(to)) out[path] = { from, to };
  }
  return out;
}

/** uuid -> alias, from a run's aliases ({pc1: uuid, "pc1.shield": uuid, …}). */
export function reverseAliases(aliases = {}) {
  return new Map(Object.entries(aliases).map(([alias, uuid]) => [uuid, alias]));
}

/** A roll as a step stores it: formula, total and every die result (dropped ones listed by index). */
export function rollRecord(roll) {
  return {
    formula: roll.formula,
    total: roll.total ?? null,
    dice: (roll.dice ?? []).map(d => {
      const results = d.results.map(r => r.result);
      const dropped = d.results.flatMap((r, i) => (r.active === false ? [i] : []));
      return dropped.length ? { faces: d.faces, results, dropped } : { faces: d.faces, results };
    })
  };
}

/** Flattened update changes without bookkeeping keys: {"system.attributes.hp.value": 5}. */
export function cleanChanges(changes) {
  const out = {};
  for (const e of flattenPaths(changes)) {
    if (!e.leaf || e.path === "_id" || e.path.startsWith("_stats") || e.path.split(".").some(k => k.startsWith("-="))) continue;
    out[e.path] = e.value;
  }
  return out;
}

// ---- Steering a roll step: the replay feeds its dice in, so editing them decides what the roll shows.

/** Roll types made with a d20, where advantage and disadvantage apply. */
export const D20_TYPES = new Set(["attack", "skill", "tool", "toolCheck", "abilityCheck", "check", "savingThrow", "save",
  "concentration", "deathSave", "initiative", "d20Test"]);

const firstD20 = step => step.rolls?.[0]?.dice?.find(d => d.faces === 20);

/** Which of two d20 results is dropped for a mode (1 keeps the higher, -1 the lower). */
function dropFor(results, mode) {
  if (results.length < 2 || !mode) return undefined;
  const keep = mode === 1 ? (results[0] >= results[1] ? 0 : 1) : (results[0] <= results[1] ? 0 : 1);
  return [1 - keep];
}

/** Sets one die result (clamped to its faces). The recorded total no longer holds, so it is cleared. */
export function setDieResult(step, r, d, k, value) {
  const die = step.rolls?.[r]?.dice?.[d];
  if (!die || k >= die.results.length) return step;
  die.results[k] = Math.min(die.faces, Math.max(1, Math.round(Number(value) || 1)));
  if (die.faces === 20 && D20_TYPES.has(step.type)) {
    const dropped = dropFor(die.results, step.advantageMode);
    if (dropped) die.dropped = dropped; else delete die.dropped;
  }
  step.rolls[r].total = null;
  return step;
}

/** Normal (0), advantage (1) or disadvantage (-1): a second d20 is added (a copy) or the extra one dropped. */
export function setAdvantage(step, mode) {
  mode = Number(mode) || 0;
  if (mode) step.advantageMode = mode; else delete step.advantageMode;
  const die = firstD20(step);
  if (die) {
    if (mode && die.results.length === 1) die.results.push(die.results[0]);
    if (!mode && die.results.length > 1) die.results = die.results.slice(0, 1);
    const dropped = dropFor(die.results, mode);
    if (dropped) die.dropped = dropped; else delete die.dropped;
    step.rolls[0].total = null;
  }
  return step;
}

/** A critical damage roll rolls twice the dice: switching it on repeats each die's results, off halves them. */
export function setCritical(step, on) {
  step.critical = !!on;
  for (const roll of step.rolls ?? []) {
    for (const die of roll.dice ?? []) {
      die.results = on ? [...die.results, ...die.results] : die.results.slice(0, Math.max(1, Math.ceil(die.results.length / 2)));
    }
    roll.total = null;
  }
  return step;
}

const ADV = { "-1": "disadvantage", 0: "", 1: "advantage" };
const itemName = item => (typeof item === "string" ? item : item?.alias ?? item?.name ?? "?");

/** One line describing a step, for lists. */
export function describeStep(step) {
  switch (step.op) {
    case "useActivity":
      return `${step.actor} uses ${itemName(step.item)}${step.activity?.name ? ` (${step.activity.name})` : ""}`
        + (step.targets?.length ? ` → ${step.targets.join(", ")}` : "");
    case "roll": {
      const what = step.skill ?? step.tool ?? step.ability ?? (step.activity ? itemName(step.item) : "");
      const adv = ADV[String(step.advantageMode ?? 0)];
      const totals = (step.rolls ?? []).map(r => r.total).filter(t => t !== null);
      return `${step.actor} rolls ${step.type}${what ? ` ${what}` : ""}${adv ? ` (${adv})` : ""}`
        + (totals.length ? `: ${totals.join(", ")}` : "");
    }
    case "target": return step.targets?.length ? `target ${step.targets.join(", ")}` : "clear targets";
    case "move": return `${step.token} moves to ${step.x}, ${step.y}`;
    case "update": {
      const keys = Object.keys(step.values ?? {});
      return `${step.actor}${step.token ? ".token" : step.item ? `.${itemName(step.item)}` : ""}: ${keys.slice(0, 2).join(", ")}${keys.length > 2 ? ` +${keys.length - 2}` : ""}`;
    }
    case "effect": return `${step.actor} ${step.active ? "gains" : "loses"} ${step.status}`;
    case "createItem": return `${step.actor} gets ${step.data?.name ?? "an item"}`;
    case "deleteItem": return `${step.actor} loses ${itemName(step.item)}`;
    case "enchant": return `${step.by ?? step.actor}'s ${itemName(step.item)} enchants ${step.actor}'s ${itemName(step.target)}`;
    case "dialog": return `dialog: ${step.title ?? step.app}${step.answer?.button ? ` → ${step.answer.button}` : ""}`;
    case "chat": return `chat: ${step.speaker ?? "?"}${step.flavor ? ` — ${step.flavor}` : ""}`;
    case "checkpoint": return `checkpoint${step.label ? `: ${step.label}` : ""}`;
    case "wait": return `wait ${step.ms ?? 0} ms`;
    case "rest": return `${step.actor} takes a ${step.rest} rest`;
    case "combat": return step.do === "start" ? `combat starts: ${(step.combatants ?? []).map(c => c.alias).join(", ")}`
      : step.do === "end" ? "combat ends" : `round ${step.round}: ${step.turnOf}'s turn`;
    case "click": return `click "${step.label ?? step.action}" in ${step.app}${step.rowLabel ? ` on "${step.rowLabel}"` : ""}`;
    default: return step.op ?? "?";
  }
}
