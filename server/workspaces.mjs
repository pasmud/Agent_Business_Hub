import { readFile } from "node:fs/promises";
import { freshWorkspace, normalizeWorkspaces } from "../src/lib/workspace-state.js";
import { writeJsonFile } from "./json-file.mjs";
import { LayoutError } from "./layout.mjs";

export function createWorkspaceStore(path) {
  let pending = Promise.resolve();

  async function read() {
    try {
      const saved = JSON.parse(await readFile(path, "utf8"));
      const workspaces = normalizeWorkspaces(saved?.workspaces);
      if (saved?.version === 1 && Number.isSafeInteger(saved.revision) && saved.revision > 0 &&
          workspaces.length && workspaces.length === saved.workspaces.length) {
        return { ...saved, workspaces };
      }
    } catch (error) {
      if (error.code === "ENOENT") return { version: 1, revision: 0, workspaces: [freshWorkspace()] };
      if (!(error instanceof SyntaxError)) throw error;
    }
    throw new LayoutError("The saved workspaces could not be read.", 500);
  }

  function save(revision, rows) {
    const workspaces = normalizeWorkspaces(rows);
    if (!workspaces.length || workspaces.length !== rows.length || !Number.isSafeInteger(revision) || revision < 0) {
      throw new LayoutError("Choose valid workspaces to save.");
    }
    const result = pending.then(async () => {
      const snapshot = await read();
      if (revision !== snapshot.revision) {
        throw new LayoutError("The workspaces changed in another window. Try the edit again.", 409);
      }
      const next = { version: 1, revision: revision + 1, workspaces };
      await writeJsonFile(path, next);
      return next;
    });
    pending = result.catch(() => {});
    return result;
  }

  return { read, save };
}
