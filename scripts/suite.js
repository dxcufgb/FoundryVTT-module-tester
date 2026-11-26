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

// ---- Folder tree. Folders are {id, name, parent}; tests are {id, name, folder, setup, steps, expect}.
// parent / folder null = the root. Every edit returns a new suite and leaves the input untouched.

export const cleanName = (value, fallback = "Unnamed") =>
  String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 100) || fallback;

const copy = suite => structuredClone(suite);
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });

/** Ids of a folder and every folder below it. */
export function folderAndBelow(suite, folderId) {
  const ids = new Set([folderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of suite.folders) if (!ids.has(f.id) && ids.has(f.parent)) { ids.add(f.id); grew = true; }
  }
  return ids;
}

/** Nested view for the UI: {folders: [{id, name, folders, tests}], tests}, sorted by name. A folder whose parent is gone shows at the root. */
export function buildTree(suite) {
  const known = new Set(suite.folders.map(f => f.id));
  const node = id => ({
    folders: suite.folders.filter(f => (known.has(f.parent) ? f.parent : null) === id && f.id !== id)
      .sort(byName).map(f => ({ id: f.id, name: f.name, ...node(f.id) })),
    tests: suite.tests.filter(t => (known.has(t.folder) ? t.folder : null) === id).sort(byName)
  });
  return node(null);
}

export function newTest(id, name, folder = null) {
  return { id, name: cleanName(name, "New test"), folder, setup: { fixtures: [] }, steps: [], expect: {} };
}

export function addFolder(suite, id, name, parent = null) {
  const s = copy(suite);
  s.folders.push({ id, name: cleanName(name, "New folder"), parent });
  return s;
}

export function addTest(suite, id, name, folder = null) {
  const s = copy(suite);
  s.tests.push(newTest(id, name, folder));
  return s;
}

const listOf = (s, kind) => (kind === "folder" ? s.folders : s.tests);

export function rename(suite, kind, id, name) {
  const s = copy(suite);
  const entry = listOf(s, kind).find(e => e.id === id);
  if (entry) entry.name = cleanName(name, entry.name);
  return s;
}

/** Moves a folder or test into `target` (a folder id, or null for the root). A folder can't go inside itself. */
export function move(suite, kind, id, target = null) {
  if (kind === "folder" && target !== null && folderAndBelow(suite, id).has(target)) {
    throw new Error("A folder can't be moved into itself or a folder inside it.");
  }
  const s = copy(suite);
  const entry = listOf(s, kind).find(e => e.id === id);
  if (entry) entry[kind === "folder" ? "parent" : "folder"] = target;
  return s;
}

/** Removes a folder with every folder and test inside it, or one test. */
export function remove(suite, kind, id) {
  const s = copy(suite);
  if (kind === "test") {
    s.tests = s.tests.filter(t => t.id !== id);
    return s;
  }
  const gone = folderAndBelow(suite, id);
  s.folders = s.folders.filter(f => !gone.has(f.id));
  s.tests = s.tests.filter(t => !gone.has(t.folder));
  return s;
}

/** A folder (with everything inside) as a shareable file body. folderId null = the whole suite. */
export function exportFolder(suite, folderId = null) {
  const ids = folderId === null ? new Set(suite.folders.map(f => f.id)) : folderAndBelow(suite, folderId);
  const folders = suite.folders.filter(f => ids.has(f.id))
    .map(f => ({ ...f, parent: f.id === folderId || !ids.has(f.parent) ? null : f.parent }));
  const tests = suite.tests.filter(t => (folderId === null ? true : ids.has(t.folder)))
    .map(t => ({ ...t, folder: ids.has(t.folder) ? t.folder : null }));
  return structuredClone({ kind: "dxmt-folder", schema: SUITE_SCHEMA, folders, tests });
}

/** Adds an exported folder under `parent`, with fresh ids from `makeId` so it never clashes with what's there. */
export function importFolder(suite, data, parent = null, makeId) {
  if (data?.kind !== "dxmt-folder" || !Array.isArray(data.folders) || !Array.isArray(data.tests)) {
    throw new Error("Not a Module Tester folder export.");
  }
  const ids = new Map(data.folders.map(f => [f.id, makeId()]));
  const s = copy(suite);
  for (const f of data.folders) {
    s.folders.push({ id: ids.get(f.id), name: cleanName(f.name), parent: ids.get(f.parent) ?? parent });
  }
  for (const t of data.tests) {
    s.tests.push({ ...structuredClone(t), id: makeId(), name: cleanName(t.name), folder: ids.get(t.folder) ?? parent });
  }
  return s;
}
