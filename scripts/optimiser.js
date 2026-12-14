// Pure optimiser passes over a test. No Foundry globals: imported by `node tests/run-node.mjs`.
//
// proposeOptimisations(test) returns proposals: {id, pass, text, checked, apply(test)}. Each `apply` edits the test
// in place by step id (never by index), so any selection of proposals can be applied in order. Nothing is applied
// until the GM picks; the editor keeps the version before, so Undo is one click until Save.
import { CONFIG_DIALOG } from "./run-rules.js";
import { describeStep } from "./step-rules.js";

const byId = (test, id) => test.steps.findIndex(s => s.id === id);
const has = (test, id) => !!test.expect?.[id]?.length;

/** Removes a step; its expected values move to the step before it (or after, for the first step). */
function removeKeepingChecks(test, id) {
  const i = byId(test, id);
  if (i === -1) return;
  const moved = test.expect?.[id] ?? [];
  if (moved.length) {
    const host = test.steps[i - 1] ?? test.steps[i + 1];
    if (host) (test.expect[host.id] ??= []).push(...moved);
  }
  delete test.expect?.[id];
  test.steps.splice(i, 1);
}

// ---- 1. Fold configuration dialogs: the replay never shows them; their answer belongs on the roll.
function foldDialogs(test) {
  const out = [];
  test.steps.forEach((s, i) => {
    if (s.op !== "dialog" || !CONFIG_DIALOG.test(s.app ?? "")) return;
    const next = test.steps[i + 1];
    const intoRoll = next?.op === "roll";
    out.push({
      pass: "fold", checked: true,
      text: intoRoll ? `"${s.title}" → its answer (${s.answer?.button ?? "?"}) goes onto step ${i + 2}` : `"${s.title}" (the replay answers it directly)`,
      apply(test) {
        const roll = test.steps.find(x => x.id === next?.id);
        if (intoRoll && roll) {
          if (s.answer?.values?.attackMode && !roll.attackMode) roll.attackMode = s.answer.values.attackMode;
          if (roll.type === "damage" && roll.critical === undefined) roll.critical = s.answer?.button === "critical";
        }
        removeKeepingChecks(test, s.id);
      }
    });
  });
  return out;
}

// ---- 2. Merge consecutive "change values" steps on the same actor and item: the later values win.
function mergeUpdates(test) {
  const out = [];
  const same = (a, b) => a?.op === "update" && b?.op === "update" && a.actor === b.actor && !a.token === !b.token
    && JSON.stringify(a.item ?? null) === JSON.stringify(b.item ?? null);
  for (let i = 1; i < test.steps.length; i++) {
    const a = test.steps[i - 1], b = test.steps[i];
    if (!same(a, b) || has(test, a.id)) continue;
    out.push({
      pass: "merge", checked: true, text: `steps ${i} and ${i + 1} (${a.actor}) become one`,
      apply(test) {
        const keep = test.steps.find(x => x.id === b.id);
        const drop = test.steps.find(x => x.id === a.id);
        if (!keep || !drop) return;
        keep.values = { ...(drop.values ?? {}), ...(keep.values ?? {}) };
        removeKeepingChecks(test, drop.id);
      }
    });
  }
  return out;
}

// ---- 3. Drop steps that change nothing the test checks.
function dropNoops(test) {
  const out = [];
  let targets = null;
  test.steps.forEach((s, i) => {
    const next = test.steps[i + 1];
    const keep = has(test, s.id) || Object.keys(s.changes ?? {}).length;
    let why = null;
    if (s.op === "target") {
      // Compared with the last targeting step that stays, so two droppable steps never both go.
      const these = JSON.stringify([...(s.targets ?? [])].sort());
      if (!keep && next?.op === "target") why = "replaced by the next targeting step";
      else if (!keep && these === targets) why = "the same targets as before";
      if (!why) targets = these;
    } else if (s.op === "move" && next?.op === "move" && next.token === s.token && !keep) why = "the next step moves the same token again";
    else if (s.op === "wait" && !(Number(s.ms) > 0)) why = "a wait of 0 ms";
    else if (s.op === "checkpoint" && !keep && !s.label?.trim()) why = "a checkpoint with no label and no expected values";
    if (why) out.push({ pass: "noop", checked: true, text: `step ${i + 1}: ${describeStep(s)}: ${why}`, apply: t => removeKeepingChecks(t, s.id) });
  });
  return out;
}

// ---- 4. Setup no step or expected value uses (offered unticked: an actor can matter just by being there).
function pruneSetup(test) {
  const out = [];
  const text = JSON.stringify({ steps: test.steps, expect: test.expect });
  for (const fx of test.setup?.fixtures ?? []) {
    const named = new RegExp(`"${fx.alias}(\\.|")`).test(text) || new RegExp(`"(actor|token|speaker)":"${fx.alias}"`).test(text);
    if (!named) {
      out.push({ pass: "prune", checked: false, text: `actor ${fx.alias}: no step uses it`,
        apply(t) { t.setup.fixtures = t.setup.fixtures.filter(f => f.alias !== fx.alias); } });
      continue;
    }
    for (const item of fx.items ?? []) {
      const used = text.includes(`"alias":"${item.alias}"`) || text.includes(`${fx.alias}.items.${item.alias}`);
      if (!used) out.push({ pass: "prune", checked: false, text: `item ${fx.alias}.${item.alias}: no step uses it`,
        apply(t) {
          const f = t.setup.fixtures.find(x => x.alias === fx.alias);
          if (f) f.items = f.items.filter(x => x.alias !== item.alias);
        } });
    }
  }
  return out;
}

// ---- 5. Suggest expected values from what the recording saw change.
const NOISE = /(^|\.)(_id|id|sort|_stats|createdTime|modifiedTime|lastModifiedBy|coreVersion|systemVersion)$|\.flags\.core\.|\.uuid$/;
const IMPORTANT = /\.attributes\.(hp\.(value|temp)|ac\.value|death\.(success|failure)|exhaustion)$|\.spells\.(spell\d|pact)\.value$|\.(statuses|effects)$|\.uses\.spent$|\.quantity$|\.currency\.\w+$|\.abilities\.\w+\.value$/;

function suggestChecks(test) {
  const out = [];
  test.steps.forEach((s, i) => {
    const already = new Set((test.expect?.[s.id] ?? []).map(e => e.path));
    const add = (path, op, value, checked) => out.push({
      pass: "suggest", checked, text: `step ${i + 1}: ${path} ${op === "eq" ? "=" : op} ${JSON.stringify(value)}`,
      apply(t) { (t.expect[s.id] ??= []).push({ path, op, value }); }
    });
    for (const [path, change] of Object.entries(s.changes ?? {})) {
      // A non-fixture token's square (scene.others.<name>.x / .y) differs from run to run: one "changed" per token.
      const other = /^scene\.others\.[^.]+/.exec(path)?.[0];
      if (other) {
        if (!already.has(other)) { already.add(other); add(other, "changed", null, false); }
        continue;
      }
      if (already.has(path) || NOISE.test(path) || change?.to === undefined) continue;
      // A value that went away (an item used up and deleted) is checked as absent: the live read gives undefined, not null.
      if (change.to === null) add(path, "absent", null, IMPORTANT.test(path));
      else add(path, "eq", change.to, IMPORTANT.test(path));
    }
    if (s.op === "roll" && typeof s.rolls?.[0]?.total === "number" && !already.has("step.rolls.0.total")) {
      add("step.rolls.0.total", "eq", s.rolls[0].total, false);
    }
  });
  return out;
}

export const PASSES = ["fold", "merge", "noop", "prune", "suggest"];

/** Every proposal for a test, grouped by pass in PASSES order, each with a stable id. */
export function proposeOptimisations(test) {
  const all = [...foldDialogs(test), ...mergeUpdates(test), ...dropNoops(test), ...pruneSetup(test), ...suggestChecks(test)];
  return all.map((p, i) => ({ ...p, id: `p${i}` }));
}

/** Applies the picked proposals to a copy of the test and returns it. */
export function applyOptimisations(test, proposals, pickedIds) {
  const t = structuredClone(test);
  t.expect ??= {};
  for (const p of proposals) if (pickedIds.has(p.id)) p.apply(t);
  for (const [id, list] of Object.entries(t.expect)) if (!list?.length || !t.steps.some(s => s.id === id)) delete t.expect[id];
  return t;
}
