// Builds a test's setup in the world and tears it down again.
// Every document made is recorded in the world setting `run` as soon as it exists, so a build that fails halfway,
// or a page reload, still leaves a record of what to delete.
import { MODULE_ID } from "./suite.js";
import { fixtureCreateData, itemCreateData, slotChanges, setupProblems, setPath, resolveAliasRefs } from "./fixture-rules.js";

export const RUN_SETTING = "run";
const RUN_NAME = "Module Tester (run)";
const GRID = 100;

/** The setup that is in the world now ({testName, moduleId, startedAt, created, aliases, previousScene}), or null. */
export function currentRun() {
  const run = game.settings.get(MODULE_ID, RUN_SETTING);
  return run?.created ? run : null;
}

async function saveRun(run) {
  await game.settings.set(MODULE_ID, RUN_SETTING, run);
  Hooks.callAll("dxmtRunChanged", run);
}

/** A source's document data: null for a blank actor, a fresh read for a uuid, a copy for stored data. */
async function resolve(source) {
  if (!source || source.kind === "blank") return null;
  if (source.kind === "data") return structuredClone(source.data);
  const doc = await fromUuid(source.uuid);
  if (!doc) throw new Error(`Not found: ${source.label ?? source.uuid}`);
  // A compendium document keeps where it came from, as Foundry's own import does (modules match items by their source).
  const data = doc.toObject();
  if (doc.pack) data._stats = { ...data._stats, compendiumSource: doc.uuid };
  return data;
}

/**
 * Creates the test's actors (with items, spell slots and conditions) in a "Module Tester (run)" folder, and
 * places tokens on a throwaway scene when any fixture has a position. Returns the aliases: {pc1: uuid, "pc1.shield": uuid}.
 */
export async function buildSetup(test, moduleId) {
  if (!game.user.isGM) throw new Error(game.i18n.localize("DXMT.GMOnly"));
  if (currentRun()) throw new Error(game.i18n.localize("DXMT.Setup.AlreadyBuilt"));
  const fixtures = test.setup?.fixtures ?? [];
  const problems = setupProblems(test.setup);
  if (problems.length) throw new Error(problems.join(" "));

  const run = { testName: test.name, testId: test.id, moduleId, startedAt: Date.now(), created: [], aliases: {},
    previousScene: null };
  const track = async doc => { run.created.push(doc.uuid); await saveRun(run); };
  await saveRun(run);

  try {
    const folder = await Folder.create({ name: RUN_NAME, type: "Actor", color: "#7a3a9a" });
    await track(folder);

    const actors = [];
    for (const fx of fixtures) {
      const data = fixtureCreateData(fx, await resolve(fx.source));
      data.folder = folder.id;
      const actor = await Actor.implementation.create(data);
      await track(actor);
      run.aliases[fx.alias] = actor.uuid;

      // Items: one batch per actor, each tagged with its alias and matched back by that tag. Foundry doesn't promise to
      // return them in the order given, and other modules may add items of their own in the same batch.
      const itemData = [];
      for (const item of fx.items ?? []) {
        const data = itemCreateData(item, await resolve(item.source));
        setPath(data, `flags.${MODULE_ID}.fixtureAlias`, item.alias);
        itemData.push(data);
      }
      if (itemData.length) {
        const created = await actor.createEmbeddedDocuments("Item", itemData);
        for (const item of fx.items) {
          const doc = created.find(d => d.getFlag(MODULE_ID, "fixtureAlias") === item.alias);
          if (doc) run.aliases[`${fx.alias}.${item.alias}`] = doc.uuid;
        }
      }
      // Slots after the items: a class item changes the computed maximum.
      const slots = slotChanges(fx.spellSlots);
      if (Object.keys(slots).length) await actor.update(slots);
      // A status id turns that condition on; an object ({name, img?, changes?}) is an active effect of its own (a Rage to
      // test what needs one).
      for (const e of fx.effects ?? []) {
        if (typeof e === "string") await actor.toggleStatusEffect(e, { active: true });
        // "@alias:pc1" in it names an earlier fixture's actor (a grapple whose source is the holder).
        else if (e?.name) await actor.createEmbeddedDocuments("ActiveEffect", [{ img: "icons/svg/aura.svg", changes: [], ...resolveAliasRefs(e, run.aliases) }]);
      }
      actors.push([fx, actor]);
    }

    const placed = actors.filter(([fx]) => fx.token);
    if (placed.length) {
      const span = Math.max(10, ...placed.map(([fx]) => Math.max(fx.token.x, fx.token.y) + 3));
      const scene = await Scene.implementation.create({
        name: RUN_NAME, width: span * GRID, height: span * GRID, padding: 0, grid: { size: GRID }, navigation: false
      });
      await track(scene);
      run.previousScene = game.scenes.viewed?.id ?? null;
      const tokens = [];
      for (const [fx, actor] of placed) {
        const token = await actor.getTokenDocument({ x: fx.token.x * GRID, y: fx.token.y * GRID });
        // A sort of its own, in fixture order: Foundry orders tokens on the canvas by sort before which one is selected
        // or hovered, so a list a module builds from canvas.tokens.placeables (a pick list) stays in one order.
        tokens.push({ ...token.toObject(), sort: tokens.length });
      }
      const created = await scene.createEmbeddedDocuments("Token", tokens);
      // By actor, not by position in the list: Foundry doesn't promise to return them in the order given.
      for (const [fx, actor] of placed) {
        const token = created.find(t => t.actorId === actor.id);
        if (token) run.aliases[`${fx.alias}.token`] = token.uuid;
      }
      await scene.view();
    }
    await saveRun(run);
    return run.aliases;
  } catch (err) {
    await teardown();
    throw err;
  }
}

/** Adds a document made while the setup is in the world (a chat message, a template…) to what teardown deletes. */
let trackQueue = Promise.resolve();
export function trackInRun(uuid) {
  // One at a time: messages created together would otherwise each read the same record and drop each other's uuid.
  trackQueue = trackQueue.then(async () => {
    const run = currentRun();
    if (!run || run.created.includes(uuid)) return;
    run.created.push(uuid);
    await saveRun(run);
  }).catch(err => console.error(`${MODULE_ID} | trackInRun`, err));
  return trackQueue;
}

/** Deletes everything the current setup made (newest first) and returns to the scene that was viewed before. */
export async function teardown() {
  const run = currentRun();
  if (!run) return;
  if (run.previousScene) await game.scenes.get(run.previousScene)?.view();
  for (const uuid of [...run.created].reverse()) {
    try {
      const doc = await fromUuid(uuid);
      await doc?.delete();
    } catch (err) {
      console.warn(`${MODULE_ID} | teardown: couldn't delete ${uuid}`, err);
    }
  }
  await saveRun(null);
}
