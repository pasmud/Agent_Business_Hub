import { CodexChatError, CodexRpcError, openCodexConnection, withCodex } from "./codex-rpc.mjs";

const NOT_CONNECTED = "Use Codex Desktop for this control until the chat is loaded by the hub or a shared app server.";
const sharedOptions = { shared: true, timeout: 5000 };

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

  async function resumeOn(request, threadId, dedicated) {
    const status = await threadStatus(request, threadId);
    if (status === "active" || (!dedicated && status === "idle")) return "ready";
    if (status !== "notLoaded" && status !== "idle") throw new Error("Codex did not report a resumable chat.");
    await request("thread/resume", {
      threadId,
      excludeTurns: true,
      // Once the queue drains, release idle chats promptly for Codex Desktop.
      ...(dedicated && status === "notLoaded" ? { config: { thread_unload_delay_secs: 5 } } : {}),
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

      if (!background?.available) background = openCodexConnection(codexHome, { timeout: 30000 });
      const connection = background;
      try {
        await connection.ready;
      } catch (error) {
        if (background === connection) background = undefined;
        connection.close();
        throw error;
      }
      return await resumeOn(connection.request, threadId, true);
    } catch (error) {
      if (error instanceof CodexRpcError && error.method === "thread/resume" &&
          typeof error.detail === "string" && error.detail.includes("already has an active writer")) return "owned";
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

  return { resumeQueued, queueInBackground, withOwner, close: () => background?.close() };
}
