import { spawn } from "node:child_process";
import { isAbsolute } from "node:path";
import { createInterface } from "node:readline";

export class CodexChatError extends Error {
  constructor(message, status = 503) {
    super(message);
    this.status = status;
  }
}

export class CodexRpcError extends Error {
  constructor(method, error) {
    super("Codex rejected " + method + ".");
    this.method = method;
    this.detail = error.message;
  }
}

export function codexProcess(codexHome) {
  const override = process.env.AGENT_HUB_CODEX_BIN;
  if (override && (!isAbsolute(override) ||
      (process.platform === "win32" && !/\.exe$/i.test(override)))) {
    throw new CodexChatError("AGENT_HUB_CODEX_BIN must point to an absolute Codex executable path.");
  }
  const env = { ...process.env, CODEX_HOME: codexHome };
  delete env.AGENT_HUB_ADMIN_TOKEN;
  return { executable: override || (process.platform === "win32" ? "codex.exe" : "codex"), env };
}

export function openCodexConnection(codexHome, { shared = false, timeout = 12000 } = {}) {
  const { executable, env } = codexProcess(codexHome);
  const args = shared ? ["app-server", "proxy"] : ["app-server", "--listen", "stdio://"];
  const child = spawn(executable, args, { env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  const replies = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const pending = new Map();
  let nextId = 0;
  let disconnected;
  let closing = false;
  const fail = (error) => {
    disconnected ??= error;
    for (const { reject, deadline } of pending.values()) {
      clearTimeout(deadline);
      reject(disconnected);
    }
    pending.clear();
  };
  child.once("error", fail);
  child.stdin.on("error", fail);
  child.once("close", () => fail(new Error("Codex app server connection closed.")));
  replies.on("error", fail);
  replies.on("line", (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (typeof message?.method === "string" && Object.hasOwn(message, "id")) {
      // This connection can resume and observe a thread. Interactive approvals need a Codex client.
      send({ id: message.id, error: { code: -32601, message: "Interactive requests require a Codex client." } });
      return;
    }
    const request = pending.get(message?.id);
    if (!request) return;
    pending.delete(message.id);
    clearTimeout(request.deadline);
    if (message.error) request.reject(new CodexRpcError(request.method, message.error));
    else request.resolve(message.result);
  });
  const send = (message) => child.stdin.write(JSON.stringify(message) + "\n");
  const request = (method, params) => new Promise((resolve, reject) => {
    if (disconnected) return reject(disconnected);
    const id = ++nextId;
    const deadline = setTimeout(() => {
      pending.delete(id);
      reject(new Error("Codex app server timed out."));
    }, timeout);
    pending.set(id, { resolve, reject, method, deadline });
    send({ id, method, params });
  });

  const ready = request("initialize", {
    clientInfo: { name: "agent_business_hub", version: "0.1.0" },
    capabilities: { experimentalApi: true },
  }).then(() => send({ method: "initialized" }));

  function close() {
    if (closing) return;
    closing = true;
    fail(new Error("Codex app server connection closed."));
    replies.close();
    child.stdin.end();
    const stop = setTimeout(() => child.kill(), 1000);
    stop.unref();
    child.once("close", () => clearTimeout(stop));
  }

  return { request, ready, close, get available() { return !disconnected; } };
}

export async function withCodex(codexHome, run, options) {
  const connection = openCodexConnection(codexHome, options);
  const deadline = setTimeout(connection.close, options?.timeout ?? 12000);
  try {
    await connection.ready;
    return await run(connection.request);
  } finally {
    clearTimeout(deadline);
    connection.close();
  }
}
