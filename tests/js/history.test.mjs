import test from "node:test";
import assert from "node:assert/strict";
import { createHistory } from "../../web/js/history.js";

test("empty history: nothing to undo or redo", () => {
  const h = createHistory();
  assert.equal(h.canUndo(), false);
  assert.equal(h.canRedo(), false);
  assert.equal(h.undo(), null);
  assert.equal(h.redo(), null);
});

test("push, undo, redo walk back and forth", () => {
  const h = createHistory();
  h.push("a");
  assert.equal(h.canUndo(), false); // one snapshot is the starting point, not a step
  h.push("b");
  h.push("c");
  assert.equal(h.canUndo(), true);
  assert.equal(h.canRedo(), false);
  assert.equal(h.undo(), "b");
  assert.equal(h.undo(), "a");
  assert.equal(h.undo(), null);
  assert.equal(h.canUndo(), false);
  assert.equal(h.canRedo(), true);
  assert.equal(h.redo(), "b");
  assert.equal(h.redo(), "c");
  assert.equal(h.redo(), null);
  assert.equal(h.canRedo(), false);
});

test("a push after undo drops the redo branch", () => {
  const h = createHistory();
  ["a", "b", "c"].forEach(h.push);
  h.undo(); // at b
  h.push("x");
  assert.equal(h.canRedo(), false);
  assert.equal(h.redo(), null);
  assert.equal(h.undo(), "b");
  assert.equal(h.undo(), "a");
});

test("a push after a partial redo drops the rest of the redo branch", () => {
  const h = createHistory();
  ["a", "b", "c", "d"].forEach(h.push);
  h.undo(); h.undo(); h.undo(); // at a
  assert.equal(h.redo(), "b");
  h.push("y");
  assert.equal(h.canRedo(), false);
  assert.equal(h.undo(), "b");
});

test("identical consecutive snapshots are kept once", () => {
  const h = createHistory();
  h.push("a");
  h.push("a");
  assert.equal(h.canUndo(), false);
  h.push("b");
  h.push("b"); // "after" of one change equals "before" of the next
  assert.equal(h.undo(), "a");
  assert.equal(h.canUndo(), false);
});

test("pushing the current snapshot after an undo keeps the redo branch", () => {
  const h = createHistory();
  ["a", "b"].forEach(h.push);
  assert.equal(h.undo(), "a");
  h.push("a"); // a "before" snapshot that matches where we are
  assert.equal(h.redo(), "b");
});

test("limit keeps the last N steps", () => {
  const h = createHistory(3);
  ["a", "b", "c", "d", "e"].forEach(h.push);
  const back = [];
  while (h.canUndo()) back.push(h.undo());
  assert.deepEqual(back, ["d", "c", "b"]);
});

test("default limit is 100 steps", () => {
  const h = createHistory();
  for (let i = 0; i <= 150; i++) h.push(String(i));
  let n = 0;
  while (h.undo() !== null) n++;
  assert.equal(n, 100);
});

test("clear forgets everything", () => {
  const h = createHistory();
  ["a", "b"].forEach(h.push);
  h.undo();
  h.clear();
  assert.equal(h.canUndo(), false);
  assert.equal(h.canRedo(), false);
  h.push("z");
  assert.equal(h.canUndo(), false);
});
