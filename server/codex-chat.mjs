import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { open, stat } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import MarkdownIt from "markdown-it";
import { MAX_IMAGES } from "../public/chat-images.js";
import { MAX_IMAGE_DATA_LENGTH, previewImage } from "./chat-images.mjs";
import { createActivity } from "./codex-activity.mjs";
import { CodexChatError, codexProcess, withCodex } from "./codex-rpc.mjs";
import { STALE_AFTER_MS } from "./codex-sessions.mjs";

const run = promisify(execFile);
// A saved turn can contain both a display item and a model message with image data.
const TRANSCRIPT_TAIL_BYTES = 24 * 1024 * 1024;
const RECENT_MESSAGES = 40;
const CONTEXT_PREFIX = /^(?:<environment_context(?:>|[\s/])|<permissions instructions>|<collaboration_mode>|<skills_instructions>|<user_instructions>|<system-reminder(?:>|[\s/])|# AGENTS\.md instructions)/;
const LIVE_MESSAGE_TYPES = new Map([["UserMessage", "user"], ["AgentMessage", "assistant"]]);
const LEGACY_MESSAGE_TYPES = new Map([["user_message", "user"], ["agent_message", "assistant"]]);
const IMAGE_PART_TYPES = new Set(["image", "input_image", "local_image", "localImage"]);
const AUDIO_PART_TYPES = new Set(["audio", "input_audio", "local_audio", "localAudio"]);
const MEDIA_MARKER = /^(?:<(?:image|audio)(?: name=.*)?>|<\/(?:image|audio)>)$/;
const markdown = new MarkdownIt({ html: false, linkify: true });
markdown.validateLink = (url) => /^(?:https?:\/\/|mailto:)/i.test(url);
markdown.renderer.rules.image = (tokens, index) => markdown.utils.escapeHtml(tokens[index].content);
markdown.renderer.rules.link_open = (tokens, index, options, _env, renderer) => {
  tokens[index].attrSet("target", "_blank");
  tokens[index].attrSet("rel", "noopener noreferrer");
  return renderer.renderToken(tokens, index, options);
};

export { CodexChatError };

markdown.core.ruler.after("inline", "desk-task-checkboxes", (state) => {
  for (let index = 0; index < state.tokens.length - 2; index++) {
    if (state.tokens[index].type !== "list_item_open") continue;
    const paragraph = state.tokens[index + 1];
    const inline = state.tokens[index + 2];
    if (paragraph.type !== "paragraph_open" || inline.type !== "inline") continue;
    const first = inline.children?.[0];
    const task = first?.type === "text" && /^\[([ xX])\]\s+/.exec(first.content);
    if (!task) continue;
    state.tokens[index].attrJoin("class", "markdown-task-item");
    first.content = first.content.slice(task[0].length);
    const checkbox = new state.Token("desk_task_checkbox", "input", 0);
    checkbox.meta = { checked: task[1] !== " " };
    inline.children.unshift(checkbox);
  }
});
markdown.renderer.rules.desk_task_checkbox = (tokens, index) =>
  '<input class="markdown-task" type="checkbox" aria-label="Task" disabled' +
  (tokens[index].meta.checked ? " checked" : "") + ">";

function userMessageImages(content) {
  return content.filter((part) => IMAGE_PART_TYPES.has(part?.type))
    .slice(0, MAX_IMAGES).map((part) => previewImage(part.url ?? part.image_url));
}

function userMessageAudio(content) {
  return content.filter((part) => AUDIO_PART_TYPES.has(part?.type)).length;
}

function visibleMessage(record) {
  const item = record?.payload;
  if (record?.type === "event_msg" && item?.type === "item_completed") {
    const message = item.item;
    const role = LIVE_MESSAGE_TYPES.get(message?.type);
    if (!role || message.moderation?.moderated || message.phase === "analysis") return null;
    const content = Array.isArray(message.content) ? message.content : [];
    return {
      role,
      text: content.filter((part) => /^(?:text|Text)$/.test(part?.type) && typeof part.text === "string")
        .map((part) => part.text).join("\n"),
      images: role === "user" ? userMessageImages(content) : [],
      audioCount: role === "user" ? userMessageAudio(content) : 0,
      source: "item",
      phase: message.phase,
    };
  }

  if (record?.type === "response_item" && item?.type === "message" &&
      (item.role === "user" || item.role === "assistant") && item.phase !== "analysis") {
    const contentType = item.role === "user" ? "input_text" : "output_text";
    const content = Array.isArray(item.content) ? item.content : [];
    const images = item.role === "user" ? userMessageImages(content) : [];
    const audioCount = item.role === "user" ? userMessageAudio(content) : 0;
    const text = content.filter((part) => part?.type === contentType && typeof part.text === "string" &&
      (item.role !== "user" || !CONTEXT_PREFIX.test(part.text.trimStart())) &&
      ((!images.length && !audioCount) || !MEDIA_MARKER.test(part.text.trim()))).map((part) => part.text).join("\n");
    return { role: item.role, text, images, audioCount, source: "response", phase: item.phase };
  }

  const role = record?.type === "event_msg" && LEGACY_MESSAGE_TYPES.get(item?.type);
  if (role && typeof item.message === "string") return { role, text: item.message, images: [], audioCount: 0, source: "event" };
  return null;
}

function sameAttachments(left, right) {
  return !left.length || !right.length || (left.length === right.length &&
    left.every((image, index) => !image || !right[index] || image === right[index]));
}

async function readSavedChat(file, size) {
  const start = Math.max(0, size - TRANSCRIPT_TAIL_BYTES);
  const chunk = Buffer.alloc(size - start);
  const { bytesRead } = await file.read(chunk, 0, chunk.length, start);
  const firstLine = start > 0 ? chunk.subarray(0, bytesRead).indexOf(0x0a) + 1 : 0;
  const lines = start > 0 && firstLine === 0 ? [] : chunk.toString("utf8", firstLine, bytesRead).split("\n");

  const activity = createActivity();
  const messages = [];
  let offset = start + firstLine;
  for (const line of lines) {
    // Keep the same row identity as the transcript tail advances.
    const id = offset;
    offset += Buffer.byteLength(line) + 1;
    if (!/"(?:event_msg|response_item|turn_context)"/.test(line)) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue; // The last log record can still be in flight.
    }
    const message = visibleMessage(record);
    const text = message?.text.trim();
    if (!message || (!text && !message.images.length && !message.audioCount)) {
      activity.observe(record);
      continue;
    }
    const { role, images, audioCount, source } = message;
    const recordedAt = Date.parse(record.timestamp);
    const time = Number.isFinite(recordedAt) ? recordedAt : record.payload?.completed_at_ms;
    const sentAt = Number.isSafeInteger(time) && Math.abs(time) <= 8640000000000000 ? time : undefined;

    const previous = messages.at(-1);
    // Codex can save both a display item and a model message for one chat bubble.
    if (previous?.role === role && previous.text === text && !previous.sources.has(source) &&
        sameAttachments(previous.images, images)) {
      previous.sources.add(source);
      previous.sentAt ??= sentAt;
      previous.audioCount = Math.max(previous.audioCount, audioCount);
      if (images.length) previous.images = images.map((image, index) => image ?? previous.images[index] ?? null);
    } else {
      messages.push({ id, role, text, sentAt, images, audioCount, sources: new Set([source]) });
      if (messages.length > RECENT_MESSAGES) messages.shift();
    }
    activity.observe(record, message, messages.at(-1).id);
  }

  let previewBudget = MAX_IMAGE_DATA_LENGTH;
  const transcript = messages.reverse().map(({ id, role, text, sentAt, images, audioCount }) => {
    const message = { id, role, text, sentAt };
    if (role === "assistant") message.html = markdown.render(text);
    if (audioCount) message.audioCount = audioCount;
    if (images.length) message.images = images.map((image) => {
      if (!image || image.length > previewBudget) return null;
      previewBudget -= image.length;
      return image;
    });
    return message;
  }).reverse();
  return { activity, messages: transcript };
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

export async function queueCodexMessage({ codexHome, threadId, prompt, images = [], media = [] }, runtime) {
  const { executable, env } = codexProcess(codexHome);
  async function enqueue(request) {
    const input = [...images.map((url) => ({ type: "image", url })), ...media];
    if (prompt) input.unshift({ type: "text", text: prompt });
    const result = await request("thread/queue/add", { threadId, input, clientUserMessageId: randomUUID() });
    if (!result?.queuedSubmission?.id) throw new Error("Codex did not return a queued submission.");
  }

  try {
    if (await runtime?.queueInBackground?.(enqueue)) return;
    // Larger prompts go over stdio, within the limit of a single JSON-RPC request.
    if (images.length || media.length || prompt.length > 8_000) {
      await withCodex(codexHome, enqueue, { timeout: 30000 });
      return;
    }
    await run(executable, ["queue", "--thread", threadId, "--message=" + prompt], {
      env,
      windowsHide: true,
      timeout: 30000,
      maxBuffer: 65536,
    });
  } catch (error) {
    if (error instanceof CodexChatError) throw error;
    if (error.code === "ENOENT") {
      throw new CodexChatError("The Codex CLI was not found. Set AGENT_HUB_CODEX_BIN to its executable.");
    }
    throw new CodexChatError("Codex did not confirm the prompt was queued. Check the chat before retrying.");
  }
}
