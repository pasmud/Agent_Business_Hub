import { CodexChatError, CodexRpcError, openCodexConnection, withCodex } from "./codex-rpc.mjs";

const NOT_CONNECTED = "Use Codex Desktop for this control until the chat is loaded by the hub or a shared app server.";
const sharedOptions = { shared: true, timeout: 5000 };
const releaseIdleChat = { config: { thread_unload_delay_secs: 5 } };

function heldByAnotherApp(error) {
  return error instanceof CodexRpcError && error.method === "thread/resume" &&
    typeof error.detail === "string" && error.detail.includes("already has an active writer");
}

async function threadStatus(request, threadId) {
  const { thread } = await request("thread/read", { threadId, includeTurns: false });
  return thread?.status?.type;
}

function loaded(status) {
  return status === "active" || status === "idle";
}

export function createCodexRuntime(codexHome) {
  let background;

  async function backgroundOwner(threadId) {
    const connection = background;
    if (!connection?.available) return null;
    try {
      await connection.ready;
      return loaded(await threadStatus(connection.request, threadId)) ? connection : null;
    } catch {
      return null;
    }
  }

  async function backgroundConnection() {
    if (!background?.available) background = openCodexConnection(codexHome, { timeout: 30000 });
    const connection = background;
    try {
      await connection.ready;
      return connection;
    } catch (error) {
      if (background === connection) background = undefined;
      connection.close();
      throw error;
    }
  }

  async function resumeOn(request, threadId, dedicated) {
    const status = await threadStatus(request, threadId);
    if (status === "active" || (!dedicated && status === "idle")) return "ready";
    if (status !== "notLoaded" && status !== "idle") throw new Error("Codex did not report a resumable chat.");
    await request("thread/resume", {
      threadId,
      excludeTurns: true,
      // Once the queue drains, release idle chats promptly for Codex Desktop.
      ...(dedicated && status === "notLoaded" ? releaseIdleChat : {}),
    });
    if (dedicated) {
      await request("thread/unsubscribe", { threadId }).catch(() => {});
    }
    return "ready";
  }

  async function resumeQueued(threadId) {
    let sharedReady = false;
    try {
      const owner = await backgroundOwner(threadId);
      if (owner) return await resumeOn(owner.request, threadId, true);
      try {
        return await withCodex(codexHome, (request) => {
          sharedReady = true;
          return resumeOn(request, threadId, false);
        }, sharedOptions);
      } catch (error) {
        if (sharedReady) throw error;
      }

      const connection = await backgroundConnection();
      return await resumeOn(connection.request, threadId, true);
    } catch (error) {
      if (heldByAnotherApp(error)) return "owned";
      return "unavailable";
    }
  }

  async function queueInBackground(enqueue) {
    const connection = background;
    if (!connection?.available) return false;
    try {
      await connection.ready;
    } catch {
      return false;
    }
    // Queue through the runtime that can wake its own loaded chats immediately.
    await enqueue(connection.request);
    return true;
  }

  async function withOwner(threadId, run) {
    let ownsThread = false;
    try {
      const connection = await backgroundOwner(threadId);
      if (connection) {
        ownsThread = true;
        return await run(connection.request);
      }
      return await withCodex(codexHome, async (request) => {
        if (!loaded(await threadStatus(request, threadId))) throw new CodexChatError(NOT_CONNECTED, 409);
        ownsThread = true;
        return run(request);
      }, sharedOptions);
    } catch (error) {
      if (error instanceof CodexChatError) throw error;
      if (ownsThread) throw new CodexChatError("Codex couldn’t confirm this change. Check the chat before retrying.");
      throw new CodexChatError(NOT_CONNECTED, 409);
    }
  }

  async function withModelOwner(threadId, run) {
    try {
      return await withOwner(threadId, run);
    } catch (error) {
      if (error.message !== NOT_CONNECTED) throw error;
    }

    let connection;
    let resumed = false;
    try {
      connection = await backgroundConnection();
      const { request } = connection;
      const status = await threadStatus(request, threadId);
      if (!loaded(status)) {
        if (status !== "notLoaded") throw new Error("The chat could not be loaded.");
        await request("thread/resume", { threadId, excludeTurns: true, ...releaseIdleChat });
        resumed = true;
      }
      return await run(request);
    } catch (error) {
      if (heldByAnotherApp(error)) {
        throw new CodexChatError("Close this chat in Codex Desktop, then choose the model here.", 409);
      }
      if (error instanceof CodexChatError) throw error;
      throw new CodexChatError("Codex couldn’t apply the model to this chat. Try again when the chat is idle.");
    } finally {
      if (resumed) await connection.request("thread/unsubscribe", { threadId }).catch(() => {});
    }
  }

  return { resumeQueued, queueInBackground, withOwner, withModelOwner, close: () => background?.close() };
}
