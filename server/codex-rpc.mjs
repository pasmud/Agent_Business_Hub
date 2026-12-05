import { spawn } from "node:child_process";
import { isAbsolute } from "node:path";
import { createInterface } from "node:readline";

export class CodexChatError extends Error {
  constructor(message, status = 503) {
    super(message);
    this.status = status;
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

export async function withCodex(codexHome, run, { shared = false, timeout = 12000 } = {}) {
  const { executable, env } = codexProcess(codexHome);
  const args = shared ? ["app-server", "proxy"] : ["app-server", "--listen", "stdio://"];
  const child = spawn(executable, args, { env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  const replies = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const pending = new Map();
  let nextId = 0;
  let disconnected;
  const fail = (error) => {
    disconnected ??= error;
    for (const { reject } of pending.values()) reject(disconnected);
    pending.clear();
  };
  child.once("error", fail);
  child.stdin.on("error", fail);
  child.once("close", () => fail(new Error("Codex app server connection closed.")));
  replies.on("error", fail);
  replies.on("line", (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    const request = pending.get(message?.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(new Error("Codex rejected " + request.method + "."));
    else request.resolve(message.result);
  });
  const send = (message) => child.stdin.write(JSON.stringify(message) + "\n");
  const request = (method, params) => new Promise((resolve, reject) => {
    if (disconnected) return reject(disconnected);
    const id = ++nextId;
    pending.set(id, { resolve, reject, method });
    send({ id, method, params });
  });
  const deadline = setTimeout(() => fail(new Error("Codex app server timed out.")), timeout);
  try {
    await request("initialize", {
      clientInfo: { name: "agent_business_hub", version: "0.1.0" },
      capabilities: { experimentalApi: true },
    });
    send({ method: "initialized" });
    return await run(request);
  } finally {
    clearTimeout(deadline);
    replies.close();
    child.stdin.end();
    const stop = setTimeout(() => child.kill(), 1000);
    stop.unref();
    child.once("close", () => clearTimeout(stop));
  }
}
