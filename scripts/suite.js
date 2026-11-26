// Pure rules for the suite file. No Foundry globals: imported by `node tests/run-node.mjs`.
export const MODULE_ID = "dxcufgbs-module-tester";
export const SUITE_SCHEMA = 1;
export const SUITE_FILE = "dxmt-suite.json";

/** The folder inside a tested module that holds its suite file. */
export const suiteDir = moduleId => `modules/${moduleId}/tests`;

/** A new, empty suite for a module. `revision` goes up by one on every save. */
export function emptySuite(moduleId) {
  return { schema: SUITE_SCHEMA, module: moduleId, revision: 0, folders: [], tests: [] };
}

/** Deep copy with every object's keys sorted; arrays keep their order. */
function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(k => [k, sortKeys(value[k])]));
  }
  return value;
}

/** The file text: deterministic, so a git diff only shows real changes. */
export function serializeSuite(suite) {
  return `${JSON.stringify(sortKeys(suite), null, 2)}\n`;
}

/** True when the file on disk was saved by someone else after `loaded` was read. */
export function isStale(loaded, onDisk) {
  return (Number(onDisk?.revision) || 0) !== (Number(loaded?.revision) || 0);
}
