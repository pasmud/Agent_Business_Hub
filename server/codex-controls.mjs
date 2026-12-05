import { splitLocalAttachments } from "../public/chat-attachments.js";
import { CodexChatError, withCodex } from "./codex-rpc.mjs";

const MAX_QUEUE_PAGE = 10;
const NOT_CONNECTED = "Use Codex Desktop for this control until the chat is available on the shared app server.";

function validString(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 160 && !value.includes("\0");
}

function plainQueueItem({ id, input }) {
  const content = Array.isArray(input) ? input : [];
  const fullText = content.filter(({ type }) => type === "text").map(({ text }) => text).join("\n");
  const { text, files, block } = splitLocalAttachments(fullText);
  return { id, text, files, block, mediaCount: content.filter(({ type }) => type !== "text").length };
}

export function createCodexControls(codexHome) {
  async function withOwner(threadId, run) {
    let connected = false;
    try {
      return await withCodex(codexHome, async (request) => {
        let cursor;
        let ownsThread = false;
        do {
          const loaded = await request("thread/loaded/list", { limit: 100, cursor });
          ownsThread = loaded?.data?.includes(threadId);
          cursor = loaded?.nextCursor;
        } while (!ownsThread && cursor);
        if (!ownsThread) throw new CodexChatError(NOT_CONNECTED, 409);
        connected = true;
        return run(request);
      }, { shared: true, timeout: 3500 });
    } catch (error) {
      if (error instanceof CodexChatError) throw error;
      if (connected) throw new CodexChatError("Codex couldn’t confirm this change. Check the chat before retrying.");
      throw new CodexChatError(NOT_CONNECTED, 409);
    }
  }

  async function modelsFor(request) {
    const models = new Map();
    let cursor;
    do {
      const page = await request("model/list", { includeHidden: false, limit: 100, cursor });
      for (const { model, displayName, hidden } of page?.data ?? []) {
        if (!hidden && validString(model)) models.set(model, { id: model, name: displayName || model });
      }
      cursor = page?.nextCursor;
    } while (cursor);
    return [...models.values()];
  }

  async function readControls(threadId) {
    try {
      return { connected: true, models: await withOwner(threadId, modelsFor) };
    } catch (error) {
      return error.status === 409 ? { connected: false, models: [], message: NOT_CONNECTED }
        : { connected: true, models: [], message: "Codex’s model catalog is temporarily unavailable." };
    }
  }

  async function setModel(threadId, model) {
    if (!validString(model)) throw new CodexChatError("Choose a model for this chat.", 400);
    return withOwner(threadId, async (request) => {
      if (!(await modelsFor(request)).some(({ id }) => id === model)) {
        throw new CodexChatError("This model isn’t available for this chat.", 400);
      }
      await request("thread/settings/update", { threadId, model });
      return { model };
    });
  }

  async function interrupt(threadId, turnId) {
    if (!validString(turnId)) throw new CodexChatError("This chat has no active turn.", 409);
    return withOwner(threadId, async (request) => {
      await request("turn/interrupt", { threadId, turnId });
      return { status: "interrupted" };
    });
  }

  async function withQueue(run) {
    try {
      return await withCodex(codexHome, run);
    } catch (error) {
      if (error instanceof CodexChatError) throw error;
      throw new CodexChatError("Codex couldn’t confirm the queue change. Check the queue before retrying.");
    }
  }

  function listQueue(threadId, cursor) {
    if (cursor !== null && cursor !== undefined && !validString(cursor)) {
      throw new CodexChatError("The queue page is no longer available.", 400);
    }
    return withQueue(async (request) => {
      const { data = [], nextCursor } = await request("thread/queue/list", { threadId, limit: MAX_QUEUE_PAGE, cursor });
      return { items: data.map((item) => {
        const { block, ...visible } = plainQueueItem(item);
        return visible;
      }), nextCursor: nextCursor ?? null };
    });
  }

  function cancelQueued(threadId, id) {
    if (!validString(id)) throw new CodexChatError("Choose a queued prompt to withdraw.", 400);
    return withQueue(async (request) => {
      const result = await request("thread/queue/delete", { threadId, queuedSubmissionId: id });
      if (!result?.deleted) throw new CodexChatError("Codex already picked up this prompt.", 409);
      return { status: "withdrawn" };
    });
  }

  function updateQueued(threadId, id, prompt) {
    if (!validString(id)) throw new CodexChatError("Choose a queued prompt to edit.", 400);
    return withQueue(async (request) => {
      let item, cursor;
      do {
        const { data = [], nextCursor } = await request("thread/queue/list", { threadId, limit: MAX_QUEUE_PAGE, cursor });
        item = data.find((row) => row.id === id);
        cursor = nextCursor;
      } while (!item && cursor);
      if (!item) throw new CodexChatError("Codex already picked up this prompt.", 409);
      const input = item.input.filter(({ type }) => type !== "text");
      const { block } = plainQueueItem(item);
      const text = [prompt, block].filter(Boolean).join("\n\n");
      if (text) input.unshift({ type: "text", text });
      if (!input.length) throw new CodexChatError("Write a message for this queued prompt.", 400);
      const result = await request("thread/queue/update", { threadId, queuedSubmissionId: id, input });
      if (result?.queuedSubmission?.id !== id) throw new Error("Codex did not return the edited prompt.");
      return { status: "updated" };
    });
  }

  return { readControls, setModel, interrupt, listQueue, cancelQueued, updateQueued };
}
