import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createCodexSource } from "../server/codex-sessions.mjs";
import { createSavedChatReader } from "../server/codex-chat.mjs";
import { createHub } from "../server/server.mjs";
import { MAX_PROMPT_LENGTH } from "../public/chat-limits.js";

async function fixtureDirectory(t) {
  const parent = resolve(tmpdir());
  const directory = await mkdtemp(join(parent, "agent-business-hub-test-"));
  t.after(async () => {
    if (dirname(directory) === parent && basename(directory).startsWith("agent-business-hub-test-")) {
      await rm(directory, { recursive: true, force: true });
    }
  });
  return directory;
}

async function writeChat(codexHome, cwd, { event, id = randomUUID(), ...metadata } = {}) {
  const directory = join(codexHome, "sessions", "2026", "12", "05");
  await mkdir(directory, { recursive: true });
  const file = join(directory, "rollout-fixture-" + id + ".jsonl");
  const records = [{ type: "session_meta", payload: { id, cwd, ...metadata } }];
  if (event) records.push({ type: "event_msg", payload: { type: event } });
  await writeFile(file, records.map((record) => JSON.stringify(record)).join("\n") + "\n");
  return { id, file };
}

test("groups recorded workspaces and Git worktrees without importing child agents", async (t) => {
  const root = await fixtureDirectory(t);
  const codexHome = join(root, "codex");
  const project = join(root, "example");
  const worktree = join(root, "worktree");
  const gitdir = join(project, ".git", "worktrees", "preview");
  const nested = join(project, "web");
  await mkdir(gitdir, { recursive: true });
  await mkdir(join(nested, ".git"), { recursive: true });
  await mkdir(worktree);
  await writeFile(join(gitdir, "commondir"), "../..\n");
  await writeFile(join(worktree, ".git"), "gitdir: " + gitdir + "\n");

  const first = await writeChat(codexHome, nested, {
    event: "task_started", runtime_workspace_roots: [project],
  });
  const second = await writeChat(codexHome, worktree, { event: "task_complete" });
  await writeChat(codexHome, project, { parent_thread_id: first.id });
  await writeFile(join(codexHome, "session_index.jsonl"), [
    JSON.stringify({ id: first.id, thread_name: "Build the release screen", updated_at: "2026-12-05T11:00:00Z" }),
    JSON.stringify({ id: first.id, thread_name: "Old title", updated_at: "2026-12-05T10:00:00Z" }),
    '{"partial":',
  ].join("\n"));

  const { list: read } = createCodexSource(codexHome, { cacheMs: 0 });
  const result = await read();
  assert.equal(result.available, true);
  assert.equal(result.projects.length, 1);
  const [room] = result.projects;
  assert.equal(room.path, project);
  assert.equal(room.chats.length, 2);
  assert.equal(room.chats.find((chat) => chat.id === first.id).title, "Build the release screen");
  assert.equal(room.chats.find((chat) => chat.id === first.id).status, "working");
  assert.equal(room.chats.find((chat) => chat.id === second.id).status, "idle");

  const old = new Date(Date.now() - 60 * 60 * 1000);
  await utimes(first.file, old, old);
  const stale = await read();
  assert.equal(stale.projects[0].chats.find((chat) => chat.id === first.id).status, "unknown");
});

test("discovers long-running chats when the start event is outside the latest rollout chunk", async (t) => {
  const root = await fixtureDirectory(t);
  const codexHome = join(root, "codex");
  const chat = await writeChat(codexHome, join(root, "project"), { event: "task_complete" });
  const runningSource = createCodexSource(codexHome, { cacheMs: 0 });
  const state = async (source) => (await source.list()).projects[0].chats[0].status;
  assert.equal(await state(runningSource), "idle");

  const started = { type: "event_msg", payload: { type: "task_started" } };
  const largeOutput = { type: "response_item", payload: { type: "function_call_output", output: "x".repeat(600 * 1024) } };
  await appendFile(chat.file, [started, largeOutput].map((record) => JSON.stringify(record)).join("\n") + "\n");
  assert.equal(await state(runningSource), "working");
  const restartedSource = createCodexSource(codexHome, { cacheMs: 0 });
  assert.equal(await state(restartedSource), "working");

  const finished = { type: "event_msg", payload: { type: "task_complete" } };
  await appendFile(chat.file, JSON.stringify(finished) + "\n");
  assert.equal(await state(restartedSource), "idle");
});

test("refreshes each chat's stored settings without a new turn", async (t) => {
  const root = await fixtureDirectory(t);
  const codexHome = join(root, "codex");
  const sqliteHome = join(root, "sqlite");
  const project = join(root, "project");
  const first = await writeChat(codexHome, project);
  const second = await writeChat(codexHome, project);
  const third = await writeChat(codexHome, project);
  await mkdir(sqliteHome);
  const path = join(sqliteHome, "state_5.sqlite");
  const database = new DatabaseSync(path);
  try {
    database.exec("CREATE TABLE threads (id TEXT PRIMARY KEY, model TEXT, reasoning_effort TEXT)");
    const insert = database.prepare("INSERT INTO threads VALUES (?, ?, ?)");
    insert.run(first.id, "model-one", "ultra");
    insert.run(second.id, "model-two", "none");
    insert.run(randomUUID(), "unrelated-model", "high");
  } finally {
    database.close();
  }

  const source = createCodexSource(codexHome, { sqliteHome, cacheMs: 0 });
  const settings = async () => new Map((await source.list()).projects[0].chats.map((chat) => [chat.id, chat.settings]));
  assert.deepEqual(await settings(), new Map([
    [first.id, { model: "model-one", reasoningEffort: "ultra" }],
    [second.id, { model: "model-two", reasoningEffort: "none" }],
    [third.id, undefined],
  ]));

  const writer = new DatabaseSync(path);
  try {
    writer.prepare("UPDATE threads SET model = ?, reasoning_effort = ? WHERE id = ?").run("model-two", "high", first.id);
  } finally {
    writer.close();
  }
  assert.deepEqual((await settings()).get(first.id), { model: "model-two", reasoningEffort: "high" });
});

test("an unavailable Codex session folder leaves an empty office", async (t) => {
  const root = await fixtureDirectory(t);
  assert.deepEqual(await createCodexSource(join(root, "missing")).list(), { available: false, projects: [] });
});

test("one sign-in authorizes the office and its chats with a browser session", async (t) => {
  const root = await fixtureDirectory(t);
  const codexHome = join(root, "codex");
  const chat = await writeChat(codexHome, join(root, "project"));
  const adminToken = "session-fixture-code";
  const { server } = createHub({ codexHome, dataDir: join(root, "layout"), adminToken });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = "http://127.0.0.1:" + server.address().port;
  const desk = "/api/chats/" + chat.id;

  for (const path of ["/api/office", "/api/admin", desk]) {
    assert.equal((await fetch(origin + path)).status, 401);
  }
  const response = await fetch(origin + "/api/admin", {
    method: "POST", headers: { Origin: origin, Authorization: "Bearer " + adminToken, "X-Forwarded-Proto": "https" },
  });
  assert.equal(response.status, 200);
  const setCookie = response.headers.get("set-cookie");
  assert.match(setCookie, /HttpOnly; SameSite=Strict; Max-Age=28800; Secure$/);
  assert.ok(!setCookie.includes(adminToken));
  const cookie = setCookie.split(";", 1)[0];
  for (const path of ["/api/office", "/api/admin", desk]) {
    assert.equal((await fetch(origin + path, { headers: { Cookie: cookie } })).status, 200);
  }

  const forged = cookie.slice(0, -2) + (cookie.endsWith("aa") ? "bb" : "aa");
  assert.equal((await fetch(origin + "/api/office", { headers: { Cookie: forged } })).status, 401);
  const write = await fetch(origin + "/api/layout", {
    method: "POST", headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ revision: 0, action: { type: "add-floor", name: "Review" } }),
  });
  assert.equal(write.status, 200);
  assert.equal((await fetch(origin + "/api/layout", {
    method: "POST", headers: { Cookie: cookie, Origin: "https://unrelated.example" },
  })).status, 403);
});

test("chat controls authenticate writes and reject a stale stop request", async (t) => {
  const root = await fixtureDirectory(t);
  const codexHome = join(root, "codex");
  const chat = await writeChat(codexHome, join(root, "project"));
  await appendFile(chat.file, [
    { type: "turn_context", payload: { model: "recorded-model", effort: "high" } },
    { type: "event_msg", payload: { type: "task_started", turn_id: "current-turn" } },
  ].map((record) => JSON.stringify(record)).join("\n") + "\n");
  const received = [];
  const codexControls = {
    readControls: async () => ({ connected: true, models: [{ id: "new-model", name: "New model" }] }),
    async setModel(...args) { received.push(args); return { model: args[1] }; },
    async interrupt(...args) { received.push(args); return { status: "interrupted" }; },
    async updateQueued(...args) { received.push(args); return { status: "updated" }; },
  };
  const { server, adminToken } = createHub({ codexHome, dataDir: join(root, "hub"), codexControls });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  const origin = "http://127.0.0.1:" + server.address().port;
  const url = origin + "/api/chats/" + chat.id;
  const authorization = { Authorization: "Bearer " + adminToken };
  const post = (path, body, from = origin) => fetch(url + path, {
    method: "POST", headers: { ...authorization, Origin: from, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  assert.equal((await fetch(url + "/controls")).status, 401);
  assert.equal((await fetch(url + "/queue")).status, 401);
  const response = await fetch(url + "/controls", { headers: authorization });
  assert.equal((await response.json()).models[0].id, "new-model");
  const { activity } = await (await fetch(url, { headers: authorization })).json();
  assert.equal(activity.model, "recorded-model");
  assert.equal(activity.reasoningEffort, "high");
  assert.equal(activity.turnId, "current-turn");
  assert.equal((await post("/controls", { type: "model", model: "new-model" }, "http://example.test")).status, 403);
  assert.equal((await post("/controls", { type: "interrupt", turnId: "stale-turn" })).status, 409);
  assert.deepEqual(received, []);
  assert.equal((await post("/controls", { type: "model", model: "new-model" })).status, 200);
  assert.equal((await post("/controls", { type: "interrupt", turnId: activity.turnId })).status, 200);
  assert.equal((await post("/queue", { type: "edit", id: "queued-id", prompt: "   revised   " })).status, 200);
  assert.deepEqual(received, [[chat.id, "new-model"], [chat.id, "current-turn"], [chat.id, "queued-id", "revised"]]);

  const longEdit = "\u0001".repeat(MAX_PROMPT_LENGTH);
  assert.equal((await post("/queue", { type: "edit", id: "queued-id", prompt: longEdit })).status, 200);
  assert.equal(received.at(-1)[2], longEdit);
  assert.equal((await post("/queue", { type: "edit", id: "queued-id", prompt: longEdit + "x" })).status, 400);
});

test("a workspace feed sends only the requested chats on one authorized connection", async (t) => {
  const root = await fixtureDirectory(t);
  const codexHome = join(root, "codex");
  const project = join(root, "project");
  const [first, second] = await Promise.all([writeChat(codexHome, project), writeChat(codexHome, project), writeChat(codexHome, project)]);
  const { server, adminToken } = createHub({ codexHome, dataDir: join(root, "hub") });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  const url = "http://127.0.0.1:" + server.address().port + "/api/chats/watch?ids=";
  const headers = { Authorization: "Bearer " + adminToken };
  assert.equal((await fetch(url + first.id)).status, 401);
  assert.equal((await fetch(url + first.id + ",invalid", { headers })).status, 400);
  const signal = AbortSignal.timeout(5000);
  const response = await fetch(url + first.id + "," + second.id, { headers, signal });
  const snapshots = new Map();
  let buffer = "";
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (buffer + chunk).split("\n");
    buffer = lines.pop();
    for (const line of lines) {
      const snapshot = JSON.parse(line);
      snapshots.set(snapshot.id, snapshot);
    }
    if (snapshots.size >= 2) break;
  }
  assert.deepEqual([...snapshots.keys()].sort(), [first.id, second.id].sort());
  assert.deepEqual(snapshots.get(first.id).messages, []);
});

test("queued prompts start the same chat and a concurrent resume does not submit another message", async (t) => {
  const root = await fixtureDirectory(t);
  const codexHome = join(root, "codex");
  const chat = await writeChat(codexHome, join(root, "project"));
  const queuePath = join(codexHome, "queue_1.sqlite");
  const submitted = [];
  const resumed = [];
  const attempt = Promise.withResolvers();
  const started = Promise.withResolvers();
  const { server, adminToken } = createHub({
    codexHome,
    dataDir: join(root, "layout"),
    async queueMessage({ threadId, prompt }) {
      submitted.push(prompt);
      const database = new DatabaseSync(queuePath);
      try {
        database.exec("CREATE TABLE IF NOT EXISTS queued_items (thread_id TEXT, created_at_ms INTEGER)");
        database.prepare("INSERT INTO queued_items VALUES (?, ?)").run(threadId, Date.now());
      } finally {
        database.close();
      }
    },
    codexRuntime: {
      resumeQueued(threadId) {
        resumed.push(threadId);
        started.resolve();
        return attempt.promise;
      },
    },
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => {
    attempt.resolve("ready");
    return new Promise((done) => server.close(done));
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  const url = origin + "/api/chats/" + chat.id;
  const headers = { Authorization: "Bearer " + adminToken };
  const post = (path, body, from = origin) => fetch(url + path, {
    method: "POST", headers: { ...headers, Origin: from, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  assert.equal((await post("", { prompt: "A queued task" })).status, 202);
  await started.promise;
  assert.equal((await post("/queue", { type: "resume" }, "http://example.test")).status, 403);
  assert.equal((await post("/queue", { type: "resume" })).status, 202);
  const { queue } = await (await fetch(url, { headers })).json();
  assert.equal(queue.pending, 1);
  assert.equal(queue.dispatch, "starting");
  assert.deepEqual(resumed, [chat.id]);
  assert.deepEqual(submitted, ["A queued task"]);
  attempt.resolve("ready");
});

test("local admin can move a room and persist its floor without altering chat files", async (t) => {
  const root = await fixtureDirectory(t);
  const codexHome = join(root, "codex");
  const dataDir = join(root, "layout");
  const chat = await writeChat(codexHome, join(root, "project"), { event: "task_complete" });
  const original = await readFile(chat.file);
  const { server, adminToken } = createHub({ codexHome, dataDir });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  const origin = "http://127.0.0.1:" + server.address().port;
  const office = await (await fetch(origin + "/api/office", {
    headers: { Authorization: "Bearer " + adminToken },
  })).json();
  const room = office.projects[0];

  function edit(revision, action, headers = {}) {
    return fetch(origin + "/api/layout", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + adminToken, Origin: origin, ...headers },
      body: JSON.stringify({ revision, action }),
    });
  }
  assert.equal((await edit(0, { type: "add-floor", name: "Review" }, { Authorization: "Bearer wrong" })).status, 401);
  assert.equal((await edit(0, { type: "add-floor", name: "Review" }, { Origin: "http://other.local" })).status, 403);

  const add = await edit(0, { type: "add-floor", name: "Review" });
  assert.equal(add.status, 200);
  const { layout } = await add.json();
  const destination = layout.floors[1].id;
  const move = { type: "move-room", projectId: room.id, floorId: destination };
  const [one, two] = await Promise.all([edit(1, move), edit(1, move)]);
  assert.deepEqual([one.status, two.status].sort(), [200, 409]);
  assert.equal((await edit(2, { type: "remove-floor", floorId: destination })).status, 400);
  assert.equal((await edit(2, { type: "rename-room", projectId: room.id, name: "Release room" })).status, 200);
  assert.equal((await edit(3, { type: "reorder-floor", floorId: destination, direction: "up" })).status, 200);

  const persisted = JSON.parse(await readFile(join(dataDir, "layout.json"), "utf8"));
  assert.equal(persisted.floors[0].id, destination);
  assert.deepEqual(persisted.rooms[room.id], { floorId: destination, name: "Release room" });
  assert.deepEqual(await readFile(chat.file), original);
});

test("desk chat reads saved messages and queues a prompt for the same authorized Codex session", async (t) => {
  const root = await fixtureDirectory(t);
  const codexHome = join(root, "codex");
  const chat = await writeChat(codexHome, join(root, "project"));
  const responseItem = (role, text) => ({
    type: "response_item",
    payload: { type: "message", role, content: [{ type: role === "user" ? "input_text" : "output_text", text }] },
  });
  const displayItem = (role, text) => ({
    type: "event_msg",
    payload: { type: "item_completed", item: {
      type: role === "user" ? "UserMessage" : "AgentMessage",
      content: [{ type: role === "user" ? "text" : "Text", text }],
    } },
  });
  const append = (...records) => appendFile(chat.file, records.map((record) => JSON.stringify(record)).join("\n") + "\n");
  await append(
    responseItem("user", "<environment_context>Private config</environment_context>"),
    responseItem("developer", "Hidden instructions"),
    responseItem("user", "What is the release status?"),
    displayItem("user", "What is the release status?"),
    { type: "event_msg", payload: { type: "item_completed", item: {
      type: "CommandExecution", content: [{ type: "text", text: "Tool logs" }],
    } } },
    displayItem("assistant", "The build passed."),
    responseItem("assistant", "The build passed."),
  );

  const queued = [];
  const { server, adminToken } = createHub({
    codexHome,
    dataDir: join(root, "layout"),
    async queueMessage(message) {
      queued.push(message);
      await append(displayItem("user", message.prompt), displayItem("assistant", "The artifact is ready."));
    },
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  const origin = "http://127.0.0.1:" + server.address().port;
  const url = origin + "/api/chats/" + chat.id;
  const authorization = { Authorization: "Bearer " + adminToken };

  assert.equal((await fetch(url)).status, 401);
  const before = await (await fetch(url, { headers: authorization })).json();
  assert.deepEqual(before.messages.map(({ id, ...message }) => message), [
    { role: "user", text: "What is the release status?" },
    { role: "assistant", text: "The build passed.", html: "<p>The build passed.</p>\n" },
  ]);
  const send = (prompt, headers = {}) => fetch(url, {
    method: "POST",
    headers: { ...authorization, Origin: origin, "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ prompt }),
  });
  assert.equal((await send("test", { Origin: "http://other.local" })).status, 403);
  assert.equal((await send("test", { Authorization: "Bearer wrong" })).status, 401);
  assert.equal((await send("  ")).status, 400);
  assert.equal((await fetch(origin + "/api/chats/" + randomUUID(), { headers: authorization })).status, 404);
  assert.equal(queued.length, 0);

  const prompt = "Can I download the artifact?";
  const result = await send(prompt);
  assert.equal(result.status, 202);
  assert.deepEqual(await result.json(), { status: "queued" });
  assert.deepEqual(queued, [{ codexHome, threadId: chat.id, prompt }]);
  const after = await (await fetch(url, { headers: authorization })).json();
  assert.deepEqual(after.messages.slice(0, 2).map(({ id }) => id), before.messages.map(({ id }) => id));
  assert.deepEqual(after.messages.slice(-2).map(({ id, ...message }) => message), [
    { role: "user", text: prompt },
    { role: "assistant", text: "The artifact is ready.", html: "<p>The artifact is ready.</p>\n" },
  ]);

  const longPrompt = "Long message ✓. ".repeat(1000).trim();
  assert.equal((await send(longPrompt)).status, 202);
  assert.deepEqual(queued.at(-1), { codexHome, threadId: chat.id, prompt: longPrompt });
  assert.equal((await send("x".repeat(MAX_PROMPT_LENGTH + 1))).status, 400);
  assert.equal(queued.length, 2);
});

test("chat message IDs survive the recent-history limit", async (t) => {
  const root = await fixtureDirectory(t);
  const chat = await writeChat(join(root, "codex"), join(root, "project"));
  const record = (number) => JSON.stringify({ type: "event_msg", payload: { type: "user_message", message: "✓ " + number } }) + "\n";
  await appendFile(chat.file, Array.from({ length: 40 }, (_, index) => record(index)).join(""));
  const readChat = createSavedChatReader(chat.file);
  const before = (await readChat()).messages;
  await appendFile(chat.file, record(40));
  const after = (await readChat()).messages;
  assert.equal(before.length, 40);
  assert.equal(after.length, 40);
  assert.deepEqual(after.slice(0, -1), before.slice(1));
  assert.ok(Number.isSafeInteger(after.at(-1).id) && after.at(-1).id > before.at(-1).id);
});

test("desk feed reports queue, thinking, tool activity, and formatted replies on the same connection", { timeout: 12000 }, async (t) => {
  const root = await fixtureDirectory(t);
  const codexHome = join(root, "codex");
  const chat = await writeChat(codexHome, join(root, "project"));
  const database = new DatabaseSync(join(codexHome, "queue_1.sqlite"));
  const queuedAt = Date.now();
  database.exec("CREATE TABLE queued_items(thread_id TEXT, created_at_ms INTEGER, payload_json TEXT)");
  const enqueue = database.prepare("INSERT INTO queued_items VALUES (?, ?, ?)");
  enqueue.run(chat.id, queuedAt, "private queue body");
  enqueue.run(randomUUID(), queuedAt, "another chat's prompt");
  database.close();

  const { server, adminToken } = createHub({ codexHome, queueHome: codexHome, dataDir: join(root, "layout") });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  const url = "http://127.0.0.1:" + server.address().port + "/api/chats/" + chat.id + "?watch=1";
  assert.equal((await fetch(url)).status, 401);
  const connection = new AbortController();
  const response = await fetch(url, {
    headers: { Authorization: "Bearer " + adminToken },
    signal: AbortSignal.any([connection.signal, AbortSignal.timeout(8000)]),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^application\/x-ndjson/);

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  async function nextSnapshot(predicate) {
    while (true) {
      const newline = buffer.indexOf("\n");
      if (newline !== -1) {
        const snapshot = JSON.parse(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        if (snapshot.activity && predicate(snapshot)) return snapshot;
      } else {
        const { value, done } = await reader.read();
        assert.equal(done, false, "feed ended before the expected state");
        buffer += value;
      }
    }
  }

  const turnId = randomUUID();
  const append = (...records) => appendFile(chat.file, records.map((record) =>
    JSON.stringify({ timestamp: new Date().toISOString(), ...record })).join("\n") + "\n");
  const event = (type, extra = {}) => ({ type: "event_msg", payload: { type, turn_id: turnId, ...extra } });
  const item = (type, extra = {}) => ({ type: "response_item", payload: { type, ...extra } });

  try {
    const initial = await nextSnapshot(() => true);
    assert.equal(initial.activity.state, "ready");
    assert.deepEqual(initial.queue, { pending: 1, oldestAt: queuedAt });
    assert.doesNotMatch(JSON.stringify(initial), /private queue body/);

    const queueWriter = new DatabaseSync(join(codexHome, "queue_1.sqlite"));
    try {
      queueWriter.prepare("DELETE FROM queued_items WHERE thread_id = ?").run(chat.id);
    } finally {
      queueWriter.close();
    }
    await append(event("task_started"));
    const thinking = await nextSnapshot(({ activity, queue }) => activity.state === "thinking" && queue.pending === 0);
    assert.equal(thinking.activity.events.at(-1).kind, "started");

    await append(item("function_call", { call_id: "call-1", name: "exec_command", arguments: "private tool arguments" }));
    const tools = await nextSnapshot(({ activity }) => activity.state === "command");
    assert.doesNotMatch(JSON.stringify(tools), /private tool arguments/);

    const markdown = [
      "## Summary", "**All done.**", "- One item", "```js\nconst count = 2;\n```",
      "| Job | Result |\n| --- | --- |\n| Build | Pass |",
      "<b>literal tag</b> [unsafe](javascript:void(0))",
      "[Docs](https://example.com/guide) ![Diagram](https://example.com/diagram.png)",
    ].join("\n\n");
    await append(
      item("function_call_output", { call_id: "call-1", output: "private tool output" }),
      item("reasoning", { summary: ["private reasoning content"] }),
      item("message", { role: "assistant", phase: "final_answer", content: [{ type: "output_text", text: markdown }] }),
    );
    const saved = await nextSnapshot(({ activity }) => activity.state === "reply");
    assert.equal(saved.activity.completedReply, undefined);
    const timestamp = new Date().toISOString();
    await append({ ...event("task_complete"), timestamp });
    const completed = await nextSnapshot(({ activity }) => Boolean(activity.completedReply));
    assert.deepEqual(completed.activity.completedReply, {
      completedAt: Date.parse(timestamp), messageId: saved.messages[0].id,
    });
    assert.deepEqual(completed.activity.events.map(({ kind }) => kind), ["started", "command", "commandDone", "reply"]);
    assert.doesNotMatch(JSON.stringify(completed), /private tool output|private reasoning content/);
    assert.equal(completed.queue.pending, 0);
    const [{ html }] = completed.messages;
    assert.match(html, /<h2>Summary<\/h2>/);
    assert.match(html, /<strong>All done\.<\/strong>/);
    assert.match(html, /<li>One item<\/li>/);
    assert.match(html, /<pre><code class="language-js">/);
    assert.match(html, /<table>/);
    assert.match(html, /&lt;b&gt;literal tag&lt;\/b&gt;/);
    assert.match(html, /<a href="https:\/\/example\.com\/guide" target="_blank" rel="noopener noreferrer">/);
    assert.doesNotMatch(html, /href="javascript:|<img\b|<b>/);
  } finally {
    connection.abort();
    await reader.cancel().catch(() => {});
  }
});

test("desk chat queues image-only prompts and shows saved images with the recorded message times", async (t) => {
  const root = await fixtureDirectory(t);
  const codexHome = join(root, "codex");
  const chat = await writeChat(codexHome, join(root, "project"));
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXskAAAAASUVORK5CYII=";
  const queued = [];
  const { server, adminToken } = createHub({
    codexHome,
    dataDir: join(root, "layout"),
    async queueMessage(submission) {
      queued.push(submission);
    },
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  const origin = "http://127.0.0.1:" + server.address().port;
  const url = origin + "/api/chats/" + chat.id;
  const authorization = { Authorization: "Bearer " + adminToken };
  const post = (images, headers = {}) => fetch(url, {
    method: "POST",
    headers: { ...authorization, Origin: origin, "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ prompt: "", images }),
  });
  assert.equal((await post([png], { Origin: "http://other.local" })).status, 403);
  assert.equal((await post([png], { Authorization: "Bearer wrong" })).status, 401);
  assert.equal((await post(["https://example.com/image.png"])).status, 400);
  assert.equal((await post(["data:image/svg+xml;base64,PHN2Zy8+"])).status, 400);
  assert.equal((await post(["data:image/png;base64,aGVsbG8="])).status, 400);
  assert.equal((await post(Array(5).fill(png))).status, 400);
  assert.equal(queued.length, 0);
  assert.equal((await post([png])).status, 202);
  assert.deepEqual(queued, [{ codexHome, threadId: chat.id, prompt: "", images: [png] }]);

  const userTime = "2026-12-05T13:22:01.234Z";
  const replyTime = "2026-12-05T13:22:08.456Z";
  const records = [
    { timestamp: userTime, type: "response_item", payload: { type: "message", role: "user", content: [
      { type: "input_text", text: "<image>" },
      { type: "input_image", image_url: png },
      { type: "input_text", text: "</image>" },
    ] } },
    { timestamp: userTime, type: "event_msg", payload: { type: "item_completed", item: {
      type: "UserMessage", content: [{ type: "image", url: png }],
    } } },
    { timestamp: replyTime, type: "response_item", payload: { type: "message", role: "assistant", content: [
      { type: "output_text", text: "I can see the image." },
    ] } },
  ];
  await appendFile(chat.file, records.map((record) => JSON.stringify(record)).join("\n") + "\n");
  const { messages } = await (await fetch(url, { headers: authorization })).json();
  assert.deepEqual(messages.map(({ id, ...message }) => message), [
    { role: "user", text: "", sentAt: Date.parse(userTime), images: [png] },
    { role: "assistant", text: "I can see the image.", sentAt: Date.parse(replyTime), html: "<p>I can see the image.</p>\n" },
  ]);
});

test("desk chat submits audio as media and keeps other files in the hub data directory", async (t) => {
  const root = await fixtureDirectory(t);
  const codexHome = join(root, "codex");
  const dataDir = join(root, "layout");
  const chat = await writeChat(codexHome, join(root, "project"));
  const submissions = [];
  const { server, adminToken } = createHub({
    codexHome, dataDir, async queueMessage(submission) { submissions.push(submission); },
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  const origin = "http://127.0.0.1:" + server.address().port;
  const post = (files, authorization = "Bearer " + adminToken) => fetch(origin + "/api/chats/" + chat.id, {
    method: "POST",
    headers: { Authorization: authorization, Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "Review these files.", files }),
  });
  const mp3 = Buffer.from("ID3 example audio").toString("base64");
  const notes = Buffer.from("The release notes are attached.\n").toString("base64");
  const files = [{ name: "memo.mp3", data: mp3 }, { name: "release notes.md", data: notes }];
  assert.equal((await post(files, "Bearer wrong")).status, 401);
  assert.equal((await post([{ name: "../outside.md", data: notes }])).status, 400);
  assert.equal((await post([{ name: "invalid.txt", data: "not base64" }])).status, 400);
  assert.equal(submissions.length, 0);
  assert.equal((await post(files)).status, 202);
  const [sent] = submissions;
  assert.equal(sent.threadId, chat.id);
  assert.deepEqual(sent.media, [{ type: "audio", url: "data:audio/mpeg;base64," + mp3 }]);
  assert.match(sent.prompt, /^Review these files\.\n\nAttached files\n- /);
  const path = sent.prompt.split("\n- ")[1];
  assert.equal(dirname(dirname(path)), join(dataDir, "attachments"));
  assert.equal(basename(path), "1-release_notes.md");
  assert.equal(await readFile(path, "utf8"), "The release notes are attached.\n");
});

test("office marks a completed reply once and preserves it when the next turn starts or is interrupted", async (t) => {
  const root = await fixtureDirectory(t);
  const codexHome = join(root, "codex");
  const chat = await writeChat(codexHome, join(root, "project"));
  const source = createCodexSource(codexHome, { cacheMs: 0 });
  const checkedChat = async () => (await source.list()).projects[0].chats[0];
  const read = createSavedChatReader(chat.file);
  const completed = "2026-12-05T13:42:08.456Z";
  const append = (type, fields = {}, timestamp = new Date().toISOString()) => appendFile(chat.file,
    JSON.stringify({ timestamp, type: "event_msg", payload: { type, ...fields } }) + "\n");
  await append("task_started");
  assert.equal((await checkedChat()).replyCompletedAt, undefined);
  await append("agent_message", { message: "The build is ready." }, completed);
  await append("task_complete", { last_agent_message: "The build is ready." }, completed);
  assert.equal((await checkedChat()).replyCompletedAt, Date.parse(completed));
  const { activity, messages } = await read();
  assert.deepEqual(activity.completedReply, { completedAt: Date.parse(completed), messageId: messages[0].id });
  await append("task_started");
  assert.equal((await checkedChat()).status, "working");
  assert.equal((await checkedChat()).replyCompletedAt, Date.parse(completed));
  await append("agent_message", { message: "Still working." });
  await append("turn_aborted");
  await append("task_complete");
  assert.equal((await checkedChat()).replyCompletedAt, Date.parse(completed));
  assert.deepEqual((await read()).activity.completedReply, activity.completedReply);
});
