import assert from "node:assert/strict";
import { test } from "node:test";
import { appendPane, minimumPaneBounds, paneIds, placePane, presetTree, removePane, restoreTree } from "../src/lib/workspace-layout.js";

test("split and swap chat panes without dropping any saved chats", () => {
  const grid = presetTree(["a", "b", "c", "d"], "grid");
  assert.deepEqual(paneIds(grid), ["a", "b", "c", "d"]);
  const split = placePane(grid, "d", "a", "top");
  assert.deepEqual(paneIds(split), ["d", "a", "b", "c"]);
  assert.equal(split.children[0].children[0].axis, "vertical");
  assert.deepEqual(paneIds(placePane(split, "c", "a", "center")), ["d", "c", "b", "a"]);
  assert.ok(minimumPaneBounds(split).height > minimumPaneBounds(grid).height);
  assert.deepEqual(restoreTree(JSON.parse(JSON.stringify(split)), ["a", "b", "c", "d"]), split);
});

test("moving chats between layouts collapses empty splits and keeps the remaining panes", () => {
  const split = placePane(presetTree(["a", "b", "c"], "grid"), "c", "b", "right");
  assert.deepEqual(paneIds(removePane(split, "c")), ["a", "b"]);
  const one = removePane(removePane(split, "a"), "b");
  assert.equal(one, "c");
  assert.deepEqual(paneIds(appendPane(one, "d")), ["c", "d"]);
  assert.equal(restoreTree(split, ["a", "b", "c", "d"]), null);
});
