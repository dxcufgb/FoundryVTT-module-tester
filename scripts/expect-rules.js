// Pure rules for expected values. No Foundry globals: imported by `node tests/run-node.mjs`.
//
// test.expect = {[stepId]: [{path, op, value}]}, checked after that step (and its burst) has run.
//   path  "pc1.system.attributes.ac.value", "pc1.statuses", "pc1.items.shield.uses.spent": the watched state, as in
//         a step's `changes`; or "step.rolls.0.total", "step.answer.button", "step.text": the step's own record.
//         Or outside the test's actors (read by world-checks.js when the step has run; see parseExternal):
//         "screen:SuiteApp .dxmt-folder .dxmt-name"   the text of the matching elements of an open window
//         "doc:Folder[name=Notes].color"              a world document, found by a field, then a path into it
//         "setting:core.time" / "api:<module>.<path>" a setting's value / a module API value
//         "js:game.folders.size"                      a JavaScript expression (await allowed)
//   op    one of OPS; value is typed (16, true, "text", [..]); exists / absent / changed ignore it. "changed": the value
//         differs from what it was at the last checkpoint before this step (or the start), e.g. a summon's square
//         "scene.others.spectral-mind", which differs from run to run.

export const OPS = ["eq", "ne", "gt", "gte", "lt", "lte", "contains", "excludes", "matches", "exists", "absent", "changed"];
export const OP_LABELS = { eq: "=", ne: "≠", gt: ">", gte: "≥", lt: "<", lte: "≤", contains: "contains", excludes: "doesn't contain", matches: "matches", exists: "exists", absent: "absent", changed: "changed" };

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
    case "excludes": return !checkValue(actual, "contains", expected);   // nothing there contains nothing
    case "matches":
      try { return new RegExp(String(expected)).test(typeof actual === "string" ? actual : JSON.stringify(actual)); }
      catch { return false; }
    case "exists": return actual !== undefined && actual !== null;
    case "absent": return actual === undefined || actual === null;
    case "changed": return !same(actual ?? null, expected ?? null);   // expected: the value at the last checkpoint
    default: return false;
  }
}

/** The prefixes of paths outside the test's actors. */
export const EXTERNAL_ROOTS = ["screen:", "doc:", "setting:", "api:", "js:"];
export const isExternal = path => EXTERNAL_ROOTS.some(root => String(path ?? "").startsWith(root));

/**
 * An outside path, parsed: {kind: "screen", app, selector} (the first space ends the window's class name),
 * {kind: "doc", type, key, value, path}, {kind: "setting", module, key, path}, {kind: "api", module, path},
 * {kind: "js", code}; null when it isn't one or doesn't parse. `path` is "" for the whole thing.
 */
export function parseExternal(path) {
  const text = String(path ?? "");
  if (text.startsWith("screen:")) {
    const [, app, selector = ""] = /^screen:(\S+)\s*(.*)$/.exec(text) ?? [];
    return app ? { kind: "screen", app, selector: selector.trim() } : null;
  }
  if (text.startsWith("doc:")) {
    const m = /^doc:(\w+)\[([\w.]+)=([^\]]*)\](?:\.(.+))?$/.exec(text);
    return m ? { kind: "doc", type: m[1], key: m[2], value: m[3], path: m[4] ?? "" } : null;
  }
  if (text.startsWith("setting:")) {
    const m = /^setting:([^.]+)\.([^.]+)(?:\.(.+))?$/.exec(text);
    return m ? { kind: "setting", module: m[1], key: m[2], path: m[3] ?? "" } : null;
  }
  if (text.startsWith("api:")) {
    const m = /^api:([^.]+)(?:\.(.+))?$/.exec(text);
    return m ? { kind: "api", module: m[1], path: m[2] ?? "" } : null;
  }
  if (text.startsWith("js:")) return text.slice(3).trim() ? { kind: "js", code: text.slice(3).trim() } : null;
  return null;
}

// Classes that say how an element looks right now (state, icons), not what it is: left out of picked selectors.
const STATE_CLASS = /^(fa|fas|far|fab|fa-.*|active|open|expanded|collapsed|selected|hover|focus|focused|disabled|hidden|dragging|dragover|empty)$|-(active|open|expanded|collapsed|selected|hover|focus|disabled|hidden|dragging|dragover)$/;
const SAFE_CLASS = /^-?[_a-zA-Z][\w-]*$/;

/**
 * The selector for a picked element, from `chain` ([{tag, classes}], from just inside the window down to the clicked
 * element): the nearest element with stable classes (an icon climbs to what it sits in), under its nearest classed
 * ancestor, e.g. ".dxmt-row.dxmt-folder .dxmt-name" — so it matches that kind of element in every row, not one row.
 * Returns {selector, target}: target is the chain index the selector names (-1 for the whole window).
 */
export function screenSelector(chain = []) {
  const part = n => {
    const cls = (n.classes ?? []).filter(c => SAFE_CLASS.test(c) && !STATE_CLASS.test(c));
    return cls.length ? cls.map(c => `.${c}`).join("") : null;
  };
  if (!chain.length) return { selector: "", target: -1 };
  let target = chain.length - 1;
  while (target >= 0 && !part(chain[target])) target--;
  if (target < 0) target = chain.length - 1;      // nothing classed: the clicked element by its tag
  const own = part(chain[target]) ?? chain[target].tag;
  let anc = target - 1;
  while (anc >= 0 && !part(chain[anc])) anc--;
  return { selector: anc >= 0 ? `${part(chain[anc])} ${own}` : own, target };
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
  if (isExternal(path)) return { known: false };   // only read when the test runs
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
