import { createHash } from "node:crypto";
import { open, readFile, readdir, stat } from "node:fs/promises";
import { join, posix, win32 } from "node:path";
import { replyCompletionTime } from "./codex-activity.mjs";
import { readStoredChatSettings } from "./codex-chat-settings.mjs";

const HEADER_BYTES = 1024 * 1024;
const TAIL_BYTES = 256 * 1024;
export const STALE_AFTER_MS = 30 * 60 * 1000;
const SESSION_ID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const SESSION_FILE = /^rollout-.*\.jsonl$/;
const TURN_EVENT = /"(?:task_started|task_complete|turn_started|turn_completed|turn_aborted)"/;
const TURN_PHASE = new Map([
  ["task_started", "working"], ["turn_started", "working"],
  ["task_complete", "idle"], ["turn_completed", "idle"], ["turn_aborted", "idle"],
]);

function parseRecord(line) {
  try {
    return JSON.parse(line.trim());
  } catch {
    // Codex can be writing the last record while the hub reads it.
    return null;
  }
}

function pathStyle(directory) {
  return /^(?:[a-z]:[\\/]|\\\\)/i.test(directory) ? win32 : posix;
}

function directoryKey(directory) {
  const style = pathStyle(directory);
  const normalized = style.resolve(directory);
  return style === win32 ? normalized.toLowerCase() : normalized;
}

async function readRange(file, bufferSize, start) {
  const buffer = Buffer.alloc(bufferSize);
  const { bytesRead } = await file.read(buffer, 0, bufferSize, start);
  return buffer.toString("utf8", 0, bytesRead);
}

async function smallFile(path) {
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    return size <= 4096 ? (await readRange(file, size, 0)).trim() : "";
  } finally {
    await file.close();
  }
}

async function findProjectRoot(directory, canAscend) {
  const style = pathStyle(directory);
  if ((style === win32) !== (process.platform === "win32")) return directory;

  let candidate = directory;
  for (;;) {
    const marker = style.join(candidate, ".git");
    try {
      const info = await stat(marker);
      if (info.isDirectory()) return candidate;
      if (info.isFile()) {
        // A linked worktree's common Git directory belongs to the main repository.
        const gitdir = /^gitdir:\s*(.+)$/i.exec(await smallFile(marker));
        if (gitdir) {
          const gitPath = style.resolve(candidate, gitdir[1]);
          const commonReference = await smallFile(style.join(gitPath, "commondir")).catch((error) => {
            if (error.code === "ENOENT") return "";
            throw error;
          });
          if (commonReference) {
            const common = style.resolve(gitPath, commonReference);
            if (style.basename(common).toLowerCase() === ".git") return style.dirname(common);
          }
        }
        return candidate;
      }
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") return directory;
    }
    if (!canAscend) return directory;
    const parent = style.dirname(candidate);
    if (parent === candidate) return directory;
    candidate = parent;
  }
}

function recordedRoot(directory, workspaceRoots) {
  const style = pathStyle(directory);
  return workspaceRoots.filter((root) => {
    if (typeof root !== "string" || pathStyle(root) !== style || !style.isAbsolute(root)) return false;
    const relative = style.relative(root, directory);
    return relative !== ".." && !relative.startsWith(".." + style.sep) && !style.isAbsolute(relative);
  }).sort((a, b) => b.length - a.length)[0];
}

async function latestTurnPhase(file, size) {
  let suffix = "";
  for (let end = size; end > 0;) {
    const start = Math.max(0, end - TAIL_BYTES);
    const records = ((await readRange(file, end - start, start)) + suffix).split("\n");
    suffix = start > 0 ? records.shift() : "";
    for (let index = records.length - 1; index >= 0; index--) {
      if (!TURN_EVENT.test(records[index])) continue;
      const record = parseRecord(records[index]);
      const phase = record?.type === "event_msg" && TURN_PHASE.get(record.payload?.type);
      if (phase) return phase;
    }
    end = start;
  }
}

async function readRollout(path, previous) {
  let file;
  try {
    const stats = await stat(path);
    if (previous?.size === stats.size && previous?.mtimeMs === stats.mtimeMs) {
      return previous;
    }
    if (previous?.size > stats.size) previous = undefined;
    file = await open(path, "r");
    let meta = previous?.meta;
    if (!meta) {
      const head = await readRange(file, Math.min(HEADER_BYTES, stats.size), 0);
      const record = parseRecord(head.split("\n", 1)[0]);
      if (record?.type !== "session_meta") return null;
      const payload = record.payload;
      if (!payload || typeof payload !== "object") return null;
      meta = {
        id: payload.id ?? payload.session_id,
        cwd: payload.cwd,
        workspaceRoots: Array.isArray(payload.runtime_workspace_roots) ? payload.runtime_workspace_roots : [],
        isChild: Boolean(payload.parent_thread_id || payload.source?.subagent),
      };
    }

    const id = meta.id;
    if (typeof id !== "string" || !SESSION_ID.test(id) || typeof meta.cwd !== "string") return null;
    if (!pathStyle(meta.cwd).isAbsolute(meta.cwd)) return null;

    if (meta.isChild) {
      return { meta, size: stats.size, mtimeMs: stats.mtimeMs, isChild: true };
    }

    const start = Math.max(0, stats.size - TAIL_BYTES);
    const from = Math.max(0, start - 1);
    const tail = await readRange(file, stats.size - from, from);
    const lines = tail.split("\n");
    if (start > 0) lines.shift();

    let phase = previous?.phase ?? "saved";
    let replyCompletedAt = previous?.replyCompletedAt;
    let finalSaved = false;
    let sawTurnEvent = false;
    for (const line of lines) {
      if (!TURN_EVENT.test(line) && !line.includes('"final_answer"')) continue;
      const record = parseRecord(line);
      if (record?.type === "response_item" && record.payload?.type === "message" &&
          record.payload.role === "assistant" && record.payload.phase === "final_answer") {
        finalSaved = true;
      }
      const nextPhase = record?.type === "event_msg" && TURN_PHASE.get(record.payload?.type);
      if (!nextPhase) continue;
      sawTurnEvent = true;
      phase = nextPhase;
      if (phase === "idle") {
        const completedAt = replyCompletionTime(record, finalSaved);
        if (completedAt > (replyCompletedAt ?? 0)) replyCompletedAt = completedAt;
      }
      finalSaved = false;
    }

    // A fresh scan or a large write can leave the latest turn event outside the tail.
    if (!sawTurnEvent && start > 0 && (!previous || previous.size < start)) {
      phase = await latestTurnPhase(file, stats.size) ?? phase;
    }

    return { meta, id: id.toLowerCase(), phase, replyCompletedAt, path, mtimeMs: stats.mtimeMs, size: stats.size };
  } catch (error) {
    if (["ENOENT", "EACCES", "EPERM", "EBUSY"].includes(error.code)) return null;
    throw error;
  } finally {
    await file?.close();
  }
}

async function readTitles(codexHome) {
  const titles = new Map();
  let index;
  try {
    index = await readFile(join(codexHome, "session_index.jsonl"), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return titles;
    throw error;
  }
  for (const line of index.split("\n")) {
    const row = parseRecord(line);
    if (typeof row?.id !== "string" || typeof row.thread_name !== "string") continue;
    const title = row.thread_name.trim();
    const id = row.id.toLowerCase();
    const updatedAt = Date.parse(row.updated_at) || 0;
    if (title && (titles.get(id)?.updatedAt ?? 0) <= updatedAt) {
      titles.set(id, { title, updatedAt });
    }
  }
  return titles;
}

export function createCodexSource(codexHome, {
  cacheMs = 4000, now = Date.now, sqliteHome = process.env.CODEX_SQLITE_HOME || codexHome,
} = {}) {
  const rollouts = new Map();
  const roots = new Map();
  let sessions = new Map();
  let cached;
  let pending;

  async function scan() {
    const sessionsDir = join(codexHome, "sessions");
    let entries;
    try {
      entries = await readdir(sessionsDir, { recursive: true, withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") return { available: false, projects: [] };
      throw error;
    }
    const paths = entries.filter((entry) => entry.isFile() && SESSION_FILE.test(entry.name))
      .map((entry) => join(entry.parentPath, entry.name));
    const present = new Set(paths);
    for (const path of rollouts.keys()) {
      if (!present.has(path)) rollouts.delete(path);
    }
    const titles = await readTitles(codexHome);
    const discovered = new Map();
    for (let offset = 0; offset < paths.length; offset += 24) {
      const batch = paths.slice(offset, offset + 24);
      const records = await Promise.all(batch.map(async (path) => {
        const record = await readRollout(path, rollouts.get(path));
        if (record) rollouts.set(path, record);
        else rollouts.delete(path);
        return record;
      }));
      for (const record of records) {
        if (!record || record.isChild) continue;
        if ((discovered.get(record.id)?.mtimeMs ?? -1) <= record.mtimeMs) {
          discovered.set(record.id, record);
        }
      }
    }

    const projects = new Map();
    const settings = readStoredChatSettings(sqliteHome);
    const observedAt = now();
    for (const { id, meta, mtimeMs, phase, replyCompletedAt } of discovered.values()) {
      const style = pathStyle(meta.cwd);
      const cwd = style.normalize(meta.cwd);
      const workspace = recordedRoot(cwd, meta.workspaceRoots);
      const directory = workspace ? style.normalize(workspace) : cwd;
      const key = (workspace ? "workspace:" : "directory:") + directoryKey(directory);
      if (!roots.has(key)) roots.set(key, await findProjectRoot(directory, !workspace));
      const root = roots.get(key);
      const projectId = createHash("sha256").update(directoryKey(root)).digest("hex").slice(0, 24);
      if (!projects.has(projectId)) {
        projects.set(projectId, { id: projectId, name: style.basename(root) || root, path: root, chats: [] });
      }
      const indexed = titles.get(id);
      projects.get(projectId).chats.push({
        id,
        title: indexed?.title ?? "Untitled chat " + id.slice(-6),
        cwd,
        status: phase === "working" && observedAt - mtimeMs > STALE_AFTER_MS ? "unknown" : phase,
        replyCompletedAt,
        settings: settings.get(id),
        updatedAt: new Date(Math.max(mtimeMs, indexed?.updatedAt ?? 0)).toISOString(),
      });
    }

    for (const project of projects.values()) {
      project.chats.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
    }
    sessions = discovered;
    return {
      available: true,
      projects: [...projects.values()].sort((a, b) =>
        b.chats[0].updatedAt.localeCompare(a.chats[0].updatedAt) || a.name.localeCompare(b.name)),
    };
  }

  function list() {
    if (pending) return pending;
    if (cached && now() - cached.at < cacheMs) return Promise.resolve(cached.value);
    pending = scan().then((value) => {
      if (!value.available) sessions.clear();
      cached = { at: now(), value };
      return value;
    }).finally(() => {
      pending = undefined;
    });
    return pending;
  }

  async function findSession(id) {
    await list();
    return sessions.get(id) ?? null;
  }

  return { list, findSession };
}
