import { useEffect, useState } from "react";
import { readSetting, saveSetting } from "./office";

const key = "agent-business-hub.workspaces";
const idPattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
export const arrangements = { columns: "Side by side", rows: "Stacked", grid: "Grid" };

function freshWorkspace(name, id = crypto.randomUUID()) {
  return { id, name, arrangement: "grid", chatIds: [], splits: {} };
}

function loadWorkspaces() {
  try {
    const saved = JSON.parse(readSetting(key));
    const workspaces = saved.workspaces.filter(({ id, name }) =>
      (id === "main" || idPattern.test(id)) && typeof name === "string" && name.trim());
    if (workspaces.length) return {
      active: workspaces.some(({ id }) => id === saved.active) ? saved.active : workspaces[0].id,
      workspaces: workspaces.map(({ id, name, arrangement, chatIds, splits }) => ({
        ...freshWorkspace(name, id),
        arrangement: Object.hasOwn(arrangements, arrangement) ? arrangement : "grid",
        chatIds: Array.isArray(chatIds) ? [...new Set(chatIds.filter((chatId) => idPattern.test(chatId)))] : [],
        splits: splits && typeof splits === "object" ? splits : {},
      })),
    };
  } catch { /* Start with an empty workspace on the first visit. */ }
  return { active: "main", workspaces: [freshWorkspace("My workspace", "main")] };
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

  function dock(chatId) {
    change((workspace) => workspace.chatIds.includes(chatId) ? workspace
      : { ...workspace, chatIds: [...workspace.chatIds, chatId], splits: {} });
  }

  function order(chatId, offset) {
    change((workspace) => {
      const chatIds = [...workspace.chatIds];
      const current = chatIds.indexOf(chatId);
      const next = current + offset;
      if (current < 0 || next < 0 || next >= chatIds.length) return workspace;
      [chatIds[current], chatIds[next]] = [chatIds[next], chatIds[current]];
      return { ...workspace, chatIds, splits: {} };
    });
  }

  return {
    active, workspaces: state.workspaces, change, create, remove, dock, order,
    select: (id) => setState((current) => ({ ...current, active: id })),
    undock: (chatId) => change((workspace) => ({ ...workspace, chatIds: workspace.chatIds.filter((id) => id !== chatId), splits: {} })),
  };
}
