// Windows and their buttons, for click steps (recorded by recorder.js, replayed by runner.js) and screen checks.
//
// A click step: {op: "click", app, action, rowId, rowLabel, label}. `app` is the window's class name, `action` the
// button's data-action. In a list (rows with data-id), the row is named by its id and by its label; the id is tried
// first (stable for things that existed before the test), then the label (things the test created get new ids).

import { screenSelector } from "./expect-rules.js";

/** Module Tester's own windows: never recorded, never checked. */
const OWN_APPS = /^(TestEditor|RecorderBar|ResultsApp|DataViewer)$/;

/** Dialogs and prompts: DialogV2, dnd5e's Dialog5e family, anything named …Dialog / …Prompt. */
export function isDialog(app) {
  for (let c = app?.constructor; c?.name; c = Object.getPrototypeOf(c)) {
    if (/DialogV2|Dialog5e|Dialog$|Prompt$/.test(c.name)) return true;
  }
  return false;
}

/** The open (rendered) window of a class, by class name. */
export function findApp(name) {
  return [...foundry.applications.instances.values()].find(a => a.constructor.name === name && a.rendered) ?? null;
}

/** The list row a button sits in (the nearest element with data-id around it), or null. */
function rowOf(el) {
  return el.parentElement?.closest("[data-id]") ?? (el.dataset.id ? el : null);
}

/** A row's label: its text without counts, badges and its buttons. */
function rowLabel(row) {
  const copy = row.cloneNode(true);
  copy.querySelectorAll("button, [class*=count], [class*=badge], [class*=tools], [class*=controls]")
    .forEach(n => n.remove());
  return copy.textContent.replace(/\s+/g, " ").trim().slice(0, 80);
}

/**
 * A click worth recording: on a data-action button of an open window that isn't a document sheet (sheet actions are
 * recorded through their hooks), a dialog (recorded as its answer), its header, or Module Tester's own windows.
 * Returns the click step's fields, or null.
 */
export function clickTarget(target) {
  const el = target?.closest?.("[data-action]");
  const root = el?.closest(".application");
  const app = root && foundry.applications.instances.get(root.id);
  if (!app || app.document || isDialog(app) || OWN_APPS.test(app.constructor.name) || el.closest(".window-header")) return null;
  const row = rowOf(el);
  const tooltip = el.dataset.tooltip ? game.i18n.localize(el.dataset.tooltip) : "";
  return {
    app: app.constructor.name, action: el.dataset.action,
    rowId: row?.dataset.id ?? null, rowLabel: row ? rowLabel(row) : null,
    label: tooltip || el.textContent.replace(/\s+/g, " ").trim().slice(0, 40) || el.dataset.action
  };
}

/**
 * The button a click step names, in its open window. Throws when the window or the button isn't there. `last: true`
 * takes the newest one (a chat card's button in the ChatLog: the card the test just posted, not an older one).
 */
export function findClickTarget(step) {
  const app = findApp(step.app);
  if (!app) throw new Error(`the ${step.app} window isn't open`);
  const buttons = [...app.element.querySelectorAll(`[data-action="${CSS.escape(step.action ?? "")}"]`)]
    .filter(b => !b.closest(".window-header"));
  const pick = step.last ? buttons.at(-1) : !step.rowId && !step.rowLabel ? buttons[0]
    : buttons.find(b => rowOf(b)?.dataset.id === step.rowId) ?? buttons.find(b => rowOf(b) && rowLabel(rowOf(b)) === step.rowLabel);
  if (!pick) throw new Error(`no "${step.label ?? step.action}" button${step.rowLabel ? ` on "${step.rowLabel}"` : ""} in ${step.app}`);
  return pick;
}

/** The open window an element sits in, unless it's one of Module Tester's own: {root, app} or null. */
function checkableApp(el) {
  const root = el?.closest?.(".application");
  const app = root && foundry.applications.instances.get(root.id);
  return app && !OWN_APPS.test(app.constructor.name) ? { root, app } : null;
}

/**
 * Lets the user click an element in an open window and resolves to {path, text}: a "screen:" path matching that kind
 * of element (screenSelector) and the text it shows now; null on Escape or a click outside a checkable window.
 * Listeners sit on `window` in the capture phase, so the click never reaches the window (or the recorder).
 */
export function pickElement() {
  return new Promise(resolve => {
    let hovered = null;
    const mark = el => {
      hovered?.classList.remove("dxmt-pick-hover");
      hovered = el;
      el?.classList.add("dxmt-pick-hover");
    };
    const block = ev => { ev.preventDefault(); ev.stopImmediatePropagation(); };
    const handlers = {
      mouseover: ev => mark(checkableApp(ev.target) ? ev.target : null),
      pointerdown: block, mousedown: block, mouseup: block, pointerup: block, dblclick: block, contextmenu: block,
      click: ev => {
        block(ev);
        mark(null);
        const hit = checkableApp(ev.target);
        done(hit ? screenPathOf(ev.target, hit) : null);
      },
      keydown: ev => { if (ev.key === "Escape") { block(ev); done(null); } }
    };
    const done = value => {
      mark(null);
      document.body.classList.remove("dxmt-picking");
      for (const [type, fn] of Object.entries(handlers)) window.removeEventListener(type, fn, true);
      resolve(value);
    };
    for (const [type, fn] of Object.entries(handlers)) window.addEventListener(type, fn, true);
    document.body.classList.add("dxmt-picking");
  });
}

function screenPathOf(el, { root, app }) {
  const nodes = [];
  for (let n = el; n && n !== root; n = n.parentElement) nodes.unshift(n);
  const { selector, target } = screenSelector(nodes.map(n => ({ tag: n.tagName.toLowerCase(), classes: [...n.classList] })));
  const shown = nodes[target] ?? root;
  return {
    path: `screen:${app.constructor.name}${selector ? ` ${selector}` : ""}`,
    text: shown.textContent.replace(/\s+/g, " ").trim()
  };
}

export { OWN_APPS };
