
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { createHub } from "../server/server.mjs";
import { freshWorkspace, mergeBrowserWorkspaces } from "../src/lib/workspace-state.js";

async function startHub(dataDir) {
  const adminToken = "fixture-workspace-code";
  const { server } = createHub({ dataDir, codexHome: join(dataDir, "codex"), adminToken });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = "http://127.0.0.1:" + server.address().port;
  const path = origin + "/api/workspaces";
  async function signIn() {
    const response = await fetch(origin + "/api/admin", {
      method: "POST", headers: { Origin: origin, Authorization: "Bearer " + adminToken },
    });
    assert.equal(response.status, 200);
    return { Cookie: response.headers.get("set-cookie").split(";", 1)[0] };
  }
  return {
    path, signIn, close: () => new Promise((done) => server.close(done)),
    read: (headers) => fetch(path, { headers }),
    save: (headers, request, from = origin) => fetch(path, {
      method: "POST", headers: { ...headers, Origin: from, "Content-Type": "application/json" },
      body: JSON.stringify(request),
    }),
  };
}

test("signed-in browsers share workspace layouts and stale writes preserve the newer save", async (t) => {
  const parent = resolve(tmpdir());
  const root = await mkdtemp(join(parent, "agent-hub-workspaces-"));
  t.after(async () => {
    if (dirname(root) === parent && basename(root).startsWith("agent-hub-workspaces-")) {
      await rm(root, { recursive: true, force: true });
    }
  });
  const hub = await startHub(root);
  let saved;
  try {
    const desktop = await hub.signIn();
    const phone = await hub.signIn();
    assert.notEqual(desktop.Cookie, phone.Cookie);
    assert.equal((await hub.read()).status, 401);
    assert.equal((await hub.save(undefined, {})).status, 401);
    assert.equal((await hub.save(desktop, {}, "https://example.test")).status, 403);
    const initial = await (await hub.read(desktop)).json();
    assert.equal(initial.revision, 0);
    assert.deepEqual(initial.workspaces, [freshWorkspace()]);
    const firstChat = randomUUID();
    const secondChat = randomUUID();
    const workspace = {
      ...freshWorkspace("Shipping", randomUUID()),
      chatIds: [firstChat, secondChat],
      tree: { id: "split-shipping", axis: "vertical", children: [firstChat, secondChat] },
      splits: { "split-shipping": { [firstChat]: 62.5, [secondChat]: 37.5 } },
    };
    const request = { revision: initial.revision, workspaces: [...initial.workspaces, workspace] };
    const responses = await Promise.all([
      hub.save(desktop, request),
      hub.save(phone, request),
    ]);
    assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 409]);
    saved = await responses.find(({ status }) => status === 200).json();
    assert.deepEqual(await (await hub.read(phone)).json(), saved);
    assert.deepEqual(saved.workspaces[1], workspace);
    assert.equal((await hub.save(phone, { revision: saved.revision, workspaces: [] })).status, 400);
  } finally {
    await hub.close();
  }

  const restarted = await startHub(root);
  try {
    assert.deepEqual(await (await restarted.read(await restarted.signIn())).json(), saved);
  } finally {
    await restarted.close();
  }
});

test("importing browser workspaces preserves existing tabs and keeps distinct main layouts", () => {
  const shared = freshWorkspace("My shared layout");
  const saved = { ...freshWorkspace(), chatIds: [randomUUID()] };
  const additional = freshWorkspace("Review", randomUUID());
  assert.deepEqual(mergeBrowserWorkspaces([freshWorkspace()], [saved], "main"), {
    workspaces: [saved], selected: "main",
  });
  const result = mergeBrowserWorkspaces([shared], [saved, additional], "main");
  assert.equal(result.workspaces.length, 3);
  assert.equal(result.workspaces[0], shared);
  assert.equal(result.workspaces[1].name, "My workspace (Imported)");
  assert.deepEqual(result.workspaces[1].chatIds, saved.chatIds);
  assert.equal(result.selected, result.workspaces[1].id);
  assert.equal(result.workspaces[2], additional);
  assert.deepEqual(mergeBrowserWorkspaces(result.workspaces, [saved, additional], "main"), result);
});
