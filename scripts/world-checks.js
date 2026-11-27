// Expected values outside the test's actors: what's on screen, world documents, settings, module APIs and JavaScript
// expressions. The path syntax is parsed by expect-rules.js (parseExternal); this reads the live values.
import { EXTERNAL_ROOTS, parseExternal, getPath } from "./expect-rules.js";
import { plainData } from "./step-rules.js";
import { flattenPaths } from "./paths.js";
import { findApp, OWN_APPS } from "./ui.js";

const AsyncFunction = (async () => {}).constructor;
const text = el => el.textContent.replace(/\s+/g, " ").trim();
const plain = v => (v?.documentName ? v.toObject() : plainData(v));
const docFinder = p => game.collections.get(p.type)?.find(d => String(foundry.utils.getProperty(d, p.key)) === p.value);

/**
 * The live value of an outside path (undefined when there's nothing there). Screen paths give the text of the matching
 * elements, one per line, so "contains" finds a name among them. `aliases` / `record` are what a "js:" expression
 * sees as `actors` (alias -> Actor) and `step` (the step and what running it gave).
 */
export async function externalValue(path, { aliases = {}, record = {} } = {}) {
  const p = parseExternal(path);
  switch (p?.kind) {
    case "screen": {
      const app = findApp(p.app);
      const els = !app ? [] : p.selector ? [...app.element.querySelectorAll(p.selector)] : [app.element];
      return els.length ? els.map(text).join("\n") : undefined;
    }
    case "doc": {
      const doc = docFinder(p);
      return doc ? plain(p.path ? foundry.utils.getProperty(doc, p.path) : doc) : undefined;
    }
    case "setting": {
      if (!game.settings.settings.has(`${p.module}.${p.key}`)) return undefined;
      const value = plain(game.settings.get(p.module, p.key));
      return p.path ? getPath(value, p.path) : value;
    }
    case "api": {
      const api = game.modules.get(p.module)?.api;
      return plain(p.path ? foundry.utils.getProperty(api, p.path) : api);
    }
    case "js": {
      const actors = Object.fromEntries(Object.entries(aliases).filter(([alias]) => !alias.includes("."))
        .map(([alias, uuid]) => [alias, fromUuidSync(uuid)]));
      return plain(await new AsyncFunction("game", "actors", "step", `return (${p.code});`)(game, actors, record));
    }
    default: return undefined;
  }
}

/** The values of every outside path in a step's expectations: {path: value}. A path that throws is noted, and undefined. */
export async function externalValues(expectations = [], context = {}, note = () => {}) {
  const out = {};
  for (const { path } of expectations) {
    if (!EXTERNAL_ROOTS.some(root => String(path).startsWith(root)) || path in out) continue;
    try {
      out[path] = await externalValue(path, context);
    } catch (err) {
      out[path] = undefined;
      note(`${path}: ${err.message}`);
    }
  }
  return out;
}

/**
 * Completion entries ({path, value, leaf}) for outside paths: the roots always; once one is typed, what it can name
 * now (open windows, world documents and a typed document's data, settings, module APIs).
 */
export function externalEntries(typed = "") {
  const out = EXTERNAL_ROOTS.map(path => ({ path, value: undefined, leaf: true }));
  const add = (path, value) => {
    const data = plainData(value);
    out.push({ path, value: data, leaf: data === null || typeof data !== "object" });
    if (data && typeof data === "object") flattenPaths(data, path, out);
  };
  if (typed.startsWith("screen:")) {
    for (const app of foundry.applications.instances.values()) {
      if (app.rendered && !OWN_APPS.test(app.constructor.name)) out.push({ path: `screen:${app.constructor.name}`, value: app.title, leaf: true });
    }
  } else if (typed.startsWith("doc:")) {
    const p = parseExternal(typed.replace(/\.$/, ""));
    const doc = p && docFinder(p);
    if (doc) add(`doc:${p.type}[${p.key}=${p.value}]`, doc.toObject());
    else {
      for (const coll of game.collections) {
        const type = coll.documentName;
        if (!typed.startsWith(`doc:${type}[`)) { out.push({ path: `doc:${type}[name=`, value: undefined, leaf: true }); continue; }
        for (const d of coll) out.push({ path: `doc:${type}[name=${d.name}]`, value: undefined, leaf: false });
      }
    }
  } else if (typed.startsWith("setting:")) {
    for (const key of game.settings.settings.keys()) {
      const [module, name] = [key.slice(0, key.indexOf(".")), key.slice(key.indexOf(".") + 1)];
      try { add(`setting:${key}`, game.settings.get(module, name)); } catch { /* not readable here */ }
    }
  } else if (typed.startsWith("api:")) {
    for (const mod of game.modules) if (mod.active && mod.api) add(`api:${mod.id}`, mod.api);
  }
  return out;
}
