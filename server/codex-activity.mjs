import { chatSettings } from "./codex-chat-settings.mjs";

const TURN_START = new Set(["task_started", "turn_started"]);
const TURN_END = new Set(["task_complete", "turn_completed"]);
const TOOL_ITEMS = new Map([
  ["CommandExecution", "command"], ["FileChange", "edit"], ["McpToolCall", "tool"],
  ["WebSearch", "tool"], ["ImageView", "tool"], ["SubAgentActivity", "tool"],
]);
const TOOL_REQUESTS = new Map([
  ["exec_command", "command"], ["apply_patch", "edit"], ["request_user_input", "input"],
]);
const CALL_START = new Set(["function_call", "custom_tool_call"]);
const CALL_END = new Set(["function_call_output", "custom_tool_call_output"]);
const EVENTS_LIMIT = 5;

export function replyCompletionTime(record, hasFinalAnswer) {
  if (record?.type !== "event_msg" || !TURN_END.has(record.payload?.type) ||
      (!hasFinalAnswer && !record.payload.last_agent_message)) return 0;
  return Date.parse(record.timestamp) || 0;
}

export function createActivity() {
  const calls = new Map();
  const events = [];
  let state = "ready";
  let turnId;
  let active = false;
  let finalSaved = false;
  let latestReply;
  let completedReply;
  let settings;

  function note(kind, at) {
    events.push({ kind, at });
    if (events.length > EVENTS_LIMIT) events.shift();
  }

  function start(id, kind, at) {
    if (typeof id !== "string" || calls.has(id)) return;
    calls.set(id, kind);
    note(kind, at);
  }

  function finish(id, kind, at, failed = false) {
    calls.delete(id);
    if (kind) note(kind === "input" ? "inputReceived" : kind + (failed ? "Failed" : "Done"), at);
  }

  function observe(record, message, messageId) {
    const { type, payload } = record;
    const kind = payload?.type;
    const time = Date.parse(record.timestamp);
    const at = Number.isFinite(time) ? time : null;
    const recorded = type === "turn_context"
      ? chatSettings(payload?.model, payload?.effort ?? payload?.collaboration_mode?.settings?.reasoning_effort)
      : type === "event_msg" && kind === "thread_settings_applied"
        ? chatSettings(payload.thread_settings?.model, payload.thread_settings?.reasoning_effort ?? payload.thread_settings?.effort)
        : undefined;
    if (recorded) {
      const modelChanged = recorded.model && recorded.model !== settings?.model;
      settings = { ...(modelChanged ? {} : settings), ...recorded };
    }

    if (type === "event_msg" && TURN_START.has(kind)) {
      active = true;
      state = "thinking";
      turnId = payload.turn_id;
      finalSaved = false;
      latestReply = undefined;
      calls.clear();
      events.length = 0;
      note("started", at);
      return;
    }
    if (type === "event_msg" && turnId && payload?.turn_id && payload.turn_id !== turnId) return;
    if (type === "event_msg" && (TURN_END.has(kind) || kind === "turn_aborted")) {
      const completedAt = replyCompletionTime(record, latestReply?.phase === "final_answer");
      if (completedAt > (completedReply?.completedAt ?? 0)) {
        const text = typeof payload.last_agent_message === "string" ? payload.last_agent_message.trim() : undefined;
        const messageId = latestReply?.phase === "final_answer" || latestReply?.text === text ? latestReply?.id : undefined;
        completedReply = { completedAt, messageId };
      }
      latestReply = undefined;
      active = false;
      calls.clear();
      state = kind === "turn_aborted" ? "interrupted" : finalSaved ? "reply" : "complete";
      if (events.at(-1)?.kind !== state) note(state, at);
      return;
    }
    // Keep the completed bubble's identity even when the transcript tail starts mid-turn.
    if (message?.role === "user") latestReply = undefined;
    if (message?.role === "assistant" &&
        (message.phase === "final_answer" || latestReply?.phase !== "final_answer")) {
      latestReply = { id: messageId, phase: message.phase, text: message.text.trim() };
    }
    if (!active) return;

    if (type === "response_item" && CALL_START.has(kind)) {
      start(payload.call_id, TOOL_REQUESTS.get(payload.name) ?? "tool", at);
    } else if (type === "response_item" && CALL_END.has(kind)) {
      finish(payload.call_id, calls.get(payload.call_id), at);
    } else if (type === "event_msg" && ["item_started", "item_completed"].includes(kind)) {
      const item = payload.item;
      const tool = TOOL_ITEMS.get(item?.type);
      if (tool && kind === "item_started") start(item.id, tool, at);
      if (tool && kind === "item_completed") finish(item.id, tool, at, item.status === "failed");
    }

    if (message?.role === "assistant" && message.text.trim() && message.phase === "final_answer" && !finalSaved) {
      finalSaved = true;
      calls.clear();
      note("reply", at);
    }
  }

  function read(stale) {
    const current = active ? stale ? "unknown" : finalSaved ? "reply" : [...calls.values()].at(-1) ?? state : state;
    return {
      state: current, events: [...events],
      ...settings,
      ...(completedReply ? { completedReply } : {}),
      ...(active && !stale && turnId ? { turnId } : {}),
    };
  }

  return { observe, read };
}
