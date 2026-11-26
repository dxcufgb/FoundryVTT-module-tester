// node tests/run-node.mjs — the suite file rules, without Foundry.
import assert from "node:assert/strict";
import {
  emptySuite, serializeSuite, isStale, suiteDir, buildTree, newTest, addFolder, addTest, rename, move, remove,
  folderAndBelow, exportFolder, importFolder
} from "../scripts/suite.js";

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
