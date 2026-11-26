// Pure data-path completion, like an IDE completing the next segment. No Foundry globals.

/**
 * Every object and leaf path in `obj`: [{path, value, leaf}]. Arrays count as leaves, unless `arrays` is set: then
 * their items get index paths too ("rolls.0.total") and the array itself is not a leaf.
 */
export function flattenPaths(obj, prefix = "", out = [], arrays = false) {
  for (const [key, value] of Object.entries(obj ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    const isObject = value !== null && typeof value === "object" && (arrays || !Array.isArray(value));
    out.push({ path, value, leaf: !isObject });
    if (isObject) flattenPaths(value, path, out, arrays);
  }
  return out;
}

/**
 * Suggestions for what has been typed so far: known paths that start with it, cut after the next segment
 * ("system.ab" -> "system.abilities"), so each pick goes one level deeper. When nothing starts with the text, paths
 * that contain it anywhere are offered whole. Case-insensitive; at most `limit`.
 * Returns [{path, value, leaf}] (value/leaf belong to the suggested path itself).
 */
export function completePath(entries, typed, limit = 50) {
  const text = String(typed ?? "").trim().toLowerCase();
  const byPath = new Map(entries.map(e => [e.path, e]));
  const starts = entries.filter(e => e.path.toLowerCase().startsWith(text) && e.path.length > text.length);
  const seen = new Map();
  if (starts.length) {
    for (const e of starts) {
      // Cut at the first dot after what was typed; a dot right at the cursor ("system" + ".") is stepped over.
      let cut = e.path.indexOf(".", text.length);
      if (cut === text.length) cut = e.path.indexOf(".", text.length + 1);
      const key = cut === -1 ? e.path : e.path.slice(0, cut);
      if (!seen.has(key)) seen.set(key, byPath.get(key) ?? { path: key, value: undefined, leaf: false });
    }
  } else if (text && !byPath.has(text) && !entries.some(e => e.path.toLowerCase().startsWith(text))) {
    for (const e of entries) if (e.path.toLowerCase().includes(text)) seen.set(e.path, e);
  }
  return [...seen.values()].sort((a, b) => a.path.localeCompare(b.path)).slice(0, limit);
}

/** A short label for a suggestion's current value. */
export function valueHint(entry) {
  if (!entry.leaf) return "{…}";
  if (entry.value === undefined) return "–";
  if (Array.isArray(entry.value)) return `[${entry.value.length}]`;
  const text = typeof entry.value === "string" ? JSON.stringify(entry.value) : String(entry.value);
  return text.length > 40 ? `${text.slice(0, 39)}…` : text;
}
