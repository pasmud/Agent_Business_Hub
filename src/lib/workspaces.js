import { useEffect, useState } from "react";
import { readSetting, saveSetting } from "./office";
import { appendPane, paneIds, placePane, removePane, restoreTree } from "./workspace-layout";

const key = "agent-business-hub.workspaces";
const idPattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
export const arrangements = { columns: "Side by side", rows: "Stacked", grid: "Grid" };

function freshWorkspace(name, id = crypto.randomUUID()) {
  return { id, name, arrangement: "grid", chatIds: [], tree: null, splits: {} };
}

function loadWorkspaces() {
  try {
    const saved = JSON.parse(readSetting(key));
    const workspaces = saved.workspaces.filter(({ id, name }) =>
      (id === "main" || idPattern.test(id)) && typeof name === "string" && name.trim());
    if (workspaces.length) return {
      active: workspaces.some(({ id }) => id === saved.active) ? saved.active : workspaces[0].id,
      workspaces: workspaces.map(({ id, name, arrangement, chatIds, splits, tree }) => {
        const ids = Array.isArray(chatIds) ? [...new Set(chatIds.filter((chatId) => idPattern.test(chatId)))] : [];
        return {
          ...freshWorkspace(name, id),
          arrangement: Object.hasOwn(arrangements, arrangement) ? arrangement : "grid",
          chatIds: ids,
          tree: restoreTree(tree, ids),
          splits: splits && typeof splits === "object" ? splits : {},
        };
      }),
    };
  } catch { /* Start with an empty workspace on the first visit. */ }
  return { active: "main", workspaces: [freshWorkspace("My workspace", "main")] };
}

function addChat(workspace, id) {
  if (workspace.chatIds.includes(id)) return workspace;
  return { ...workspace, chatIds: [...workspace.chatIds, id], tree: appendPane(workspace.tree, id) };
}

function removeChat(workspace, id) {
  return { ...workspace, chatIds: workspace.chatIds.filter((chatId) => chatId !== id), tree: removePane(workspace.tree, id) };
}

export function useWorkspaces() {
  const [state, setState] = useState(loadWorkspaces);
  const active = state.workspaces.find(({ id }) => id === state.active);
  useEffect(() => saveSetting(key, JSON.stringify(state)), [state]);

  function change(update, target = active.id) {
    setState((current) => ({
      ...current,
      workspaces: current.workspaces.map((workspace) => workspace.id === target ? update(workspace) : workspace),
    }));
  }

  function create(name) {
    const workspace = freshWorkspace(name);
    setState((current) => ({ active: workspace.id, workspaces: [...current.workspaces, workspace] }));
  }

  function remove() {
    setState((current) => {
      const workspaces = current.workspaces.filter(({ id }) => id !== current.active);
      return workspaces.length ? { active: workspaces[0].id, workspaces } : current;
    });
  }

  function place(chatId, neighborId, edge, displayedTree) {
    change((workspace) => {
      const tree = workspace.tree ?? restoreTree(displayedTree, workspace.chatIds);
      if (!tree) return workspace;
      const placement = placePane(tree, chatId, neighborId, edge);
      return placement === tree ? workspace : { ...workspace, chatIds: paneIds(placement), tree: placement };
    });
  }

  function transfer(chatId, destination) {
    setState((current) => {
      const source = current.workspaces.find(({ id }) => id === current.active);
      if (destination === source.id || !source.chatIds.includes(chatId) ||
          !current.workspaces.some(({ id }) => id === destination)) return current;
      return {
        active: destination,
        workspaces: current.workspaces.map((workspace) => {
          if (workspace.id === source.id) return removeChat(workspace, chatId);
          if (workspace.id === destination) return addChat(workspace, chatId);
          return workspace;
        }),
      };
    });
  }

  return {
    active, workspaces: state.workspaces, change, create, remove, place, transfer,
    select: (id) => setState((current) => ({ ...current, active: id })),
    dock: (chatId) => change((workspace) => addChat(workspace, chatId)),
    undock: (chatId) => change((workspace) => removeChat(workspace, chatId)),
  };
}
