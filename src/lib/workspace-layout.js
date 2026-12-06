export const minPaneWidth = 17;
export const minPaneHeight = 21;
export const dividerWidth = 0.65;

export const paneEdges = { center: "Swap with", left: "Left of", right: "Right of", top: "Above", bottom: "Below" };

export function paneIds(tree) {
  if (!tree) return [];
  return typeof tree === "string" ? [tree] : tree.children.flatMap(paneIds);
}

function group(id, axis, children) {
  if (children.length < 2) return children[0] ?? null;
  return { id, axis, children };
}

export function presetTree(ids, arrangement, columns = 2) {
  if (arrangement !== "grid") return group(arrangement, arrangement === "rows" ? "vertical" : "horizontal", ids);
  const gridId = columns === 2 ? "grid" : "grid-" + columns;
  const rows = [];
  for (let index = 0; index < ids.length; index += columns) {
    const rowId = "row-" + rows.length;
    const row = group(columns === 2 ? rowId : gridId + "-" + rowId, "horizontal", ids.slice(index, index + columns));
    rows.push(row);
  }
  return group(gridId, "vertical", rows);
}

export function restoreTree(tree, ids) {
  const seen = new Set();
  const groups = new Set();
  const allowed = new Set(ids);
  function restore(node, depth = 0) {
    if (depth > 128) return null;
    if (typeof node === "string" && allowed.has(node) && !seen.has(node)) {
      seen.add(node);
      return node;
    }
    if (!node || !Array.isArray(node.children) || !["horizontal", "vertical"].includes(node.axis) ||
        typeof node.id !== "string" || !/^[a-z0-9-]+$/i.test(node.id) || groups.has(node.id)) return null;
    groups.add(node.id);
    return group(node.id, node.axis, node.children.map((child) => restore(child, depth + 1)).filter(Boolean));
  }
  const restored = restore(tree);
  return seen.size === allowed.size ? restored : null;
}

export function removePane(tree, id) {
  if (!tree || typeof tree === "string") return tree === id ? null : tree;
  return group(tree.id, tree.axis, tree.children.map((node) => removePane(node, id)).filter(Boolean));
}

export function appendPane(tree, id) {
  if (!tree) return null;
  if (typeof tree === "string") return group("split-" + crypto.randomUUID(), "horizontal", [tree, id]);
  return { ...tree, children: [...tree.children, id] };
}

function mapPanes(tree, replace) {
  return typeof tree === "string" ? replace(tree)
    : { ...tree, children: tree.children.map((node) => mapPanes(node, replace)) };
}

export function placePane(tree, source, target, edge) {
  const ids = paneIds(tree);
  if (source === target || !ids.includes(source) || !ids.includes(target) || !Object.hasOwn(paneEdges, edge)) return tree;
  if (edge === "center") {
    return mapPanes(tree, (id) => id === source ? target : id === target ? source : id);
  }
  const axis = edge === "left" || edge === "right" ? "horizontal" : "vertical";
  const before = edge === "left" || edge === "top";
  const split = group("split-" + crypto.randomUUID(), axis, before ? [source, target] : [target, source]);
  return mapPanes(removePane(tree, source), (id) => id === target ? split : id);
}

export function minimumPaneBounds(tree) {
  if (!tree || typeof tree === "string") return { width: minPaneWidth, height: minPaneHeight };
  const sizes = tree.children.map(minimumPaneBounds);
  const dividers = dividerWidth * (sizes.length - 1);
  const horizontal = tree.axis === "horizontal";
  return {
    width: horizontal ? sizes.reduce((sum, pane) => sum + pane.width, dividers) : Math.max(...sizes.map(({ width }) => width)),
    height: horizontal ? Math.max(...sizes.map(({ height }) => height)) : sizes.reduce((sum, pane) => sum + pane.height, dividers),
  };
}
