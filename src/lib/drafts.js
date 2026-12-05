import { useSyncExternalStore } from "react";

const drafts = new Map();
const listeners = new Map();
const emptyDraft = { text: "", files: [], edit: null, sending: false, reading: false };

function key(id) {
  return "agent-business-hub.draft." + id;
}

export function readDraft(id) {
  if (!drafts.has(id)) {
    let saved;
    try { saved = JSON.parse(sessionStorage.getItem(key(id))); } catch { /* Private storage may be disabled. */ }
    drafts.set(id, {
      ...emptyDraft,
      text: typeof saved?.text === "string" ? saved.text : "",
      edit: ["queued", "saved"].includes(saved?.edit?.kind) ? saved.edit : null,
    });
  }
  return drafts.get(id);
}

export function changeDraft(id, update) {
  const previous = readDraft(id);
  const next = update(previous);
  if (next === previous) return;
  drafts.set(id, next);
  try {
    if (next.text || next.edit) {
      const edit = next.edit && { ...next.edit, previousFiles: undefined };
      sessionStorage.setItem(key(id), JSON.stringify({ text: next.text, edit }));
    }
    else sessionStorage.removeItem(key(id));
  } catch { /* The draft is also held in page memory. */ }
  listeners.get(id)?.forEach((listener) => listener());
}

export function leaveEdit(draft) {
  return { ...draft, text: draft.edit.previousText, files: draft.edit.previousFiles ?? [], edit: null };
}

export function useDraft(id) {
  return useSyncExternalStore((listener) => {
    if (!listeners.has(id)) listeners.set(id, new Set());
    const subscribers = listeners.get(id);
    subscribers.add(listener);
    return () => {
      subscribers.delete(listener);
      if (!subscribers.size) listeners.delete(id);
    };
  }, () => readDraft(id));
}
