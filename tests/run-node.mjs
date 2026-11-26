// node tests/run-node.mjs — the suite file rules, without Foundry.
import assert from "node:assert/strict";
import { emptySuite, serializeSuite, isStale, suiteDir } from "../scripts/suite.js";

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

console.log("suite rules: all checks passed");
