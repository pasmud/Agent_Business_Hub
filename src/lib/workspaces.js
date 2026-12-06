import { useCallback, useEffect, useRef, useState } from "react";
import { api, readSetting, saveSetting } from "./office";
import { appendPane, paneIds, placePane, presetTree, removePane, restoreTree } from "./workspace-layout";
import { freshWorkspace, mergeBrowserWorkspaces, normalizeWorkspaces } from "./workspace-state";

const browserKey = "agent-business-hub.workspaces";
const importedKey = "agent-business-hub.workspaces-imported";
const selectionKey = "agent-business-hub.active-workspace";

function browserWorkspaces() {
  if (readSetting(importedKey)) return null;
  try {
    const saved = JSON.parse(readSetting(browserKey));
    const workspaces = normalizeWorkspaces(saved?.workspaces);
    return workspaces.length ? { workspaces, active: saved.active } : null;
  } catch {
    return null;
  }
}

function requestWorkspaces(signal, body) {
  return api("/api/workspaces", {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    ...(body && { method: "POST", body }),
  });
}

async function applyChange(snapshot, update, signal) {
  const { workspaces, selected } = update(snapshot.workspaces);
  const saved = workspaces === snapshot.workspaces ? snapshot
    : await requestWorkspaces(signal, { revision: snapshot.revision, workspaces });
  return { snapshot: saved, selected };
}

async function saveChange(snapshot, update, signal) {
  try {
    return await applyChange(snapshot, update, signal);
  } catch (error) {
    if (error.status !== 409) throw error;
    // Reapply the edit to the latest layouts if another browser saved first.
    return applyChange(await requestWorkspaces(signal), update, signal);
  }
}

function addChat(workspace, id) {
  if (workspace.chatIds.includes(id)) return workspace;
  return { ...workspace, chatIds: [...workspace.chatIds, id], tree: appendPane(workspace.tree, id) };
}

function removeChat(workspace, id) {
  if (!workspace.chatIds.includes(id)) return workspace;
  return { ...workspace, chatIds: workspace.chatIds.filter((chatId) => chatId !== id), tree: removePane(workspace.tree, id) };
}

export function useWorkspaces(onUnauthorized) {
  const [legacy] = useState(browserWorkspaces);
  const [snapshot, setSnapshot] = useState(null);
  const [selected, setSelected] = useState(() => readSetting(selectionKey) ?? legacy?.active ?? "main");
  const [readError, setReadError] = useState("");
  const [writeError, setWriteError] = useState("");
  const current = useRef(null);
  const migration = useRef(legacy);
  const pending = useRef(0);
  const sequence = useRef(Promise.resolve());
  const lifetime = useRef(null);
  const workspaces = snapshot?.workspaces ?? [];
  const active = workspaces.find(({ id }) => id === selected) ?? workspaces[0];

  const select = useCallback((id) => {
    setSelected(id);
    saveSetting(selectionKey, id);
  }, []);

  const show = useCallback((next) => {
    if (current.current?.revision === next.revision) return;
    current.current = next;
    setSnapshot(next);
  }, []);

  const enqueue = useCallback((run, onError) => {
    const signal = lifetime.current;
    if (!signal || signal.aborted) return Promise.resolve(false);
    pending.current++;
    sequence.current = sequence.current.then(async () => {
      if (signal.aborted) return false;
      try {
        await run(signal);
        return true;
      } catch (error) {
        if (!signal.aborted) {
          if (error.status === 401) onUnauthorized();
          else onError(error);
        }
        return false;
      }
    }).finally(() => pending.current--);
    return sequence.current;
  }, [onUnauthorized]);

  const refresh = useCallback((initial = false) => {
    if (pending.current && !initial) return;
    return enqueue(async (signal) => {
      const remote = await requestWorkspaces(signal);
      const saved = migration.current;
      if (saved) {
        const merged = await saveChange(remote, (rows) => mergeBrowserWorkspaces(rows, saved.workspaces, saved.active), signal);
        show(merged.snapshot);
        if (merged.selected) select(merged.selected);
        saveSetting(importedKey, "1");
        migration.current = null;
      } else {
        show(remote);
      }
      setReadError("");
    }, () => setReadError("Couldn’t load saved workspaces. Try again."));
  }, [enqueue, select, show]);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller.signal;
    void refresh(true);
    const timer = setInterval(refresh, 4000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [refresh]);

  function commit(update) {
    setWriteError("");
    return enqueue(async (signal) => {
      const base = current.current ?? await requestWorkspaces(signal);
      const result = await saveChange(base, update, signal);
      show(result.snapshot);
      if (result.selected) select(result.selected);
      setReadError("");
    }, (error) => setWriteError(error.status ? error.message : "Couldn’t confirm the workspace change. Try again."));
  }

  function change(update, target = active?.id) {
    return commit((rows) => {
      const targetWorkspace = rows.find(({ id }) => id === target);
      if (!targetWorkspace) return { workspaces: rows };
      const edited = update(targetWorkspace);
      return { workspaces: edited === targetWorkspace ? rows : rows.map((workspace) =>
        workspace === targetWorkspace ? edited : workspace) };
    });
  }

  function create(name) {
    const workspace = freshWorkspace(name, crypto.randomUUID());
    return commit((rows) => ({ selected: workspace.id, workspaces: [...rows, workspace] }));
  }

  function remove() {
    const target = active?.id;
    return commit((rows) => ({
      workspaces: rows.length > 1 && rows.some(({ id }) => id === target)
        ? rows.filter(({ id }) => id !== target) : rows,
    }));
  }

  function place(chatId, neighborId, edge, displayedTree) {
    return change((workspace) => {
      const tree = workspace.tree ?? restoreTree(displayedTree, workspace.chatIds) ??
        presetTree(workspace.chatIds, workspace.arrangement);
      if (!tree) return workspace;
      const placement = placePane(tree, chatId, neighborId, edge);
      return placement === tree ? workspace : { ...workspace, chatIds: paneIds(placement), tree: placement };
    });
  }

  function transfer(chatId, destination) {
    const sourceId = active?.id;
    return commit((rows) => {
      const source = rows.find(({ id }) => id === sourceId);
      if (destination === sourceId || !source?.chatIds.includes(chatId) ||
          !rows.some(({ id }) => id === destination)) return { workspaces: rows };
      return {
        selected: destination,
        workspaces: rows.map((workspace) => {
          if (workspace === source) return removeChat(workspace, chatId);
          if (workspace.id === destination) return addChat(workspace, chatId);
          return workspace;
        }),
      };
    });
  }

  return {
    active, workspaces, error: writeError || readError, refresh, change, create, remove, place, transfer, select,
    dock: (chatId) => change((workspace) => addChat(workspace, chatId)),
    undock: (chatId) => change((workspace) => removeChat(workspace, chatId)),
  };
}
