import test from "node:test";
import assert from "node:assert/strict";
import { camStatus } from "../../web/js/format.js";

const cam = (o) => ({ online: true, enabled: true, recording: false, ...o });

test("header camera status says it in plain words", () => {
  assert.equal(camStatus([]), "No cameras");
  assert.equal(camStatus([cam({ online: false })]), "No camera ready");
  assert.equal(camStatus([cam()]), "1 camera ready");
  assert.equal(camStatus([cam(), cam(), cam({ enabled: false })]), "2 cameras ready");
  assert.equal(camStatus([cam({ recording: true })]), "Recording 1 camera");
  assert.equal(camStatus([cam({ recording: true }), cam({ recording: true })]), "Recording 2 cameras");
  assert.equal(camStatus([cam({ recording: true }), cam({ recording: true }), cam()]), "Recording 2 of 3 cameras");
});
