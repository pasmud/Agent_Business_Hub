import { restoreTree } from "./workspace-layout.js";

const idPattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const splitIdPattern = /^[a-z0-9-]+$/i;
export const arrangements = { columns: "Side by side", rows: "Stacked", grid: "Grid" };

export function freshWorkspace(name = "My workspace", id = "main") {
  return { id, name, arrangement: "grid", chatIds: [], tree: null, splits: {} };
}

function validSplits(splits) {
  if (!splits || typeof splits !== "object" || Array.isArray(splits)) return {};
  return Object.fromEntries(Object.entries(splits).filter(([id, sizes]) =>
    splitIdPattern.test(id) && sizes && typeof sizes === "object" && !Array.isArray(sizes) &&
    Object.entries(sizes).every(([panel, size]) => splitIdPattern.test(panel) && Number.isFinite(size) && size > 0 && size <= 100)));
}

export function normalizeWorkspaces(rows) {
  if (!Array.isArray(rows)) return [];
  const workspaces = new Map();
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const { id, name, arrangement, chatIds, tree, splits } = row;
    if (typeof id !== "string" || (id !== "main" && !idPattern.test(id)) || workspaces.has(id) ||
        typeof name !== "string" || !name.trim() || name.length > 60 || /\p{Cc}/u.test(name)) continue;
    const ids = Array.isArray(chatIds)
      ? [...new Set(chatIds.filter((chatId) => typeof chatId === "string" && idPattern.test(chatId)))]
      : [];
    workspaces.set(id, {
      id, name, arrangement: Object.hasOwn(arrangements, arrangement) ? arrangement : "grid",
      chatIds: ids, tree: restoreTree(tree, ids), splits: validSplits(splits),
    });
  }
  return [...workspaces.values()];
}

const defaultLayout = JSON.stringify(freshWorkspace());

export function mergeBrowserWorkspaces(shared, saved, active) {
  const workspaces = [...shared];
  let selected = active;
  for (const layout of saved) {
    if (JSON.stringify(layout) === defaultLayout) continue;
    const index = workspaces.findIndex(({ id }) => id === layout.id);
    if (index === -1) {
      workspaces.push(layout);
    } else if (JSON.stringify(workspaces[index]) === defaultLayout) {
      workspaces[index] = layout;
    } else if (JSON.stringify(workspaces[index]) !== JSON.stringify(layout)) {
      const name = layout.name.slice(0, 49).trimEnd() + " (Imported)";
      const imported = { ...layout, name };
      const duplicate = workspaces.find(({ id, ...settings }) =>
        JSON.stringify({ id: layout.id, ...settings }) === JSON.stringify(imported));
      const match = duplicate ?? { ...imported, id: crypto.randomUUID() };
      if (!duplicate) workspaces.push(match);
      if (active === layout.id) selected = match.id;
    }
  }
  return { workspaces: workspaces.every((layout, index) => layout === shared[index]) ? shared : workspaces, selected };
}
