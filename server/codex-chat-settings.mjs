import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function chatSettings(model, reasoningEffort) {
  const settings = {};
  if (typeof model === "string" && model.length > 0 && model.length <= 160 && !/[\x00-\x1f\x7f]/.test(model)) {
    settings.model = model;
  }
  if (typeof reasoningEffort === "string" && /^[a-z][a-z0-9_-]{0,31}$/i.test(reasoningEffort)) {
    settings.reasoningEffort = reasoningEffort;
  }
  return settings.model || settings.reasoningEffort ? settings : undefined;
}

export function readStoredChatSettings(sqliteHome) {
  const settings = new Map();
  let database;
  try {
    database = new DatabaseSync(join(sqliteHome, "state_5.sqlite"), { readOnly: true });
    for (const { id, model, reasoningEffort } of database.prepare(
      "SELECT id, model, reasoning_effort AS reasoningEffort FROM threads",
    ).all()) {
      const saved = chatSettings(model, reasoningEffort);
      if (saved) settings.set(id, saved);
    }
  } catch {
    // Older Codex stores may have no settings columns. Desks can still show their last saved turn.
  } finally {
    database?.close();
  }
  return settings;
}
