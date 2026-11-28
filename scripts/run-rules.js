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
export function checkStep(expectations = [], state = {}, record = {}, external = {}) {
  return expectations.filter(e => e.path).map(e => {
    const actual = isExternal(e.path) ? external[e.path]
      : e.path.startsWith("step.") ? getPath(record, e.path.slice(5)) : getPath(state, e.path);
    return { path: e.path, op: e.op, expected: e.value, actual: actual ?? null, pass: checkValue(actual, e.op, e.value) };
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

/** A roll step's own dice first, then the rest of the queue without one copy of each of them (no die served twice). */
export function frontLoad(queue, own) {
  const rest = [...queue];
  for (const d of own) { const i = rest.findIndex(x => x.faces === d.faces && x.result === d.result); if (i >= 0) rest.splice(i, 1); }
  return [...own, ...rest];
}
