// Pure rules for recorded steps. No Foundry globals: imported by `node tests/run-node.mjs`.
//
// A step: {id, kind: "action" | "observation" | "checkpoint", op, …, changes?}
//   action       useActivity {actor, item, activity, targets, usage} · roll {actor, type, activity?, ability?, skill?,
//                tool?, advantageMode?, rolls} · target {targets} · move {token, x, y} · update {actor, item?, changes}
//                · effect {actor, status, active} · createItem {actor, data} · deleteItem {actor, item}
//   observation  dialog {app, title, answer?} · chat {speaker, messageType, rollType, flavor, text, totals}
//   checkpoint   {label}
//   changes      what the watched state looked like after the burst this step ended: {path: {from, to}}
import { flattenPaths } from "./paths.js";

const SKIP_KEYS = new Set(["parent", "_source", "schema", "apps", "collection"]);

/**
 * A JSON-safe copy of live data, derived values included (DataModels keep them as own properties).
 * Sets become sorted arrays, Maps objects; documents, DOM nodes, functions and `_private` keys are left out.
 */
export function plainData(value, depth = 12, seen = new WeakSet()) {
  if (value === null || typeof value !== "object") {
    if (typeof value === "function" || typeof value === "symbol") return undefined;
    if (typeof value === "number" && !Number.isFinite(value)) return null;
    return value;
  }
  if (depth <= 0 || seen.has(value) || value.documentName || value.nodeType) return undefined;
  seen.add(value);
  if (value instanceof Set) return [...value].map(v => plainData(v, depth - 1, seen)).sort();
  if (value instanceof Map) value = Object.fromEntries(value);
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
      const keys = Object.keys(step.changes ?? {});
      return `${step.actor}${step.item ? `.${itemName(step.item)}` : ""}: ${keys.slice(0, 2).join(", ")}${keys.length > 2 ? ` +${keys.length - 2}` : ""}`;
    }
    case "effect": return `${step.actor} ${step.active ? "gains" : "loses"} ${step.status}`;
    case "createItem": return `${step.actor} gets ${step.data?.name ?? "an item"}`;
    case "deleteItem": return `${step.actor} loses ${itemName(step.item)}`;
    case "dialog": return `dialog: ${step.title ?? step.app}${step.answer?.button ? ` → ${step.answer.button}` : ""}`;
    case "chat": return `chat: ${step.speaker ?? "?"}${step.flavor ? ` — ${step.flavor}` : ""}`;
    case "checkpoint": return `checkpoint${step.label ? `: ${step.label}` : ""}`;
    default: return step.op ?? "?";
  }
}
