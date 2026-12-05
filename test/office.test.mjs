import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { createCodexSource } from "../server/codex-sessions.mjs";
import { createHub } from "../server/server.mjs";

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

  const read = createCodexSource(codexHome, { cacheMs: 0 });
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

test("an unavailable Codex session folder leaves an empty office", async (t) => {
  const root = await fixtureDirectory(t);
  assert.deepEqual(await createCodexSource(join(root, "missing"))(), { available: false, projects: [] });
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
  const office = await (await fetch(origin + "/api/office")).json();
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
