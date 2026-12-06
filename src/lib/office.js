import { useCallback, useEffect, useRef, useState } from "react";

export const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
export const statusLabels = { working: "Working", idle: "Idle", unknown: "State unknown", saved: "Saved" };

export function count(value, unit) {
  return value + " " + unit + (value === 1 ? "" : "s");
}

export function readSetting(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function saveSetting(key, value) {
  try { localStorage.setItem(key, String(value)); } catch { /* Tab-local settings still work. */ }
}

export async function api(path, { method = "GET", token, body, signal } = {}) {
  const headers = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(path, { method, headers, signal, body: JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error ?? "The hub could not complete that action."), { status: response.status });
  return result;
}

export function chatPath(id) {
  return "/api/chats/" + encodeURIComponent(id);
}

export function officeRooms(office, tags = {}) {
  if (!office) return [];
  return office.projects.map((project) => {
    const placement = office.layout.rooms[project.id];
    const chats = project.chats.map((chat) => tags[chat.id] ? { ...chat, colorTag: tags[chat.id] } : chat);
    return { ...project, chats, roomName: placement?.name ?? project.name, floorId: placement?.floorId ?? "main" };
  });
}

export function useOffice(onUnauthorized) {
  const [office, setOffice] = useState();
  const [connection, setConnection] = useState("connecting");
  const [saving, setSaving] = useState(false);
  const poll = useRef(null);
  const busy = useRef(false);
  const dragging = useRef(false);

  const refresh = useCallback(async () => {
    if (poll.current || busy.current || dragging.current) return;
    const controller = new AbortController();
    poll.current = controller;
    try {
      const next = await api("/api/office", { signal: controller.signal });
      if (controller.signal.aborted) return;
      setOffice((previous) => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
      setConnection(next.available ? "ready" : "unavailable");
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error.status === 401) onUnauthorized();
        else setConnection("offline");
      }
    } finally {
      if (poll.current === controller) poll.current = null;
    }
  }, [onUnauthorized]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, 5000);
    return () => {
      clearInterval(timer);
      poll.current?.abort();
    };
  }, [refresh]);

  async function changeLayout(action) {
    if (busy.current || !office) return null;
    busy.current = true;
    poll.current?.abort();
    setSaving(true);
    let stale = false;
    try {
      const { layout } = await api("/api/layout", { method: "POST", body: { revision: office.layout.revision, action } });
      setOffice((snapshot) => ({ ...snapshot, layout }));
      return layout;
    } catch (error) {
      stale = error.status === 409;
      if (error.status === 401) onUnauthorized();
      throw error;
    } finally {
      busy.current = false;
      setSaving(false);
      if (stale) void refresh();
    }
  }

  return { office, connection, saving, changeLayout, dragging };
}
