// Loads and saves a tested module's suite file: modules/<id>/tests/dxmt-suite.json.
import { MODULE_ID, SUITE_FILE, suiteDir, emptySuite, serializeSuite, isStale } from "./suite.js";

const FilePicker = () => foundry.applications.apps.FilePicker.implementation;
const t = key => game.i18n.localize(`DXMT.${key}`);

/** The module's suite, or an empty one when it has no suite file yet. */
export async function loadSuite(moduleId) {
  const res = await fetch(`${suiteDir(moduleId)}/${SUITE_FILE}?_=${Date.now()}`, { cache: "no-store" });
  if (res.status === 404) return emptySuite(moduleId);
  if (!res.ok) throw new Error(`${MODULE_ID} | loading ${moduleId}'s suite failed: HTTP ${res.status}`);
  return res.json();
}

/**
 * Writes the suite into the tested module's folder and returns the saved copy (revision + 1).
 * Refuses when the file changed since `suite` was loaded (another GM, or a git pull).
 */
export async function saveSuite(moduleId, suite) {
  if (!game.user.isGM) throw new Error(t("GMOnly"));
  const onDisk = await loadSuite(moduleId);
  if (isStale(suite, onDisk)) throw new Error(t("StaleSuite"));
  const saved = { ...suite, schema: suite.schema ?? 1, module: moduleId, revision: (Number(suite.revision) || 0) + 1 };

  const dir = suiteDir(moduleId);
  try {
    await FilePicker().createDirectory("data", dir);
  } catch (err) {
    if (!/EEXIST|already exists/i.test(String(err?.message ?? err))) throw err;
  }
  const file = new File([serializeSuite(saved)], SUITE_FILE, { type: "application/json" });
  // A large suite's upload can go unanswered now and then (tens of MB): two more tries before giving up.
  let result = null;
  for (let tries = 0; tries < 3 && !result?.path; tries++) {
    if (tries) await new Promise(resolve => setTimeout(resolve, 3000 * tries));
    result = await FilePicker().upload("data", dir, file, {}, { notify: false }).catch(err => ({ message: err?.message ?? String(err) }));
  }
  if (!result?.path) throw new Error(`${t("SaveFailed")}: ${result?.message ?? "no response"}`);
  return saved;
}
