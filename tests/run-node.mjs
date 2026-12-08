// node tests/run-node.mjs — the suite file rules, without Foundry.
import assert from "node:assert/strict";
import {
  emptySuite, serializeSuite, isStale, suiteDir, buildTree, newTest, addFolder, addTest, rename, move, remove,
  folderAndBelow, exportFolder, importFolder
} from "../scripts/suite.js";
import {
  slug, uniqueAlias, numberedAlias, parseValue, formatValue, setPath, cleanDocData, fixtureCreateData, itemCreateData,
  slotChanges, newFixture, setupProblems, replaceTest, DND5E_QUICK, quickFieldsFor, quickPaths, quickValue, setQuickValue,
  applyQuickDefaults, stripQuickDefaults, resolveAliasRefs
} from "../scripts/fixture-rules.js";
import { flattenPaths, completePath, valueHint } from "../scripts/paths.js";
import {
  plainData, snapshotDiff, reverseAliases, rollRecord, cleanChanges, describeStep, D20_TYPES, setDieResult, setAdvantage,
  setCritical
} from "../scripts/step-rules.js";
import { checkValue, getPath, recordedValue, toggleExpectation, pruneExpectations, isExternal, parseExternal, screenSelector } from "../scripts/expect-rules.js";
import {
  diceQueue, takeResult, borrowDie, frontLoad, rollsItself, advantageConfig, CONFIG_DIALOG, chatMatches, checkStep, stepStatus, testStatus, testsInFolder
} from "../scripts/run-rules.js";
import {
  ADDABLE, FIELDS, fieldsFor, newStep, setStepField, toggleInList, moveStep, addDie, removeDie, encodeItemRef, decodeItemRef
} from "../scripts/step-forms.js";
import { proposeOptimisations, applyOptimisations } from "../scripts/optimiser.js";

assert.equal(suiteDir("dxcufgbs-quest-log"), "modules/dxcufgbs-quest-log/tests");
assert.deepEqual(emptySuite("m"), { schema: 1, module: "m", revision: 0, folders: [], tests: [] });

// Same data in a different key order gives the same file; array order is kept; the file ends with a newline.
const a = serializeSuite({ b: 1, a: { d: [3, 1], c: 2 } });
const b = serializeSuite({ a: { c: 2, d: [3, 1] }, b: 1 });
assert.equal(a, b);
assert.equal(a, '{\n  "a": {\n    "c": 2,\n    "d": [\n      3,\n      1\n    ]\n  },\n  "b": 1\n}\n');

// Stale only when the revision on disk moved; a missing file counts as revision 0.
assert.equal(isStale({ revision: 3 }, { revision: 3 }), false);
assert.equal(isStale({ revision: 3 }, { revision: 4 }), true);
assert.equal(isStale(emptySuite("m"), emptySuite("m")), false);
assert.equal(isStale({ revision: 1 }, emptySuite("m")), true);

// ---- Folder tree
let n = 0;
const makeId = () => `id${++n}`;
let s = emptySuite("m");
s = addFolder(s, "A", "  Spells   ");
s = addFolder(s, "B", "Reactions", "A");
s = addFolder(s, "C", "attacks");
s = addTest(s, "t1", "Shield", "B");
s = addTest(s, "t2", "Root test");
s = addTest(s, "t3", "Fire Bolt", "A");
assert.equal(s.folders[0].name, "Spells");                       // names are cleaned
assert.deepEqual(emptySuite("m").folders, []);                   // inputs are never changed

let tree = buildTree(s);
assert.deepEqual(tree.folders.map(f => f.name), ["attacks", "Spells"]); // sorted, case-insensitive
assert.deepEqual(tree.tests.map(t => t.id), ["t2"]);
assert.deepEqual(tree.folders[1].folders[0].tests.map(t => t.id), ["t1"]);
assert.deepEqual(newTest("x", "").name, "New test");

// A folder whose parent vanished shows at the root instead of disappearing.
assert.deepEqual(buildTree({ ...s, folders: [{ id: "Z", name: "Lost", parent: "gone" }], tests: [] }).folders.map(f => f.id), ["Z"]);

s = rename(s, "test", "t2", "Renamed");
assert.equal(s.tests.find(t => t.id === "t2").name, "Renamed");
assert.equal(rename(s, "folder", "C", "   ").folders.find(f => f.id === "C").name, "attacks"); // blank keeps the name

// Moves; a folder can't go into itself or below itself.
s = move(s, "test", "t2", "C");
assert.equal(s.tests.find(t => t.id === "t2").folder, "C");
assert.throws(() => move(s, "folder", "A", "B"));
assert.throws(() => move(s, "folder", "A", "A"));
assert.equal(move(s, "folder", "B", null).folders.find(f => f.id === "B").parent, null);

// Deleting a folder takes everything inside it.
const del = remove(s, "folder", "A");
assert.deepEqual(del.folders.map(f => f.id), ["C"]);
assert.deepEqual(del.tests.map(t => t.id), ["t2"]);
assert.deepEqual(remove(s, "test", "t1").tests.map(t => t.id), ["t2", "t3"]);
assert.deepEqual([...folderAndBelow(s, "A")].sort(), ["A", "B"]);

// Export a folder and import it elsewhere: fresh ids, structure kept, the root re-hung under the target.
const exp = exportFolder(s, "A");
assert.equal(exp.kind, "dxmt-folder");
assert.deepEqual(exp.folders.map(f => [f.id, f.parent]), [["A", null], ["B", "A"]]);
assert.deepEqual(exp.tests.map(t => t.id).sort(), ["t1", "t3"]);
const imp = importFolder(s, exp, "C", makeId);
const added = imp.folders.slice(s.folders.length);
assert.equal(added.length, 2);
assert.equal(added[0].parent, "C");
assert.equal(added[1].parent, added[0].id);
assert.ok(!s.folders.some(f => added.some(a => a.id === f.id)));
const addedTests = imp.tests.slice(s.tests.length);
assert.deepEqual(addedTests.map(t => t.name).sort(), ["Fire Bolt", "Shield"]);
assert.ok(addedTests.every(t => added.some(f => f.id === t.folder)));
assert.throws(() => importFolder(s, { kind: "other" }, null, makeId));
assert.equal(exportFolder(s).tests.length, 3);                   // null = whole suite

console.log("suite rules: all checks passed");

// ---- Fixture rules
assert.equal(slug("Fire Bolt!"), "fire-bolt");
assert.equal(slug("   "), "x");
assert.equal(uniqueAlias("shield", ["shield", "shield2"]), "shield3");
assert.equal(uniqueAlias("shield", []), "shield");
assert.equal(numberedAlias("pc", ["pc1", "npc1"]), "pc2");

// Typed values round-trip through the input text.
for (const [text, value] of [["16", 16], ["true", true], ["", null], ["hello", "hello"], ['"16"', "16"], ["[1,2]", [1, 2]]]) {
  assert.deepEqual(parseValue(text), value, text);
}
for (const value of [16, true, "hello", "16", "true", [1, 2], { a: 1 }]) assert.deepEqual(parseValue(formatValue(value)), value);
assert.equal(formatValue(null), "");

assert.deepEqual(setPath({}, "system.abilities.dex.value", 16), { system: { abilities: { dex: { value: 16 } } } });

// A copy loses ids and world bookkeeping; embedded docs keep their _id but lose _stats.
const src = { _id: "a", name: "Hero", folder: "f", sort: 5, ownership: { u: 3 }, _stats: { x: 1 },
  items: [{ _id: "i1", name: "Sword", _stats: { y: 1 } }], flags: { mod: { k: 1 } } };
const clean = cleanDocData(src);
assert.deepEqual(clean, { name: "Hero", items: [{ _id: "i1", name: "Sword" }], flags: { mod: { k: 1 } } });
assert.equal(src._id, "a");                                      // the source is untouched

const fx = newFixture("character", ["pc1"]);
assert.equal(fx.alias, "pc2");
assert.equal(newFixture("npc", []).alias, "npc1");
assert.deepEqual(fixtureCreateData({ ...fx, overrides: [{ path: "system.attributes.hp.value", value: 7 }] }, null),
  { type: "character", name: "pc2", system: { attributes: { hp: { value: 7 } } } });
assert.equal(fixtureCreateData({ ...fx, name: "Bob" }, src).name, "Bob");
assert.equal(fixtureCreateData(fx, src).name, "Hero");
assert.deepEqual(itemCreateData({ overrides: [{ path: "system.levels", value: 5 }] }, { _id: "c", name: "Wizard", system: { levels: 1 } }),
  { name: "Wizard", system: { levels: 5 } });

assert.deepEqual(slotChanges({ spell1: { value: 2, max: 4 }, spell3: { value: 0, max: null }, pact: { value: null, max: 2 }, bogus: { value: 1 } }), {
  "system.spells.spell1.value": 2, "system.spells.spell1.override": 4,
  "system.spells.spell3.value": 0, "system.spells.pact.override": 2
});

assert.deepEqual(setupProblems({ fixtures: [fx, { ...fx, items: [{ alias: "a" }, { alias: "a" }] }, { alias: "Bad Alias", items: [] }] }), [
  'The alias "pc2" is used twice.', 'The item alias "pc2.a" is used twice.', '"Bad Alias" isn\'t a valid alias (a-z, 0-9, - and _).'
]);
assert.deepEqual(setupProblems({ fixtures: [fx] }), []);

const withT = replaceTest(s, { ...s.tests[0], name: "Changed" });
assert.equal(withT.tests[0].name, "Changed");
assert.equal(withT.tests.length, s.tests.length);
assert.equal(replaceTest(s, { id: "new", name: "N" }).tests.length, s.tests.length + 1);
assert.notEqual(s.tests[0].name, "Changed");

// Quick boxes are overrides: AC brings its "flat" calculation along, speeds are stored as text, clearing removes both.
const acDef = DND5E_QUICK.find(d => d.key === "ac");
const walkDef = DND5E_QUICK.find(d => d.key === "walk");
const q = { overrides: [{ path: "flags.x", value: 1 }] };
setQuickValue(q, acDef, "17");
setQuickValue(q, walkDef, 25);
assert.deepEqual(q.overrides, [{ path: "flags.x", value: 1 }, { path: "system.attributes.ac.flat", value: 17 },
  { path: "system.attributes.ac.calc", value: "flat" }, { path: "system.attributes.movement.walk", value: "25" }]);
assert.equal(quickValue(q, acDef), 17);
setQuickValue(q, acDef, 18);                                     // replaced, not added twice
assert.equal(q.overrides.filter(o => o.path.startsWith("system.attributes.ac")).length, 2);
setQuickValue(q, acDef, null);
assert.deepEqual(q.overrides.map(o => o.path), ["flags.x", "system.attributes.movement.walk"]);
assert.equal(quickValue(q, acDef), null);
assert.ok(quickFieldsFor("npc").some(d => d.key === "cr"));
assert.ok(!quickFieldsFor("character").some(d => d.key === "cr"));
assert.ok(quickPaths().has("system.attributes.ac.calc"));

// Defaults for a new blank actor; CR (NPC only) stays blank.
const dpc = applyQuickDefaults(newFixture("character", []));
assert.equal(quickValue(dpc, DND5E_QUICK.find(d => d.key === "hp")), 10);
assert.equal(quickValue(dpc, acDef), 12);
assert.equal(quickValue(dpc, walkDef), "30");
assert.equal(quickValue(dpc, DND5E_QUICK.find(d => d.key === "cha")), 10);
assert.ok(dpc.overrides.some(o => o.path === "system.attributes.ac.calc" && o.value === "flat"));
const dnpc = applyQuickDefaults(newFixture("npc", []));
assert.equal(quickValue(dnpc, DND5E_QUICK.find(d => d.key === "cr")), null);
assert.equal(dnpc.overrides.length, dpc.overrides.length);                       // same boxes, CR not set
// Dropping an actor on it later clears untouched defaults but keeps what was changed (and free-form overrides).
setQuickValue(dpc, DND5E_QUICK.find(d => d.key === "hp"), 25);
dpc.overrides.push({ path: "flags.x", value: 1 });
stripQuickDefaults(dpc);
assert.deepEqual(dpc.overrides, [{ path: "system.attributes.hp.value", value: 25 }, { path: "flags.x", value: 1 }]);

console.log("fixture rules: all checks passed");

// ---- Path completion
const shape = { name: "Hero", system: { abilities: { dex: { value: 14 }, str: { value: 10 } }, attributes: { hp: { value: 7, max: 7 } } },
  flags: { "my-mod": { mark: true } }, items: [1, 2] };
const entries = flattenPaths(shape);
assert.ok(entries.some(e => e.path === "system.abilities.dex.value" && e.value === 14 && e.leaf));
assert.ok(entries.some(e => e.path === "system.abilities" && !e.leaf));
assert.ok(entries.some(e => e.path === "items" && e.leaf));                       // arrays are leaves
assert.ok(!entries.some(e => e.path.startsWith("items.")));
const withArrays = flattenPaths({ rolls: [{ total: 23 }] }, "", [], true);
assert.deepEqual(withArrays.map(e => [e.path, e.leaf]), [["rolls", false], ["rolls.0", false], ["rolls.0.total", true]]);
const paths = typed => completePath(entries, typed).map(e => e.path);
assert.deepEqual(paths(""), ["flags", "items", "name", "system"]);               // first segment
assert.deepEqual(paths("sys"), ["system"]);
assert.deepEqual(paths("system"), ["system.abilities", "system.attributes"]);    // a dot at the cursor is stepped over
assert.deepEqual(paths("system."), ["system.abilities", "system.attributes"]);
assert.deepEqual(paths("system.ab"), ["system.abilities"]);
assert.deepEqual(paths("system.abilities."), ["system.abilities.dex", "system.abilities.str"]);
assert.deepEqual(paths("SYSTEM.ABILITIES.D"), ["system.abilities.dex"]);        // case-insensitive
assert.deepEqual(paths("system.abilities.dex.value"), []);                      // complete: nothing further
assert.deepEqual(paths("hp.m"), ["system.attributes.hp.max"]);                   // no prefix match: substring, whole path
assert.deepEqual(paths("flags.my"), ["flags.my-mod"]);
assert.equal(completePath(entries, "", 2).length, 2);
assert.equal(valueHint({ leaf: true, value: 14 }), "14");
assert.equal(valueHint({ leaf: true, value: "x" }), '"x"');
assert.equal(valueHint({ leaf: false }), "{…}");
assert.equal(valueHint({ leaf: true, value: [1, 2, 3] }), "[3]");
assert.equal(valueHint({ leaf: true, value: undefined }), "–");
assert.equal(valueHint({ leaf: true, value: null }), "null");

console.log("path completion: all checks passed");

// ---- Step rules
class Model { constructor() { this.hp = { value: 7 }; this._source = { x: 1 }; this.parent = {}; this.fn = () => 1; } }
const live = new Model();
live.statuses = new Set(["prone", "blinded"]);
live.doc = { documentName: "Actor" };
live.inf = Infinity;
live.self = live;                                               // a cycle
assert.deepEqual(plainData(live), { hp: { value: 7 }, statuses: ["blinded", "prone"], inf: null });
assert.deepEqual(plainData({ m: new Map([["a", 1]]), arr: [1, undefined] }), { m: { a: 1 }, arr: [1, null] });

assert.deepEqual(snapshotDiff({ pc1: { hp: 10, s: ["a"] }, gone: 1 }, { pc1: { hp: 7, s: ["a"] }, added: 2 }), {
  "pc1.hp": { from: 10, to: 7 }, gone: { from: 1, to: null }, added: { from: null, to: 2 }
});
assert.deepEqual(snapshotDiff({ a: [1, 2] }, { a: [1, 2] }), {});
assert.deepEqual(snapshotDiff({ a: [1, 2] }, { a: [2, 1] }), { a: { from: [1, 2], to: [2, 1] } });

assert.equal(reverseAliases({ pc1: "Actor.a", "pc1.token": "Scene.s.Token.t" }).get("Scene.s.Token.t"), "pc1.token");

assert.deepEqual(rollRecord({ formula: "2d20kh", total: 9, dice: [{ faces: 20, results: [{ result: 2, active: false }, { result: 9, active: true }] }] }),
  { formula: "2d20kh", total: 9, dice: [{ faces: 20, results: [2, 9], dropped: [0] }] });
assert.deepEqual(rollRecord({ formula: "1d6+2", total: 5, dice: [{ faces: 6, results: [{ result: 3, active: true }] }] }).dice,
  [{ faces: 6, results: [3] }]);

assert.deepEqual(cleanChanges({ _id: "x", system: { attributes: { hp: { value: 5 } } }, _stats: { m: 1 }, flags: { "-=old": null } }),
  { "system.attributes.hp.value": 5 });

assert.equal(describeStep({ op: "useActivity", actor: "npc1", item: { name: "Scimitar" }, activity: { name: "Attack" }, targets: ["pc1"] }),
  "npc1 uses Scimitar (Attack) → pc1");
assert.equal(describeStep({ op: "enchant", actor: "pc1", by: "pc1", item: { alias: "item" }, target: { alias: "weapon" } }),
  "pc1's item enchants pc1's weapon");
assert.equal(describeStep({ op: "roll", actor: "pc1", type: "skill", skill: "acr", advantageMode: 1, rolls: [{ total: 9 }] }),
  "pc1 rolls skill acr (advantage): 9");
assert.equal(describeStep({ op: "roll", actor: "npc1", type: "attack", activity: { id: "a" }, item: { alias: "scimitar" }, rolls: [{ total: 18 }] }),
  "npc1 rolls attack scimitar: 18");
assert.equal(describeStep({ op: "target", targets: [] }), "clear targets");
assert.equal(describeStep({ op: "update", actor: "pc1", values: { a: 1, b: 2, c: 3 } }), "pc1: a, b +1");
// An update step's payload and its burst diff live in different fields, so neither overwrites the other.
assert.equal(describeStep({ op: "update", actor: "pc1", values: { a: 1 }, changes: { "pc1.a": { from: 0, to: 1 } } }), "pc1: a");
assert.equal(describeStep({ op: "dialog", title: "Check", answer: { button: "advantage" } }), "dialog: Check → advantage");
assert.equal(describeStep({ op: "checkpoint" }), "checkpoint");

// Steering a roll step.
const atkStep = { type: "attack", rolls: [{ total: 23, dice: [{ faces: 20, results: [19] }] }] };
setDieResult(atkStep, 0, 0, 0, 3);
assert.deepEqual(atkStep.rolls[0], { total: null, dice: [{ faces: 20, results: [3] }] });
setDieResult(atkStep, 0, 0, 0, 25);                               // clamped to the die
assert.equal(atkStep.rolls[0].dice[0].results[0], 20);
setDieResult(atkStep, 0, 0, 0, 3);
setAdvantage(atkStep, 1);
assert.deepEqual(atkStep.rolls[0].dice[0], { faces: 20, results: [3, 3], dropped: [1] });
assert.equal(atkStep.advantageMode, 1);
setDieResult(atkStep, 0, 0, 1, 17);                               // advantage keeps the higher
assert.deepEqual(atkStep.rolls[0].dice[0].dropped, [0]);
setAdvantage(atkStep, -1);                                        // disadvantage keeps the lower
assert.deepEqual(atkStep.rolls[0].dice[0].dropped, [1]);
setAdvantage(atkStep, 0);
assert.deepEqual(atkStep.rolls[0].dice[0], { faces: 20, results: [3] });
assert.ok(!("advantageMode" in atkStep));
const dmgStep = { type: "damage", rolls: [{ total: 6, dice: [{ faces: 6, results: [1, 3] }] }] };
setCritical(dmgStep, false);
assert.deepEqual(dmgStep.rolls[0].dice[0].results, [1]);
setCritical(dmgStep, true);
assert.deepEqual(dmgStep.rolls[0].dice[0].results, [1, 1]);
assert.equal(dmgStep.critical, true);
assert.ok(D20_TYPES.has("savingThrow") && !D20_TYPES.has("damage"));
assert.deepEqual(diceQueue({ random: true, rolls: [{ dice: [{ faces: 20, results: [5] }] }] }), []);

console.log("step rules: all checks passed");

// ---- Expectation rules
assert.ok(checkValue(16, "eq", 16));
assert.ok(checkValue("16", "eq", 16));                            // a formula field holding "16" equals 16
assert.ok(!checkValue(16, "eq", 17));
assert.ok(checkValue(["prone", "shield"], "eq", ["prone", "shield"]));
assert.ok(checkValue(16, "ne", 15));
assert.ok(checkValue(15, "gt", 10) && checkValue(10, "gte", 10) && checkValue(3, "lt", 4) && checkValue(4, "lte", 4));
assert.ok(!checkValue("abc", "gt", 1));
assert.ok(checkValue(["Prone", "Shield"], "contains", "Shield"));
assert.ok(!checkValue(["Prone"], "contains", "Shield"));
assert.ok(checkValue("Attack hits", "contains", "hits"));
assert.ok(checkValue({ shield: {} }, "contains", "shield"));
assert.ok(checkValue("Scimitar - Attack Roll", "matches", "^Scim"));
assert.ok(!checkValue("x", "matches", "("));                      // a broken regex fails, never throws
assert.ok(checkValue(0, "exists") && !checkValue(null, "exists") && checkValue(undefined, "absent"));
assert.ok(!checkValue(1, "bogus", 1));

assert.equal(getPath({ rolls: [{ total: 23 }] }, "rolls.0.total"), 23);
assert.equal(getPath({ a: null }, "a.b"), undefined);

const recSteps = [
  { id: "s1", op: "target" },
  { id: "s2", op: "roll", rolls: [{ total: 23 }], changes: { "pc1.system.attributes.hp.value": { from: 10, to: 4 } } },
  { id: "s3", op: "chat", text: "hit" },
  { id: "s4", op: "useActivity", changes: { "pc1.system.attributes.hp.value": { from: 4, to: 0 } } }
];
assert.deepEqual(recordedValue(recSteps, 0, "pc1.system.attributes.hp.value"), { known: false });
assert.deepEqual(recordedValue(recSteps, 2, "pc1.system.attributes.hp.value"), { known: true, value: 4 });
assert.deepEqual(recordedValue(recSteps, 3, "pc1.system.attributes.hp.value"), { known: true, value: 0 });
assert.deepEqual(recordedValue(recSteps, 1, "step.rolls.0.total"), { known: true, value: 23 });
assert.deepEqual(recordedValue(recSteps, 2, "step.text"), { known: true, value: "hit" });
assert.deepEqual(recordedValue(recSteps, 2, "step.nope"), { known: false });
assert.deepEqual(recordedValue([{ rolls: [{ total: null }] }], 0, "step.rolls.0.total"), { known: false });   // an edited roll

let ex = toggleExpectation({}, "s2", "pc1.hp", 4);
assert.deepEqual(ex, { s2: [{ path: "pc1.hp", op: "eq", value: 4 }] });
ex = toggleExpectation(ex, "s2", "pc1.ac", 15);
assert.equal(ex.s2.length, 2);
ex = toggleExpectation(toggleExpectation(ex, "s2", "pc1.hp"), "s2", "pc1.ac");
assert.deepEqual(ex, {});                                        // an emptied step disappears
assert.deepEqual(pruneExpectations({ s2: [{ path: "a" }], gone: [{ path: "b" }], s3: [] }, recSteps), { s2: [{ path: "a" }] });

// Paths outside the test's actors.
assert.deepEqual(parseExternal("screen:SuiteApp .dxmt-folder .dxmt-name"), { kind: "screen", app: "SuiteApp", selector: ".dxmt-folder .dxmt-name" });
assert.deepEqual(parseExternal("screen:SuiteApp"), { kind: "screen", app: "SuiteApp", selector: "" });
assert.deepEqual(parseExternal("doc:Folder[name=Internal Test Folder]"), { kind: "doc", type: "Folder", key: "name", value: "Internal Test Folder", path: "" });
assert.deepEqual(parseExternal("doc:JournalEntry[flags.x.id=7].pages.size"), { kind: "doc", type: "JournalEntry", key: "flags.x.id", value: "7", path: "pages.size" });
assert.deepEqual(parseExternal("setting:dxcufgbs-module-tester.results.mod.t1.status"),
  { kind: "setting", module: "dxcufgbs-module-tester", key: "results", path: "mod.t1.status" });
assert.deepEqual(parseExternal("setting:core.time"), { kind: "setting", module: "core", key: "time", path: "" });
assert.deepEqual(parseExternal("api:quest-log.version"), { kind: "api", module: "quest-log", path: "version" });
assert.deepEqual(parseExternal("js: game.folders.size"), { kind: "js", code: "game.folders.size" });
for (const bad of ["screen:", "doc:Folder", "doc:Folder[name=x", "setting:core", "js:", "pc1.system.hp"]) assert.equal(parseExternal(bad), null, bad);
// Picked elements: the icon climbs to its link, state classes drop out, one classed ancestor scopes it.
const row = [{ tag: "section", classes: ["dxmt-suite"] }, { tag: "ol", classes: ["dxmt-tree"] },
  { tag: "li", classes: ["dxmt-row", "dxmt-folder", "active"] }, { tag: "a", classes: ["dxmt-name"] }];
assert.deepEqual(screenSelector([...row, { tag: "i", classes: ["fa-solid", "fa-folder"] }]), { selector: ".dxmt-row.dxmt-folder .dxmt-name", target: 3 });
assert.deepEqual(screenSelector(row), { selector: ".dxmt-row.dxmt-folder .dxmt-name", target: 3 });
assert.deepEqual(screenSelector([{ tag: "div", classes: [] }, { tag: "span", classes: [] }]), { selector: "span", target: 1 });
assert.deepEqual(screenSelector([{ tag: "p", classes: ["note", "x:y"] }]), { selector: ".note", target: 0 });
assert.deepEqual(screenSelector([]), { selector: "", target: -1 });
assert.ok(isExternal("doc:Folder[name=x]") && !isExternal("pc1.system.attributes.hp.value") && !isExternal(undefined));
assert.deepEqual(recordedValue([{ id: "a", changes: { "doc:Folder[name=x]": { to: 1 } } }], 0, "doc:Folder[name=x]"), { known: false });
assert.ok(checkValue("Basic tests\nInternal Test Folder", "contains", "Internal Test Folder"), "screen text, one element per line");
assert.ok(checkValue("Basic tests", "excludes", "Internal Test Folder") && !checkValue("Basic tests", "excludes", "Basic"));
assert.ok(checkValue(undefined, "excludes", "x") && checkValue(["a"], "excludes", "b") && !checkValue(["a"], "excludes", "a"));
{
  const exps = [{ path: "screen:SuiteApp .dxmt-name", op: "contains", value: "Internal Test Folder" }, { path: "doc:Folder[name=Gone]", op: "absent" }];
  const checks = checkStep(exps, {}, {}, { "screen:SuiteApp .dxmt-name": "Basic tests\nInternal Test Folder" });
  assert.deepEqual(checks.map(c => c.pass), [true, true]);
  assert.equal(checkStep(exps.slice(0, 1), {}, {}, {})[0].pass, false, "nothing on screen fails contains");
}
assert.equal(describeStep({ op: "click", app: "SuiteApp", action: "dxmtNewFolder", label: "New folder" }), 'click "New folder" in SuiteApp');
assert.equal(describeStep({ op: "click", app: "SuiteApp", action: "dxmtDelete", label: "Delete", rowLabel: "Basic tests" }), 'click "Delete" in SuiteApp on "Basic tests"');

console.log("expectation rules: all checks passed");

// ---- Run rules
const rollStep = { rolls: [{ dice: [{ faces: 20, results: [2, 9], dropped: [0] }] }, { dice: [{ faces: 6, results: [1, 3] }] }] };
const queue = diceQueue(rollStep);
assert.deepEqual(queue, [{ faces: 20, result: 2 }, { faces: 20, result: 9 }, { faces: 6, result: 1 }, { faces: 6, result: 3 }]);
assert.equal(takeResult(queue, 20), 2);
assert.equal(takeResult(queue, 6), 1);                          // a d6 while a d20 heads the queue: the first queued d6
assert.equal(queue.length, 2);
assert.equal(takeResult(queue, 20), 9);
// A turn-start reaction's damage the recording logged on the next turn step: borrowed from it, and not served there again.
{
  const steps = [{ id: "a", kind: "action", op: "combat", do: "start" }, { id: "d", kind: "observation", op: "dialog" },
    { id: "b", kind: "action", op: "combat", do: "turn", dice: [{ faces: 8, result: 4 }, { faces: 8, result: 8 }] }];
  const taken = new Map();
  assert.equal(borrowDie(steps, 0, 8, taken), 4);
  assert.equal(borrowDie(steps, 0, 8, taken), 8);
  assert.equal(borrowDie(steps, 0, 8, taken), undefined);
  assert.deepEqual(taken.get("b"), []);
  assert.equal(borrowDie([steps[0], { id: "u", kind: "action", op: "useActivity", dice: [{ faces: 8, result: 1 }] }], 0, 8, new Map()), undefined);   // only a combat step
}
// A use whose damage the module rolls by itself waits for its dice; one with roll steps after it doesn't (they roll them).
{
  const use = { id: "u", kind: "action", op: "useActivity" };
  assert.equal(rollsItself([use, { id: "w", kind: "action", op: "wait" }, { id: "e", kind: "action", op: "combat", do: "end" }], 0), true);
  assert.equal(rollsItself([use, { id: "c", kind: "checkpoint", op: "checkpoint" }, { id: "r", kind: "action", op: "roll" }], 0), false);
  assert.equal(rollsItself([use, { id: "d", kind: "observation", op: "dialog" }, { id: "r", kind: "action", op: "roll" }], 0), false);
  assert.equal(rollsItself([use], 0), true);
}
assert.equal(takeResult(queue, 8), undefined);                  // no d8 queued: left random
assert.equal(takeResult([], 20), undefined);
assert.deepEqual(frontLoad([{ faces: 20, result: 19 }, { faces: 6, result: 4 }, { faces: 8, result: 7 }], [{ faces: 6, result: 4 }]),
  [{ faces: 6, result: 4 }, { faces: 20, result: 19 }, { faces: 8, result: 7 }]);   // a roll's own dice first, the rest kept
assert.deepEqual(diceQueue({}), []);

assert.deepEqual(advantageConfig(1), { advantage: true });
assert.deepEqual(advantageConfig(-1), { disadvantage: true });
assert.deepEqual(advantageConfig(undefined), {});
assert.ok(CONFIG_DIALOG.test("AttackRollConfigurationDialog") && CONFIG_DIALOG.test("ActivityUsageDialog"));
assert.ok(!CONFIG_DIALOG.test("ReactionPrompt"));

assert.ok(chatMatches({ speaker: "pc1", messageType: "usage", rollType: null }, { speaker: "pc1", messageType: "usage", rollType: "x" }));
assert.ok(!chatMatches({ speaker: "pc1", messageType: "usage" }, { speaker: "npc1", messageType: "usage" }));

const state = { pc1: { system: { attributes: { ac: { value: 15 } } }, effects: ["Prone", "Shield"] } };
assert.deepEqual(checkStep([
  { path: "pc1.system.attributes.ac.value", op: "gte", value: 15 },
  { path: "pc1.effects", op: "contains", value: "Shield" },
  { path: "step.rolls.0.total", op: "gte", value: 20 },
  { path: "", op: "eq", value: 1 }                               // unfinished rows are ignored
], state, { rolls: [{ total: 12 }] }), [
  { path: "pc1.system.attributes.ac.value", op: "gte", expected: 15, actual: 15, pass: true },
  { path: "pc1.effects", op: "contains", expected: "Shield", actual: ["Prone", "Shield"], pass: true },
  { path: "step.rolls.0.total", op: "gte", expected: 20, actual: 12, pass: false }
]);
assert.deepEqual(checkStep([{ path: "pc1.nope", op: "eq", value: 1 }], state)[0].actual, null);

assert.equal(stepStatus({ checks: [{ pass: true }] }), "pass");
assert.equal(stepStatus({ checks: [{ pass: false }] }), "fail");
assert.equal(stepStatus({ missing: true }), "fail");
assert.equal(stepStatus({ error: "x", checks: [{ pass: false }] }), "error");
assert.equal(stepStatus({ skipped: true }), "skipped");
assert.equal(testStatus([{ status: "pass" }, { status: "skipped" }]), "pass");
assert.equal(testStatus([{ status: "pass" }, { status: "fail" }]), "fail");
assert.equal(testStatus([{ status: "fail" }, { status: "error" }]), "error");

const runTree = buildTree(s);                                   // the suite from the tree tests above
assert.deepEqual(testsInFolder(runTree, "A").map(t => t.id), ["t1", "t3"]);   // Reactions' test first, then Spells'
assert.deepEqual(testsInFolder(runTree, null).map(t => t.id).sort(), ["t1", "t2", "t3"]);
assert.deepEqual(testsInFolder(runTree, "missing"), []);

console.log("run rules: all checks passed");

// ---- Step forms
const ns = newStep("roll", "r1", { actor: "pc1" });
assert.deepEqual(ns, { id: "r1", kind: "action", op: "roll", actor: "pc1", type: "skill", skill: "acr",
  rolls: [{ formula: "1d20", total: null, dice: [{ faces: 20, results: [10] }] }] });
assert.equal(newStep("chat", "c", { actor: "npc1" }).kind, "observation");
assert.equal(newStep("checkpoint", "k").kind, "checkpoint");
assert.deepEqual(newStep("wait", "w"), { id: "w", kind: "action", op: "wait", ms: 1000 });
assert.deepEqual(newStep("update", "u", { actor: "pc1" }), { id: "u", kind: "action", op: "update", actor: "pc1", values: {} });
assert.ok(ADDABLE.every(op => FIELDS[op]));
assert.deepEqual(fieldsFor(ns).map(f => f.key), ["actor", "type", "skill"]);
setStepField(ns, "type", "rollType", "damage");
assert.deepEqual(fieldsFor(ns).map(f => f.key), ["actor", "type", "item", "activity"]);
assert.ok(ns.random && !ns.skill && ns.rolls.length === 0);    // damage starts random, old fields gone
addDie(ns, 6); addDie(ns, 6); addDie(ns, 8);
assert.deepEqual(ns.rolls[0].dice, [{ faces: 6, results: [3, 3] }, { faces: 8, results: [4] }]);
assert.ok(!ns.random);
removeDie(ns, 0, 1, 0);
assert.deepEqual(ns.rolls[0].dice, [{ faces: 6, results: [3, 3] }]);
removeDie(ns, 0, 0, 0); removeDie(ns, 0, 0, 0);
assert.deepEqual(ns.rolls, []);
setStepField(ns, "type", "rollType", "savingThrow");
assert.equal(ns.ability, "str");
assert.equal(ns.rolls[0].dice[0].faces, 20);

assert.equal(encodeItemRef({ alias: "shield" }), "alias:shield");
assert.equal(encodeItemRef({ id: "abc", name: "Scimitar: Fancy" }), "id:abc:Scimitar: Fancy");
assert.deepEqual(decodeItemRef("id:abc:Scimitar: Fancy"), { id: "abc", name: "Scimitar: Fancy" });
assert.deepEqual(decodeItemRef("alias:shield"), { alias: "shield" });
assert.equal(decodeItemRef(""), null);

const use = newStep("useActivity", "u", { actor: "pc1" });
use.activity = { id: "x" };
setStepField(use, "item", "item", "alias:shield");
assert.deepEqual(use.item, { alias: "shield" });
assert.equal(use.activity, null);                                  // a new item resets its activity
setStepField(use, "activity", "activity", "act1", { id: "act1", type: "utility", name: "Use" });
assert.deepEqual(use.activity, { id: "act1", type: "utility", name: "Use" });
setStepField(use, "usage.spell.slot", "slot", "spell2");
assert.equal(use.usage.spell.slot, "spell2");
setStepField(use, "usage.spell.slot", "slot", "");
assert.ok(!use.usage.spell);
toggleInList(use, "targets", "npc1", true); toggleInList(use, "targets", "npc2", true); toggleInList(use, "targets", "npc1", false);
assert.deepEqual(use.targets, ["npc2"]);
const mv = newStep("move", "m", { token: "pc1" });
setStepField(mv, "x", "number", "-3");
assert.equal(mv.x, 0);
setStepField(newStep("dialog", "d"), "answer.button", "text", "yes");
const dl = setStepField(newStep("dialog", "d"), "answer.button", "text", "yes");
assert.equal(dl.answer.button, "yes");
const list = [{ id: "a" }, { id: "b" }, { id: "c" }];
assert.deepEqual(moveStep(list, 0, 1).map(s => s.id), ["b", "a", "c"]);
assert.deepEqual(moveStep(list, 0, -1).map(s => s.id), ["b", "a", "c"]);   // out of range: unchanged
assert.equal(describeStep({ op: "wait", ms: 500 }), "wait 500 ms");

console.log("step forms: all checks passed");

// ---- Optimiser
const rec = {
  setup: { fixtures: [
    { alias: "pc1", items: [{ alias: "shield" }, { alias: "rope" }] },
    { alias: "npc1", items: [] },
    { alias: "bystander", items: [] }
  ] },
  steps: [
    { id: "a", op: "target", targets: ["pc1"] },
    { id: "b", op: "target", targets: ["pc1"] },                                   // same again: no-op
    { id: "c", op: "useActivity", actor: "npc1", item: { id: "x", name: "Scimitar" } },
    { id: "d", op: "dialog", app: "AttackRollConfigurationDialog", title: "Attack Roll", answer: { button: "normal", values: { attackMode: "oneHanded" } } },
    { id: "e", op: "roll", type: "attack", actor: "npc1", rolls: [{ total: 23, dice: [] }] },
    { id: "f", op: "dialog", app: "DamageRollConfigurationDialog", title: "Damage Roll", answer: { button: "critical" } },
    { id: "g", op: "roll", type: "damage", actor: "npc1", rolls: [{ total: 6, dice: [] }],
      changes: { "pc1.system.attributes.hp.value": { from: 10, to: 4 }, "pc1.system.details.xp._id": { from: 1, to: 2 }, "pc1.flags.mod.n": { from: 0, to: 1 } } },
    { id: "h", op: "update", actor: "pc1", values: { "system.attributes.hp.temp": 1 } },
    { id: "i", op: "update", actor: "pc1", values: { "system.attributes.hp.temp": 3, "system.attributes.hp.value": 9 } },
    { id: "j", op: "checkpoint" },
    { id: "k", op: "useActivity", actor: "pc1", item: { alias: "shield" } }
  ],
  expect: { e: [{ path: "step.rolls.0.total", op: "gte", value: 20 }], f: [{ path: "pc1.statuses", op: "contains", value: "prone" }] }
};
const props = proposeOptimisations(rec);
const byPass = pass => props.filter(p => p.pass === pass).map(p => p.text);
assert.equal(byPass("fold").length, 2);
assert.equal(byPass("merge").length, 1);
assert.deepEqual(byPass("noop").map(t => t.split(":")[0]), ["step 1", "step 10"]);   // a (b replaces it; b stays), j
// A labelled checkpoint is a deliberate marker (a check to add later): never proposed.
assert.equal(proposeOptimisations({ setup: { fixtures: [] }, expect: {}, steps: [{ id: "1", op: "checkpoint", label: "Assert the folder exists" }] }).length, 0);
// Targeting the same tokens again later, with nothing in between that kept a different target: dropped.
assert.deepEqual(proposeOptimisations({ setup: { fixtures: [] }, expect: {}, steps: [
  { id: "1", op: "target", targets: ["pc1"] }, { id: "2", op: "roll", actor: "pc1" }, { id: "3", op: "target", targets: ["pc1"] }
] }).filter(p => p.pass === "noop").map(p => p.text.split(":")[0]), ["step 3"]);
assert.deepEqual(byPass("prune"), ["item pc1.rope: no step uses it", "actor bystander: no step uses it"]);   // setup order
assert.ok(props.filter(p => p.pass === "prune").every(p => !p.checked));                       // never ticked for you
const sug = props.filter(p => p.pass === "suggest");
assert.deepEqual(sug.map(p => [p.text, p.checked]), [
  ['step 7: pc1.system.attributes.hp.value = 4', true],
  ['step 7: pc1.flags.mod.n = 1', false],
  ['step 7: step.rolls.0.total = 6', false]                       // step 5's total already has a check
]);
assert.ok(new Set(props.map(p => p.id)).size === props.length);

// Apply everything that's ticked by default.
const picked = new Set(props.filter(p => p.checked).map(p => p.id));
const opt = applyOptimisations(rec, props, picked);
assert.deepEqual(opt.steps.map(s => s.id), ["b", "c", "e", "g", "i", "k"]);
assert.equal(opt.steps.find(s => s.id === "e").attackMode, "oneHanded");                       // folded answers
assert.equal(opt.steps.find(s => s.id === "g").critical, true);
assert.deepEqual(opt.steps.find(s => s.id === "i").values, { "system.attributes.hp.temp": 3, "system.attributes.hp.value": 9 });
// f's check moved to the step before it (e), next to e's own; g got the suggested hp check.
assert.deepEqual(opt.expect.e, [{ path: "step.rolls.0.total", op: "gte", value: 20 }, { path: "pc1.statuses", op: "contains", value: "prone" }]);
assert.deepEqual(Object.keys(opt.expect).sort(), ["e", "g"]);
assert.ok(opt.expect.g.some(x => x.path === "pc1.system.attributes.hp.value" && x.value === 4));
assert.equal(rec.steps.length, 11);                                                            // the original is untouched
assert.equal(applyOptimisations(rec, props, new Set()).steps.length, 11);

{ // a value that went away is suggested as "absent", since the live read gives undefined
  const gone = proposeOptimisations({ steps: [{ id: "x", kind: "action", op: "useActivity", changes: { "pc1.items.potion.quantity": { from: 1, to: null } } }], expect: {} })
    .filter(p => p.pass === "suggest");
  const t = applyOptimisations({ steps: [{ id: "x" }], expect: {} }, gone, new Set(gone.map(p => p.id)));
  assert.deepEqual(t.expect.x, [{ path: "pc1.items.potion.quantity", op: "absent", value: null }]);
}
console.log("optimiser: all checks passed");

// resolveAliasRefs: "@alias:x" strings become that fixture's uuid, anywhere inside.
assert.deepEqual(resolveAliasRefs({ flags: { m: { sourceActor: "@alias:pc1", other: "@alias:none" } }, statuses: ["grappled"] }, { pc1: "Actor.abc" }),
  { flags: { m: { sourceActor: "Actor.abc", other: "@alias:none" } }, statuses: ["grappled"] });

// eventSummary: rolls by kind, damage types, saves by ability and by who, chat, effects and animations.
{
  const { eventSummary } = await import("../scripts/run-rules.js");
  const s = eventSummary([{ kind: "roll", type: "attack", alias: "pc1" }, { kind: "roll", type: "damage", alias: "pc1", types: ["fire"] },
    { kind: "roll", type: "save", alias: "npc1", ability: "dex" }, { kind: "chat", sort: "usage" }, { kind: "chat", sort: "roll" },
    { kind: "effect", alias: "npc1", name: "Prone" }, { kind: "animation", source: "suite" }, { kind: "animation", source: "sequencer" }]);
  assert.equal(s.rolls.attack, 1); assert.equal(s.rolls.damage, 1); assert.equal(s.damageTypes.fire, 1);
  assert.equal(s.saves.dex, 1); assert.equal(s.saveBy.npc1.dex, 1);
  assert.equal(s.chat.total, 2); assert.equal(s.chat.usage, 1);
  assert.deepEqual(s.effects.npc1, ["Prone"]); assert.equal(s.effectNames, "Prone");
  assert.equal(s.animations.total, 2); assert.equal(s.animations.suite, 1);
  assert.equal(eventSummary([]).rolls.attack, 0);
}

// plainData: a PseudoDocument (dnd5e activity) with uses keeps only {uses: {spent, max, value}}; real Documents and
// activities without uses are left out.
{
  class Document {}
  globalThis.foundry = { abstract: { Document } };
  const realDoc = Object.assign(new Document(), { documentName: "ActiveEffect", name: "x" });
  const act = (uses) => ({ documentName: "Activity", name: "Move Mind", uses, damage: { parts: [] } });
  const acts = new Map([["a1", act({ spent: 1, max: 3, value: 2, recovery: [{ period: "lr" }] })], ["a2", act({ spent: 0, max: "", value: 0 })]]);
  assert.deepEqual(plainData({ activities: acts, effect: realDoc }), { activities: { a1: { uses: { spent: 1, max: 3, value: 2 } } } });
  delete globalThis.foundry;
  assert.deepEqual(plainData({ a: act({ spent: 1, max: 3 }) }), {}, "without foundry every documentName is left out");
}

// resolveAliasRefs: "@alias:<alias>.id" is that document's id (a token id for mountedOn).
assert.deepEqual(resolveAliasRefs({ "flags.m.mountedOn": "@alias:pc2.token.id", none: "@alias:pc9.token.id" },
  { "pc2.token": "Scene.s1.Token.t2" }), { "flags.m.mountedOn": "t2", none: "@alias:pc9.token.id" });

// "changed": compared with the state at the last checkpoint, not with a stored value.
{
  const exps = [{ path: "scene.others.spectral-mind", op: "changed", value: null }];
  const now = { scene: { others: { "spectral-mind": { x: 4, y: 2 } } } };
  assert.equal(checkStep(exps, now, {}, {}, { scene: { others: { "spectral-mind": { x: 1, y: 2 } } } })[0].pass, true);
  assert.equal(checkStep(exps, now, {}, {}, now)[0].pass, false);
  assert.equal(checkStep(exps, now, {}, {}, {})[0].pass, true, "appearing counts as a change");
  assert.ok(!checkValue(undefined, "changed", null));
}

// Optimiser: a non-fixture token's square is suggested once as "changed"; a token update never merges with an actor update.
{
  const t = { setup: { fixtures: [] }, expect: {}, steps: [
    { id: "1", op: "useActivity", actor: "pc1", changes: { "scene.others.spectral-mind.x": { from: 1, to: 4 }, "scene.others.spectral-mind.y": { from: 2, to: 3 } } },
    { id: "2", op: "update", actor: "pc1", values: { "system.attributes.hp.value": 3 } },
    { id: "3", op: "update", actor: "pc1", token: true, values: { "flags.m.mountedOn": "@alias:pc2.token.id" } }
  ] };
  const p = proposeOptimisations(t);
  assert.deepEqual(p.filter(x => x.pass === "suggest").map(x => x.text), ["step 1: scene.others.spectral-mind changed null"]);
  assert.equal(p.filter(x => x.pass === "merge").length, 0);
  assert.equal(describeStep(t.steps[2]), "pc1.token: flags.m.mountedOn");
}

// A step that timed out: its use never returns, so the wrappers' finally never runs. abortPatches must put dnd5e's
// TokenPlacement.place, CompendiumBrowser.select and AbilityTemplate#drawPreview back and stop the canvas click pump.
{
  const { placingTokens, placingTemplates, clickingCanvas, abortPatches } = await import("../scripts/runner.js");
  const place = () => "place", select = () => "select", drawPreview = function () { return "draw"; };
  const offs = [];
  globalThis.Hooks = { on: () => 7, off: (name, id) => offs.push([name, id]) };
  globalThis.dnd5e = {
    canvas: { TokenPlacement: { place }, AbilityTemplate: class { } },
    applications: { CompendiumBrowser: Object.assign(class { }, { select }) }
  };
  dnd5e.canvas.AbilityTemplate.prototype.drawPreview = drawPreview;
  let polls = 0;
  globalThis.canvas = { stage: { listenerCount: () => { polls++; return 0; } }, grid: { size: 100 } };
  const never = () => new Promise(() => {});
  clickingCanvas([{ x: 1, y: 1 }], () => placingTokens(() => placingTemplates([{ x: 0, y: 0 }], never)));
  await new Promise(r => setTimeout(r, 0));
  assert.notEqual(dnd5e.canvas.TokenPlacement.place, place);
  assert.notEqual(dnd5e.applications.CompendiumBrowser.select, select);
  assert.notEqual(dnd5e.canvas.AbilityTemplate.prototype.drawPreview, drawPreview);
  abortPatches();
  assert.equal(dnd5e.canvas.TokenPlacement.place, place);
  assert.equal(dnd5e.applications.CompendiumBrowser.select, select);
  assert.equal(dnd5e.canvas.AbilityTemplate.prototype.drawPreview, drawPreview);
  assert.deepEqual(offs, [["createActor", 7]]);
  const after = polls;
  await new Promise(r => setTimeout(r, 400));
  assert.equal(polls, after);   // the pump stopped

  // A pending delayed template restore runs before the next use patches, so that use never keeps the old patch.
  let release;
  const p = placingTemplates([{ x: 0, y: 0 }, { x: 1, y: 1 }], () => new Promise(r => { release = r; }));
  await new Promise(r => setTimeout(r, 0));
  release(); await p;   // a placement left over: the restore waits 3 s
  const q = placingTemplates([{ x: 0, y: 0 }], async () => {});
  await q;   // it left one over too
  abortPatches();
  assert.equal(dnd5e.canvas.AbilityTemplate.prototype.drawPreview, drawPreview);
  console.log("runner patches: all checks passed");
}
