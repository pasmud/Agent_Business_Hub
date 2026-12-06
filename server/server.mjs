import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { createCodexSource } from "./codex-sessions.mjs";
import { CodexChatError, createSavedChatReader, queueCodexMessage, readQueueStatus } from "./codex-chat.mjs";
import { MAX_FILE_UPLOAD_LENGTH, prepareFilePrompt, readFileUploads } from "./chat-attachments.mjs";
import { MAX_PROMPT_JSON_BYTES, MAX_PROMPT_LENGTH, PROMPT_LIMIT_TEXT } from "../public/chat-limits.js";
import { validImageUpload } from "./chat-images.mjs";
import { createCodexControls } from "./codex-controls.mjs";
import { createCodexRuntime } from "./codex-runtime.mjs";
import { createLayoutStore, LayoutError } from "./layout.mjs";
import { createWorkspaceStore } from "./workspaces.mjs";
import { FILE_LIMIT_TEXT } from "../public/chat-attachments.js";
import { IMAGE_LIMIT_TEXT } from "../public/chat-images.js";

const ASSET_TYPES = new Map([
  ["js", "text/javascript; charset=utf-8"],
  ["css", "text/css; charset=utf-8"],
  ["woff2", "font/woff2"],
]);
const BUILT_ASSET = /^\/assets\/[a-z\d_-]+\.(js|css|woff2)$/i;
const MAX_BODY_BYTES = 32768;
const MAX_WORKSPACE_BODY_BYTES = 1024 * 1024;
const MAX_PROMPT_BODY_BYTES = MAX_BODY_BYTES + MAX_PROMPT_JSON_BYTES;
const MAX_CHAT_BODY_BYTES = MAX_PROMPT_BODY_BYTES + MAX_FILE_UPLOAD_LENGTH;
const LOCAL_ADDRESS = "127.0.0.1";
const CHAT_ROUTE = /^\/api\/chats\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})(?:\/(queue|controls))?$/i;
const FEED_INTERVAL_MS = 650;
const FEED_HEARTBEAT_MS = 10000;
const SESSION_COOKIE = "agent_hub_session";
const SESSION_SECONDS = 8 * 60 * 60;

function hash(value) {
  return createHash("sha256").update(value).digest();
}

function send(response, status, contentType, body) {
  response.writeHead(status, { "Content-Type": contentType });
  response.end(body);
}

function json(response, status, value) {
  send(response, status, "application/json; charset=utf-8", JSON.stringify(value));
}

async function readBody(request, limit = MAX_BODY_BYTES) {
  const contentType = (request.headers["content-type"] ?? "").split(";", 1)[0].trim();
  if (contentType !== "application/json") throw new LayoutError("Expected a JSON office change.", 415);
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > limit) {
      request.resume();
      throw new LayoutError("The office change is too large.", 413);
    }
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new LayoutError("The office change isn't valid JSON.");
  }
}

async function watchChats(response, readers) {
  const connection = new AbortController();
  const { signal } = connection;
  response.once("close", () => connection.abort());
  response.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8" });
  const previous = new Map();
  let lastWrite = 0;
  try {
    while (!signal.aborted) {
      const snapshots = await Promise.all(readers.map(async ({ id, read }) => {
        try {
          return { id, ...await read() };
        } catch (error) {
          if (id && error instanceof CodexChatError && error.status === 404) return { id, unavailable: true };
          throw error;
        }
      }));
      if (signal.aborted) break;
      for (const snapshot of snapshots) {
        const status = JSON.stringify([snapshot.activity, snapshot.queue, snapshot.unavailable]);
        const last = previous.get(snapshot.id);
        if (snapshot.messages === last?.messages && status === last?.status) continue;
        previous.set(snapshot.id, { messages: snapshot.messages, status });
        lastWrite = Date.now();
        if (!response.write(JSON.stringify(snapshot) + "\n")) await once(response, "drain", { signal });
      }
      if (Date.now() - lastWrite >= FEED_HEARTBEAT_MS) {
        lastWrite = Date.now();
        if (!response.write("{}\n")) await once(response, "drain", { signal });
      }
      await delay(FEED_INTERVAL_MS, undefined, { signal });
    }
  } catch (error) {
    if (!signal.aborted) {
      console.error("Desk activity feed ended", error.code ?? error.name);
      response.end();
    }
  }
}

export function createHub({
  codexHome = process.env.CODEX_HOME || join(homedir(), ".codex"),
  queueHome = process.env.CODEX_SQLITE_HOME || codexHome,
  dataDir = process.env.AGENT_HUB_DATA_DIR || join(homedir(), ".agent-business-hub"),
  adminToken = process.env.AGENT_HUB_ADMIN_TOKEN || randomBytes(18).toString("base64url"),
  codexRuntime = createCodexRuntime(codexHome),
  queueMessage = (submission) => queueCodexMessage(submission, codexRuntime),
  codexControls = createCodexControls(codexHome, codexRuntime),
} = {}) {
  const codex = createCodexSource(codexHome, { sqliteHome: queueHome });
  const layout = createLayoutStore(join(dataDir, "layout.json"));
  const workspaces = createWorkspaceStore(join(dataDir, "workspaces.json"));
  const proof = hash(adminToken);
  const sessionKey = randomBytes(32);
  const queueing = new Set();
  const resuming = new Set();
  const dispatch = new Map();
  const queuePath = join(queueHome, "queue_1.sqlite");

  function resumeQueued(threadId) {
    if (resuming.has(threadId)) return;
    resuming.add(threadId);
    dispatch.set(threadId, "starting");
    void (async () => {
      const queue = await readQueueStatus(queuePath, threadId);
      if (queue?.pending === 0) {
        dispatch.delete(threadId);
        return;
      }
      dispatch.set(threadId, await codexRuntime.resumeQueued(threadId));
    })().catch(() => dispatch.set(threadId, "unavailable")).finally(() => resuming.delete(threadId));
  }

  async function queueState(threadId) {
    const queue = await readQueueStatus(queuePath, threadId);
    if (queue?.pending === 0 && !resuming.has(threadId)) dispatch.delete(threadId);
    if (!queue?.pending || !dispatch.has(threadId)) return queue;
    return { ...queue, dispatch: dispatch.get(threadId) };
  }

  function reader(threadId, session) {
    const readSaved = createSavedChatReader(session.path);
    return async () => {
      const [saved, queue] = await Promise.all([readSaved(), queueState(threadId)]);
      return { ...saved, queue };
    };
  }

  function signSession(value) {
    return createHmac("sha256", sessionKey).update(value).digest("base64url");
  }

  function hasSession(request) {
    const cookie = request.headers.cookie?.match(/(?:^|;\s*)agent_hub_session=(\d{1,16}\.[a-f0-9]{32})\.([\w-]{43})(?:;|$)/);
    if (!cookie || Number(cookie[1].split(".", 1)[0]) <= Date.now()) return false;
    return timingSafeEqual(hash(cookie[2]), hash(signSession(cookie[1])));
  }

  function startSession(request, response) {
    const value = (Date.now() + SESSION_SECONDS * 1000) + "." + randomBytes(16).toString("hex");
    const secure = request.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
    response.setHeader("Set-Cookie", SESSION_COOKIE + "=" + value + "." + signSession(value) +
      "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" + SESSION_SECONDS + secure);
  }

  function requireAdmin(request, origin, codeOnly = false) {
    if (request.method === "POST" && request.headers.origin !== origin) {
      throw new LayoutError("Open the office directly to use its controls.", 403);
    }
    if (!codeOnly && hasSession(request)) return;
    const authorization = request.headers.authorization ?? "";
    if (!authorization.startsWith("Bearer ") || !timingSafeEqual(proof, hash(authorization.slice(7)))) {
      throw new LayoutError("Enter the admin code shown when the hub started.", 401);
    }
  }

  const server = createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
      "font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-src 'self'; frame-ancestors 'none'");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    response.setHeader("Referrer-Policy", "no-referrer");

    const port = server.address().port;
    const host = request.headers.host;
    if (host !== LOCAL_ADDRESS + ":" + port && host !== "localhost:" + port) {
      return json(response, 421, { error: "Open the hub using its local address." });
    }

    try {
      const origin = "http://" + host;
      const url = new URL(request.url, origin);
      const path = url.pathname;
      const asset = BUILT_ASSET.exec(path);
      if (request.method === "GET" && path === "/diagram/frame") {
        response.setHeader("Content-Security-Policy",
          "default-src 'none'; script-src " + origin + "/diagram/runtime.js; style-src 'unsafe-inline'; " +
          "img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors " + origin + "; sandbox allow-scripts");
        response.setHeader("Permissions-Policy", "microphone=(), camera=(), geolocation=()");
        return send(response, 200, "text/html; charset=utf-8",
          '<!doctype html><meta charset="utf-8"><title>Diagram renderer</title><script src="/diagram/runtime.js" defer></script>');
      }
      if (request.method === "GET" && path === "/diagram/runtime.js") {
        const body = await readFile(new URL("../dist/diagram/runtime.js", import.meta.url)).catch((error) => {
          if (error.code === "ENOENT") return null;
          throw error;
        });
        if (!body) return json(response, 404, { error: "The diagram renderer has not been built." });
        response.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
        return send(response, 200, ASSET_TYPES.get("js"), body);
      }
      if (request.method === "GET" && (path === "/" || asset)) {
        const file = asset ? path.slice(1) : "index.html";
        const contentType = asset ? ASSET_TYPES.get(asset[1].toLowerCase()) : "text/html; charset=utf-8";
        const body = await readFile(new URL("../dist/" + file, import.meta.url)).catch((error) => {
          if (error.code === "ENOENT") return null;
          throw error;
        });
        if (!body) return json(response, asset ? 404 : 503, {
          error: asset ? "This office asset is unavailable." : "Build the office with npm run build, or launch it with npm start.",
        });
        return send(response, 200, contentType, body);
      }

      if (path === "/api/admin" && ["GET", "POST"].includes(request.method)) {
        const signingIn = request.method === "POST";
        requireAdmin(request, origin, signingIn);
        if (signingIn) startSession(request, response);
        return json(response, 200, { admin: true });
      }

      if (request.method === "GET" && path === "/api/office") {
        requireAdmin(request, origin);
        const [source, savedLayout] = await Promise.all([codex.list(), layout.read()]);
        return json(response, 200, { ...source, layout: savedLayout });
      }

      if (path === "/api/workspaces" && ["GET", "POST"].includes(request.method)) {
        requireAdmin(request, origin);
        if (request.method === "GET") return json(response, 200, await workspaces.read());
        const { revision, workspaces: layouts } = await readBody(request, MAX_WORKSPACE_BODY_BYTES);
        return json(response, 200, await workspaces.save(revision, layouts));
      }

      if (request.method === "POST" && path === "/api/layout") {
        requireAdmin(request, origin);
        const { revision, action } = await readBody(request);
        const { projects } = await codex.list();
        return json(response, 200, { layout: await layout.change(revision, action, projects) });
      }

      if (request.method === "GET" && path === "/api/chats/watch") {
        requireAdmin(request, origin);
        const ids = [...new Set((url.searchParams.get("ids") ?? "").toLowerCase().split(","))];
        if (ids.some((id) => id.length !== 36 || !CHAT_ROUTE.test("/api/chats/" + id))) {
          throw new CodexChatError("Choose valid chats to watch.", 400);
        }
        const readers = await Promise.all(ids.map(async (id) => {
          const session = await codex.findSession(id);
          return { id, read: session ? reader(id, session) : async () => ({ unavailable: true }) };
        }));
        if (!response.destroyed) return await watchChats(response, readers);
        return;
      }

      const chatRoute = CHAT_ROUTE.exec(path);
      if (chatRoute && (request.method === "GET" || request.method === "POST")) {
        requireAdmin(request, origin);
        const threadId = chatRoute[1].toLowerCase();
        const session = await codex.findSession(threadId);
        if (!session) throw new CodexChatError("This chat is no longer in the local session folder.", 404);
        const action = chatRoute[2];

        if (action === "controls") {
          if (request.method === "GET") return json(response, 200, await codexControls.readControls(threadId));
          const body = await readBody(request);
          if (body.type === "model") return json(response, 200, await codexControls.setModel(threadId, body.model));
          if (body.type === "interrupt") {
            const { activity } = await createSavedChatReader(session.path)();
            if (!activity.turnId || activity.turnId !== body.turnId) {
              throw new CodexChatError("The active turn changed before it could be stopped.", 409);
            }
            return json(response, 200, await codexControls.interrupt(threadId, activity.turnId));
          }
          throw new CodexChatError("Choose a supported chat control.", 400);
        }
        if (action === "queue") {
          if (request.method === "GET") return json(response, 200, await codexControls.listQueue(threadId, url.searchParams.get("cursor")));
          const body = await readBody(request, MAX_PROMPT_BODY_BYTES);
          if (body.type === "resume") {
            resumeQueued(threadId);
            return json(response, 202, { status: "starting" });
          }
          if (body.type === "cancel") return json(response, 200, await codexControls.cancelQueued(threadId, body.id));
          if (body.type === "edit" && typeof body.prompt === "string" &&
              body.prompt.trim().length <= MAX_PROMPT_LENGTH && !body.prompt.includes("\0")) {
            return json(response, 200, await codexControls.updateQueued(threadId, body.id, body.prompt.trim()));
          }
          throw new CodexChatError(PROMPT_LIMIT_TEXT, 400);
        }

        if (request.method === "GET") {
          const read = reader(threadId, session);
          if (url.searchParams.get("watch") === "1") return await watchChats(response, [{ read }]);
          return json(response, 200, await read());
        }

        const body = await readBody(request, MAX_CHAT_BODY_BYTES);
        const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
        const images = body.images === undefined ? [] : body.images;
        if (!validImageUpload(images)) throw new CodexChatError(IMAGE_LIMIT_TEXT, 400);
        const files = readFileUploads(body.files === undefined ? [] : body.files, images);
        if (!files) throw new CodexChatError("Check the attachment types and sizes. " + FILE_LIMIT_TEXT, 400);
        if (!prompt && !images.length && !files.length) throw new CodexChatError("Write a message or attach a file.", 400);
        if (prompt.length > MAX_PROMPT_LENGTH || prompt.includes("\0")) {
          throw new CodexChatError(PROMPT_LIMIT_TEXT, 400);
        }
        if (queueing.has(threadId)) throw new CodexChatError("A prompt is still being queued for this chat.", 409);

        queueing.add(threadId);
        try {
          const submission = { codexHome, threadId, prompt };
          if (images.length) submission.images = images;
          if (files.length) {
            const prepared = await prepareFilePrompt(dataDir, prompt, files);
            submission.prompt = prepared.prompt;
            if (prepared.media.length) submission.media = prepared.media;
          }
          await queueMessage(submission);
          resumeQueued(threadId);
        } finally {
          queueing.delete(threadId);
        }
        return json(response, 202, { status: "queued" });
      }

      return json(response, 404, { error: "That page isn't part of the office." });
    } catch (error) {
      if (error instanceof LayoutError || error instanceof CodexChatError) {
        return json(response, error.status, { error: error.message });
      }
      console.error("Office request failed", error.code ?? error.name);
      return json(response, 500, { error: "The office couldn't read its local data. Check the server console." });
    }
  });

  server.on("close", () => codexRuntime.close?.());
  return { server, adminToken };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.AGENT_HUB_PORT ?? 4317);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("AGENT_HUB_PORT must be a number between 0 and 65535.");
  }
  const { server, adminToken } = createHub();
  server.listen(port, LOCAL_ADDRESS, () => {
    console.log("Agent Business Hub is open at http://" + LOCAL_ADDRESS + ":" + server.address().port);
    if (process.env.AGENT_HUB_ADMIN_TOKEN) console.log("Admin access uses AGENT_HUB_ADMIN_TOKEN.");
    else console.log("Admin code: " + adminToken);
  });
}
