// Pure rules for test setups (fixtures). No Foundry globals: imported by `node tests/run-node.mjs`.
//
// A fixture: {alias, type, name, source, overrides, items, spellSlots, effects, token}
//   source     {kind: "blank"} | {kind: "uuid", uuid, label} (re-read each run) | {kind: "data", data, label} (a copy)
//   overrides  [{path, value}]                 dot-path edits applied to the actor data before it is created
//   items      [{alias, source, overrides}]    source is "uuid" or "data", as above
//   spellSlots {spell1: {value, max}, …, pact} blank (null) = left as the actor has it
//   effects    ["prone", …]                    status effect ids, switched on after creation
//   token      null | {x, y}                   grid squares on the throwaway test scene

export const SLOT_KEYS = ["spell1", "spell2", "spell3", "spell4", "spell5", "spell6", "spell7", "spell8", "spell9", "pact"];
const ALIAS = /^[a-z0-9][a-z0-9_-]{0,39}$/;

/** "Fire Bolt" -> "fire-bolt"; never empty. */
export function slug(text, fallback = "x") {
  return String(text ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    .slice(0, 40) || fallback;
}

/** `base` itself if free, else base2, base3, … */
export function uniqueAlias(base, taken) {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}${n}`)) n++;
  return `${base}${n}`;
}

/** Typed text from an input: JSON when it parses (16, true, null, [..], "x"), else the plain string. "" = null. */
export function parseValue(text) {
  const raw = String(text ?? "").trim();
  if (raw === "") return null;
  try { return JSON.parse(raw); } catch { return raw; }
}

/** The text an input shows for a stored value (the inverse of parseValue for everything it produces). */
export function formatValue(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") {
    // A string that would parse as something else is shown quoted, so editing it keeps it a string.
    return parseValue(value) === value ? value : JSON.stringify(value);
  }
  return JSON.stringify(value);
}

export function setPath(obj, path, value) {
  const keys = String(path).split(".");
  let o = obj;
  for (const k of keys.slice(0, -1)) {
    if (o[k] === null || typeof o[k] !== "object") o[k] = {};
    o = o[k];
  }
  o[keys.at(-1)] = value;
  return obj;
}

const STRIP = ["_stats", "folder", "sort", "ownership"];

/**
 * Document data ready to create a copy: no _id, stats, folder, sort or ownership (embedded docs keep their _id). The
 * compendium document it came from stays (`_stats.compendiumSource`): modules recognise items by it.
 */
export function cleanDocData(data) {
  const out = structuredClone(data ?? {});
  const source = out._stats?.compendiumSource;
  delete out._id;
  for (const k of STRIP) delete out[k];
  if (source) out._stats = { compendiumSource: source };
  for (const list of ["items", "effects"]) {
    for (const child of out[list] ?? []) delete child._stats;
  }
  return out;
}

/**
 * A value that names another fixture's actor: every string "@alias:<alias>" inside it becomes that alias's uuid (a
 * grapple whose source is the holder: flags.<module>.sourceActor "@alias:pc1"); "@alias:<alias>.id" becomes its document id
 * ("@alias:pc2.token.id"). Unknown aliases stay as they are.
 */
export function resolveAliasRefs(value, aliases = {}) {
  if (typeof value === "string") {
    if (!value.startsWith("@alias:")) return value;
    const ref = value.slice(7);
    if (ref in aliases) return aliases[ref];
    // "<alias>.id": the document id alone (the last part of its uuid), for fields that hold an id ("@alias:pc2.token.id").
    const uuid = ref.endsWith(".id") ? aliases[ref.slice(0, -3)] : undefined;
    return uuid ? uuid.split(".").pop() : value;
  }
  if (Array.isArray(value)) return value.map(v => resolveAliasRefs(v, aliases));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveAliasRefs(v, aliases)]));
  return value;
}

export function applyOverrides(data, overrides = []) {
  for (const { path, value } of overrides) if (path) setPath(data, path, value);
  return data;
}

/** Creation data for a fixture's actor, from its resolved source data (null for a blank actor). */
export function fixtureCreateData(fixture, sourceData) {
  const data = sourceData ? cleanDocData(sourceData) : { type: fixture.type };
  if (fixture.name) data.name = fixture.name;
  data.name ||= fixture.alias;
  data.type ||= fixture.type;
  return applyOverrides(data, fixture.overrides);
}

/** Creation data for one of a fixture's items. */
export function itemCreateData(item, sourceData) {
  return applyOverrides(cleanDocData(sourceData), item.overrides);
}

/** The actor update for the fixture's spell slots: value as given, max through dnd5e's `override`. */
export function slotChanges(spellSlots = {}) {
  const changes = {};
  for (const key of SLOT_KEYS) {
    const slot = spellSlots[key];
    if (!slot) continue;
    if (slot.value !== null && slot.value !== undefined) changes[`system.spells.${key}.value`] = Number(slot.value);
    if (slot.max !== null && slot.max !== undefined) changes[`system.spells.${key}.override`] = Number(slot.max);
  }
  return changes;
}

/**
 * dnd5e values set often enough to get their own box in the editor. Each box is just an override on `path`
 * (plus the fixed overrides in `with`); `types` limits it to some actor types; `text` stores the value as a string
 * (dnd5e speeds are formula fields).
 */
export const DND5E_QUICK = [
  { key: "hp", group: "vitals", path: "system.attributes.hp.value" },
  { key: "hpMax", group: "vitals", path: "system.attributes.hp.max" },
  { key: "hpTemp", group: "vitals", path: "system.attributes.hp.temp" },
  { key: "ac", group: "vitals", path: "system.attributes.ac.flat", with: { "system.attributes.ac.calc": "flat" } },
  { key: "exhaustion", group: "vitals", path: "system.attributes.exhaustion" },
  { key: "cr", group: "vitals", path: "system.details.cr", types: ["npc"] },
  ...["walk", "fly", "swim", "climb", "burrow"].map(key => ({ key, group: "speed", path: `system.attributes.movement.${key}`, text: true })),
  ...["str", "dex", "con", "int", "wis", "cha"].map(key => ({ key, group: "abilities", path: `system.abilities.${key}.value` }))
];

/** What the quick boxes of a new blank PC or NPC start with (CR stays blank). */
export const DND5E_DEFAULTS = {
  hp: 10, hpMax: 10, hpTemp: 0, ac: 12, exhaustion: 0,
  walk: 30, fly: 0, swim: 0, climb: 0, burrow: 0,
  str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10
};

/** Fills a fixture's quick boxes with the defaults. */
export function applyQuickDefaults(fixture, defaults = DND5E_DEFAULTS, defs = DND5E_QUICK) {
  for (const def of quickFieldsFor(fixture.type, defs)) {
    if (def.key in defaults) setQuickValue(fixture, def, defaults[def.key]);
  }
  return fixture;
}

/** Clears the quick boxes that still hold their default, so an actor dropped onto the fixture keeps its own stats. */
export function stripQuickDefaults(fixture, defaults = DND5E_DEFAULTS, defs = DND5E_QUICK) {
  for (const def of defs) {
    if (!(def.key in defaults)) continue;
    const value = quickValue(fixture, def);
    if (value !== null && String(value) === String(defaults[def.key])) setQuickValue(fixture, def, null);
  }
  return fixture;
}

/** The quick boxes that apply to an actor type. */
export const quickFieldsFor = (type, defs = DND5E_QUICK) => defs.filter(d => !d.types || d.types.includes(type));

/** Every path the quick boxes own (their overrides don't show in the free-form list). */
export const quickPaths = (defs = DND5E_QUICK) => new Set(defs.flatMap(d => [d.path, ...Object.keys(d.with ?? {})]));

/** A quick box's value, from the fixture's overrides (null = not set). */
export function quickValue(fixture, def) {
  return fixture.overrides?.find(o => o.path === def.path)?.value ?? null;
}

/** Sets (or with null, clears) a quick box: replaces its overrides on the fixture. */
export function setQuickValue(fixture, def, value) {
  const owned = new Set([def.path, ...Object.keys(def.with ?? {})]);
  fixture.overrides = (fixture.overrides ?? []).filter(o => !owned.has(o.path));
  if (value === null || value === undefined || value === "") return fixture;
  fixture.overrides.push({ path: def.path, value: def.text ? String(value) : Number(value) });
  for (const [path, v] of Object.entries(def.with ?? {})) fixture.overrides.push({ path, value: v });
  return fixture;
}

/** The first free alias of the form base1, base2, … */
export function numberedAlias(base, taken) {
  const used = new Set(taken);
  let n = 1;
  while (used.has(`${base}${n}`)) n++;
  return `${base}${n}`;
}

export function newFixture(type, takenAliases) {
  const base = type === "character" ? "pc" : type === "npc" ? "npc" : slug(type);
  return {
    alias: numberedAlias(base, takenAliases),
    type, name: "", source: { kind: "blank" }, overrides: [], items: [], spellSlots: {}, effects: [], token: null
  };
}

/** Problems that stop a setup from being built, as short messages (empty = fine). */
export function setupProblems(setup) {
  const problems = [];
  const aliases = new Set();
  for (const f of setup?.fixtures ?? []) {
    if (!ALIAS.test(f.alias ?? "")) problems.push(`"${f.alias}" isn't a valid alias (a-z, 0-9, - and _).`);
    else if (aliases.has(f.alias)) problems.push(`The alias "${f.alias}" is used twice.`);
    aliases.add(f.alias);
    const itemAliases = new Set();
    for (const item of f.items ?? []) {
      if (!ALIAS.test(item.alias ?? "")) problems.push(`"${f.alias}.${item.alias}" isn't a valid item alias.`);
      else if (itemAliases.has(item.alias)) problems.push(`The item alias "${f.alias}.${item.alias}" is used twice.`);
      itemAliases.add(item.alias);
    }
  }
  return problems;
}

/** The suite with `test` put in place of the test with the same id (or added). */
export function replaceTest(suite, test) {
  const s = structuredClone(suite);
  const i = s.tests.findIndex(t => t.id === test.id);
  if (i === -1) s.tests.push(structuredClone(test));
  else s.tests[i] = structuredClone(test);
  return s;
}
