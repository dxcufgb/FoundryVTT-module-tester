// Pure rules for expected values. No Foundry globals: imported by `node tests/run-node.mjs`.
//
// test.expect = {[stepId]: [{path, op, value}]}, checked after that step (and its burst) has run.
//   path  "pc1.system.attributes.ac.value", "pc1.statuses", "pc1.items.shield.uses.spent": the watched state, as in
//         a step's `changes`; or "step.rolls.0.total", "step.answer.button", "step.text": the step's own record.
//   op    one of OPS; value is typed (16, true, "text", [..]); exists / absent ignore it.

export const OPS = ["eq", "ne", "gt", "gte", "lt", "lte", "contains", "matches", "exists", "absent"];
export const OP_LABELS = { eq: "=", ne: "≠", gt: ">", gte: "≥", lt: "<", lte: "≤", contains: "contains", matches: "matches", exists: "exists", absent: "absent" };

const numeric = v => (typeof v === "number" || (typeof v === "string" && v.trim() !== "" && !isNaN(Number(v))));

function same(a, b) {
  if (numeric(a) && numeric(b)) return Number(a) === Number(b);
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Whether `actual` passes `op` against `expected`. */
export function checkValue(actual, op, expected) {
  switch (op) {
    case "eq": return same(actual, expected);
    case "ne": return !same(actual, expected);
    case "gt": case "gte": case "lt": case "lte": {
      if (!numeric(actual) || !numeric(expected)) return false;
      const a = Number(actual), e = Number(expected);
      return op === "gt" ? a > e : op === "gte" ? a >= e : op === "lt" ? a < e : a <= e;
    }
    case "contains":
      if (Array.isArray(actual)) return actual.some(v => same(v, expected));
      if (typeof actual === "string") return actual.includes(String(expected));
      if (actual && typeof actual === "object") return String(expected) in actual;
      return false;
    case "matches":
      try { return new RegExp(String(expected)).test(typeof actual === "string" ? actual : JSON.stringify(actual)); }
      catch { return false; }
    case "exists": return actual !== undefined && actual !== null;
    case "absent": return actual === undefined || actual === null;
    default: return false;
  }
}

/** Reads a dot path; numeric segments index arrays ("rolls.0.total"). */
export function getPath(obj, path) {
  let o = obj;
  for (const key of String(path).split(".")) {
    if (o === null || o === undefined) return undefined;
    o = o[key];
  }
  return o;
}

/**
 * What the recording says a path held after step `index`: the latest change to it up to that step, or the step's own
 * record for "step.…" paths. {known: false} when the recording never saw the value change.
 */
export function recordedValue(steps, index, path) {
  if (path.startsWith("step.")) {
    // null too: an edited roll clears its recorded total, which only the run can tell.
    const value = getPath(steps[index], path.slice(5));
    return value === undefined || value === null ? { known: false } : { known: true, value };
  }
  for (let i = index; i >= 0; i--) {
    const change = steps[i]?.changes?.[path];
    if (change) return { known: true, value: change.to };
  }
  return { known: false };
}

/** The test's expectations with one for `path` on `stepId` added (as "=" its value) or, when there, removed. */
export function toggleExpectation(expect, stepId, path, value) {
  const out = structuredClone(expect ?? {});
  const list = out[stepId] ?? [];
  const i = list.findIndex(e => e.path === path);
  if (i === -1) list.push({ path, op: "eq", value });
  else list.splice(i, 1);
  if (list.length) out[stepId] = list;
  else delete out[stepId];
  return out;
}

/** Drops expectations whose step no longer exists. */
export function pruneExpectations(expect, steps) {
  const ids = new Set((steps ?? []).map(s => s.id));
  return Object.fromEntries(Object.entries(expect ?? {}).filter(([id, list]) => ids.has(id) && list?.length));
}
