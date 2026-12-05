import { execFile } from "node:child_process";
import { open, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import MarkdownIt from "markdown-it";
import { createActivity } from "./codex-activity.mjs";
import { STALE_AFTER_MS } from "./codex-sessions.mjs";

const run = promisify(execFile);
const TRANSCRIPT_TAIL_BYTES = 8 * 1024 * 1024;
const RECENT_MESSAGES = 40;
const CONTEXT_PREFIX = /^(?:<environment_context(?:>|[\s/])|<permissions instructions>|<collaboration_mode>|<skills_instructions>|<user_instructions>|<system-reminder(?:>|[\s/])|# AGENTS\.md instructions)/;
const LIVE_MESSAGE_TYPES = new Map([["UserMessage", "user"], ["AgentMessage", "assistant"]]);
const LEGACY_MESSAGE_TYPES = new Map([["user_message", "user"], ["agent_message", "assistant"]]);
const markdown = new MarkdownIt({ html: false });
markdown.validateLink = (url) => /^(?:https?:\/\/|mailto:)/i.test(url);
markdown.renderer.rules.image = (tokens, index) => markdown.utils.escapeHtml(tokens[index].content);
markdown.renderer.rules.link_open = (tokens, index, options, _env, renderer) => {
  tokens[index].attrSet("target", "_blank");
  tokens[index].attrSet("rel", "noopener noreferrer");
  return renderer.renderToken(tokens, index, options);
};

export class CodexChatError extends Error {
  constructor(message, status = 503) {
    super(message);
    this.status = status;
  }
}

function visibleMessage(record) {
  const item = record?.payload;
  if (record?.type === "event_msg" && item?.type === "item_completed") {
    const message = item.item;
    const role = LIVE_MESSAGE_TYPES.get(message?.type);
    if (!role || message.moderation?.moderated || message.phase === "analysis") return null;
    return {
      role,
      text: Array.isArray(message.content)
        ? message.content.filter((part) => /^(?:text|Text)$/.test(part?.type) && typeof part.text === "string")
          .map((part) => part.text).join("\n")
        : "",
      source: "item",
      phase: message.phase,
    };
  }

  if (record?.type === "response_item" && item?.type === "message" &&
      (item.role === "user" || item.role === "assistant") && item.phase !== "analysis") {
    const contentType = item.role === "user" ? "input_text" : "output_text";
    const text = Array.isArray(item.content)
      ? item.content.filter((part) => part?.type === contentType && typeof part.text === "string" &&
        (item.role !== "user" || !CONTEXT_PREFIX.test(part.text.trimStart())))
        .map((part) => part.text).join("\n")
      : "";
    return { role: item.role, text, source: "response", phase: item.phase };
  }

  const role = record?.type === "event_msg" && LEGACY_MESSAGE_TYPES.get(item?.type);
  if (role && typeof item.message === "string") return { role, text: item.message, source: "event" };
  return null;
}

async function readSavedChat(file, size) {
  const start = Math.max(0, size - TRANSCRIPT_TAIL_BYTES);
  const chunk = Buffer.alloc(size - start);
  const { bytesRead } = await file.read(chunk, 0, chunk.length, start);
  const lines = chunk.toString("utf8", 0, bytesRead).split("\n");
  if (start > 0) lines.shift();

  const activity = createActivity();
  const messages = [];
  for (const line of lines) {
    if (!/"(?:event_msg|response_item)"/.test(line)) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue; // The last log record can still be in flight.
    }
    const message = visibleMessage(record);
    activity.observe(record, message);
    const text = message?.text.trim();
    if (!text) continue;

    const previous = messages.at(-1);
    // Codex can save both a display item and a model message for one chat bubble.
    if (previous?.role === message.role && previous.text === text &&
        !previous.sources.has(message.source)) {
      previous.sources.add(message.source);
    } else {
      messages.push({ role: message.role, text, sources: new Set([message.source]) });
      if (messages.length > RECENT_MESSAGES) messages.shift();
    }
  }

  return {
    activity,
    messages: messages.map(({ role, text }) =>
      role === "assistant" ? { role, text, html: markdown.render(text) } : { role, text }),
  };
}

export function createSavedChatReader(path) {
  let cached;
  let signature;
  return async function readSavedChatState() {
    let file;
    try {
      file = await open(path, "r");
      const { size, mtimeMs, ino } = await file.stat();
      const current = [size, mtimeMs, ino].join(":");
      if (current !== signature) {
        cached = await readSavedChat(file, size);
        signature = current;
      }
      return {
        messages: cached.messages,
        activity: cached.activity.read(Date.now() - mtimeMs > STALE_AFTER_MS),
      };
    } catch (error) {
      if (error.code === "ENOENT") throw new CodexChatError("This chat is no longer in the local session folder.", 404);
      throw error;
    } finally {
      await file?.close();
    }
  };
}

export async function readQueueStatus(path, threadId) {
  let database;
  try {
    if (!(await stat(path)).isFile()) return null;
    database = new DatabaseSync(path, { readOnly: true });
    return { ...database.prepare(
      "SELECT COUNT(*) AS pending, MIN(created_at_ms) AS oldestAt FROM queued_items WHERE thread_id = ?",
    ).get(threadId) };
  } catch (error) {
    return error.code === "ENOENT" ? { pending: 0, oldestAt: null } : null;
  } finally {
    database?.close();
  }
}

export async function queueCodexMessage({ codexHome, threadId, prompt }) {
  const override = process.env.AGENT_HUB_CODEX_BIN;
  const executable = override || (process.platform === "win32" ? "codex.exe" : "codex");
  if (override && (!isAbsolute(override) ||
      (process.platform === "win32" && !/\.exe$/i.test(override)))) {
    throw new CodexChatError("AGENT_HUB_CODEX_BIN must point to an absolute Codex executable path.");
  }

  const env = { ...process.env, CODEX_HOME: codexHome };
  delete env.AGENT_HUB_ADMIN_TOKEN;
  try {
    await run(executable, ["queue", "--thread", threadId, "--message=" + prompt], {
      env,
      windowsHide: true,
      timeout: 30000,
      maxBuffer: 65536,
    });
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new CodexChatError("The Codex CLI was not found. Set AGENT_HUB_CODEX_BIN to its executable.");
    }
    throw new CodexChatError("Codex did not confirm the prompt was queued. Check the chat before retrying.");
  }
}
