/**
 * Shows an actor's data as formatted JSON (GM only): its live values (derived ones included), stored values, flags,
 * effects and items. A path field (with completion) narrows it to one part; Copy puts the shown JSON on the clipboard.
 * Opened from the Actors directory's right-click menu and the actor sheet's header menu. Follows the actor live.
 */
import { MODULE_ID, t } from "../util.js";
import { plainData } from "../step-rules.js";
import { getPath } from "../expect-rules.js";
import { flattenPaths, completePath, valueHint } from "../paths.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const VIEWS = ["all", "system", "source", "flags", "effects", "items"];
const WATCH = ["updateActor", "createItem", "updateItem", "deleteItem", "createActiveEffect", "updateActiveEffect", "deleteActiveEffect"];

export class DataViewer extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    classes: ["dxmt-data"],
    tag: "div",
    window: { icon: "fa-solid fa-code", resizable: true },
    position: { width: 560, height: 680 },
    actions: { dxmtCopyData: DataViewer.#onCopy }
  };

  static PARTS = { main: { template: `modules/${MODULE_ID}/templates/data-viewer.hbs`, scrollable: [".dxmt-json"] } };

  static open(actor) {
    if (!actor || !game.user.isGM) return;
    const id = `dxmt-data-${actor.uuid.replaceAll(".", "-")}`;
    const existing = foundry.applications.instances.get(id);
    if (existing) return existing.render({ force: true });
    return new DataViewer({ id, actor }).render({ force: true });
  }

  constructor(options) {
    super(options);
    this.actor = options.actor;
    this.view = "all";
    this.path = "";
  }

  get title() {
    return t("Data.Title", { name: this.actor.name });
  }

  /** The data for a view, as plain JSON-safe values. */
  #data(view = this.view) {
    const a = this.actor;
    const effects = () => a.effects.map(e => ({
      name: e.name, id: e.id, disabled: e.disabled, statuses: [...e.statuses], origin: e.origin ?? null,
      changes: e.changes, duration: plainData(e.duration), flags: plainData(e.flags)
    }));
    const items = () => Object.fromEntries(a.items.map(i => [i.name, { id: i.id, type: i.type, system: plainData(i.system), flags: plainData(i.flags) }]));
    switch (view) {
      case "system": return plainData(a.system);
      case "source": return structuredClone(a._source.system);
      case "flags": return plainData(a.flags);
      case "effects": return effects();
      case "items": return items();
      default: return {
        name: a.name, type: a.type, uuid: a.uuid, statuses: [...a.statuses].sort(),
        system: plainData(a.system), flags: plainData(a.flags), effects: effects(),
        items: a.items.map(i => ({ name: i.name, type: i.type, id: i.id }))
      };
    }
  }

  #shown() {
    const data = this.#data();
    if (!this.path) return data;
    return getPath(data, this.path);
  }

  async _prepareContext() {
    const shown = this.#shown();
    return {
      views: VIEWS.map(v => ({ v, label: t(`Data.View.${v}`), selected: v === this.view })),
      path: this.path,
      listId: `${this.id}-paths`,
      json: shown === undefined ? t("Data.Nothing") : JSON.stringify(shown, null, 2)
    };
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    const html = this.element;
    html.addEventListener("change", ev => {
      if (ev.target.name === "view") { this.view = ev.target.value; this.path = ""; this.render(); }
      if (ev.target.name === "path") { this.path = ev.target.value.trim().replace(/\.$/, ""); this.render(); }
    });
    html.addEventListener("input", ev => {
      if (ev.target.name !== "path") return;
      const list = html.querySelector("datalist");
      const entries = flattenPaths(this.#data(), "", [], true);
      list.replaceChildren(...completePath(entries, ev.target.value).map(e => {
        const option = document.createElement("option");
        option.value = e.leaf ? e.path : `${e.path}.`;
        option.label = valueHint(e);
        return option;
      }));
    });
    // Follow the actor: re-render when it, its items or its effects change (not while typing a path).
    const follow = doc => {
      const actor = doc.documentName === "Actor" ? doc : doc.parent;
      if (actor === this.actor && this.rendered && document.activeElement?.name !== "path") this.render();
    };
    this.hooks = WATCH.map(name => [name, Hooks.on(name, follow)]);
  }

  _onClose(options) {
    super._onClose(options);
    for (const [name, id] of this.hooks ?? []) Hooks.off(name, id);
  }

  static async #onCopy() {
    const shown = this.#shown();
    await game.clipboard.copyPlainText(JSON.stringify(shown ?? null, null, 2));
    ui.notifications.info(t("Data.Copied"));
  }
}
