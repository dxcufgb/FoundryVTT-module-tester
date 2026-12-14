// Pure rules for running a test. No Foundry globals: imported by `node tests/run-node.mjs`.
import { checkValue, getPath, isExternal } from "./expect-rules.js";

/** A roll step's recorded dice, in the order they were rolled: [{faces, result}] (dropped dice included). */
export function diceQueue(step) {
  if (step?.random) return [];      // the GM chose real random dice for this roll
  return (step?.rolls ?? []).flatMap(r => (r.dice ?? []).flatMap(d => d.results.map(result => ({ faces: d.faces, result }))));
}

/**
 * Takes the next queued result for a die with `faces` faces (the first one queued with those faces: modules may roll in a
 * slightly different order on replay, a reaction's damage before or after the weapon's); none queued leaves it random.
 */
export function takeResult(queue, faces) {
  const i = queue.findIndex(d => d.faces === faces);
  if (i < 0) return undefined;
  return queue.splice(i, 1)[0].result;
}

/**
 * A die with nothing queued for it now, taken from the next action step when that is a combat step: the recording logs a
 * die on the latest step, so a reaction's roll that landed just after the turn changed sits there (a turn-start
 * reaction's damage). taken: step id → what is left of that step's dice, which the combat step then serves instead.
 */
export function borrowDie(steps, from, faces, taken) {
  const next = steps.slice(from + 1).find(s => s.kind === "action");
  if (next?.op !== "combat" || !next.dice?.length) return undefined;
  if (!taken.has(next.id)) taken.set(next.id, structuredClone(next.dice));
  return takeResult(taken.get(next.id), faces);
}

/** dnd5e roll config for a recorded advantage mode (1 advantage, -1 disadvantage). */
export function advantageConfig(mode) {
  return mode === 1 ? { advantage: true } : mode === -1 ? { disadvantage: true } : {};
}

/** Dialogs the replay never sees, because it rolls and uses activities without their configuration dialogs. */
export const CONFIG_DIALOG = /RollConfigurationDialog$|^ActivityUsageDialog$/;

/** Whether a chat message seen in the run is the one a recorded chat step describes. */
export function chatMatches(recorded, actual) {
  for (const key of ["speaker", "messageType", "rollType"]) {
    if (recorded[key] !== null && recorded[key] !== undefined && recorded[key] !== actual[key]) return false;
  }
  return true;
}

/**
 * Checks a step's expected values against the state after it ran (`state`, as snapshotRun gives it) and its own
 * record (`record`, for "step.…" paths). Returns [{path, op, expected, actual, pass}].
 */
export function checkStep(expectations = [], state = {}, record = {}, external = {}, before = {}) {
  return expectations.filter(e => e.path).map(e => {
    const actual = isExternal(e.path) ? external[e.path]
      : e.path.startsWith("step.") ? getPath(record, e.path.slice(5)) : getPath(state, e.path);
    // "changed" compares with the state at the last checkpoint (`before`), not with a stored value.
    const expected = e.op === "changed" ? getPath(before, e.path) ?? null : e.value;
    return { path: e.path, op: e.op, expected, actual: actual ?? null, pass: checkValue(actual, e.op, expected) };
  });
}

/** A step's status from what happened to it: error > fail > pass (skipped stays skipped). */
export function stepStatus({ error, skipped, checks = [], missing }) {
  if (error) return "error";
  if (skipped) return "skipped";
  if (missing || checks.some(c => !c.pass)) return "fail";
  return "pass";
}

/** A test's status from its steps: any error or failure makes it fail ("notrun" steps after a stop don't count). */
export function testStatus(steps) {
  if (steps.some(s => s.status === "error")) return "error";
  return steps.some(s => s.status === "fail") ? "fail" : "pass";
}

/** Every test in a folder and the folders below it, in tree order (folders, then tests, by name). */
export function testsInFolder(tree, folderId) {
  const find = node => {
    if (folderId === null) return node;
    for (const f of node.folders) {
      if (f.id === folderId) return f;
      const hit = find(f);
      if (hit) return hit;
    }
    return null;
  };
  const collect = node => [...node.folders.flatMap(collect), ...node.tests];
  const start = find(tree);
  return start ? collect(start) : [];
}

/**
 * Whether the use at `index` makes its rolls by itself (an attack's damage the module rolls after the hit): no roll step
 * follows it before the next other action. Its recorded dice are only taken when those rolls land.
 */
export function rollsItself(steps, index) {
  return steps.slice(index + 1).find(n => n.op === "roll" || (n.kind === "action" && n.op !== "roll"))?.op !== "roll";
}

/** A roll step's own dice first, then the rest of the queue without one copy of each of them (no die served twice). */
export function frontLoad(queue, own) {
  const rest = [...queue];
  for (const d of own) { const i = rest.findIndex(x => x.faces === d.faces && x.result === d.result); if (i >= 0) rest.splice(i, 1); }
  return [...own, ...rest];
}

/**
 * What happened during a run's step (or since the last checkpoint), from its raw events ({kind: "roll", type, alias,
 * ability, types}, {kind: "chat", sort}, {kind: "effect", alias, name}, {kind: "animation", source}): the shape a test
 * checks through "step.events.…" paths.
 *   rolls: {attack, damage, healing, save, check, concentration}   damageTypes: {fire: 1}
 *   saves: {dex: 1}   saveBy: {npc1: {dex: 1}}   chat: {total, usage, roll, other}
 *   effects: {npc1: ["Frightened"]}   effectNames: "Frightened|Prone"   animations: {total, suite, sequencer, aa}
 */
export function eventSummary(events = []) {
  const out = { rolls: { attack: 0, damage: 0, healing: 0, save: 0, check: 0, concentration: 0 }, damageTypes: {}, saves: {}, saveBy: {},
    chat: { total: 0, usage: 0, roll: 0, other: 0 }, effects: {}, effectNames: "", animations: { total: 0, suite: 0, sequencer: 0, aa: 0 } };
  const names = [];
  for (const e of events) {
    if (e.kind === "roll") {
      out.rolls[e.type] = (out.rolls[e.type] ?? 0) + 1;
      for (const t of e.types ?? []) if (t) out.damageTypes[t] = (out.damageTypes[t] ?? 0) + 1;
      if (e.type === "save" && e.ability) {
        out.saves[e.ability] = (out.saves[e.ability] ?? 0) + 1;
        const by = out.saveBy[e.alias ?? "other"] ??= {};
        by[e.ability] = (by[e.ability] ?? 0) + 1;
      }
    } else if (e.kind === "chat") {
      out.chat.total++;
      out.chat[e.sort ?? "other"] = (out.chat[e.sort ?? "other"] ?? 0) + 1;
    } else if (e.kind === "effect") {
      (out.effects[e.alias ?? "other"] ??= []).push(e.name);
      names.push(e.name);
    } else if (e.kind === "animation") {
      out.animations.total++;
      out.animations[e.source] = (out.animations[e.source] ?? 0) + 1;
    }
  }
  out.effectNames = names.join("|");
  return out;
}
