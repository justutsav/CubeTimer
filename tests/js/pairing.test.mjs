// The phone pairing maths (docs/phone/pairing.js): the id shown to the pairing service, and the proof each side sends.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

vm.runInThisContext(fs.readFileSync(new URL("../../docs/phone/pairing.js", import.meta.url), "utf8")); // a plain script, as in the page
const { peerId, fingerprint, proof } = globalThis.CubeTimerPairing;

const SECRET = "0123456789abcdef0123456789abcdef";
const sdp = (...fps) => ["v=0", "o=- 1 2 IN IP4 127.0.0.1", ...fps.map((f) => `a=fingerprint:sha-256 ${f}`), "m=video 9 UDP/TLS/RTP/SAVPF 96"].join("\r\n");
const PHONE = "AA:BB:CC:01", COMPUTER = "DD:EE:FF:02", OTHER = "11:22:33:44";

test("the pairing service sees a hash of the code, never the code", async () => {
  const id = await peerId(SECRET);
  assert.match(id, /^ct-[0-9a-f]{32}$/);
  assert.equal(id, await peerId(SECRET));
  assert.notEqual(id, await peerId(SECRET.replace("0", "1")));
  assert.ok(!id.includes(SECRET) && !id.includes(SECRET.slice(0, 16)));
});

test("fingerprint: the single certificate of a description", () => {
  assert.equal(fingerprint(sdp(PHONE)), `sha-256 ${PHONE}`);
  assert.equal(fingerprint(sdp(PHONE, PHONE)), `sha-256 ${PHONE}`); // one line per media section, same certificate
  assert.equal(fingerprint("a=fingerprint:SHA-256 aa:bb:cc:01"), `sha-256 ${PHONE}`); // letter case does not matter
  assert.equal(fingerprint(sdp(PHONE, OTHER)), ""); // two certificates: which one is used cannot be known
  assert.equal(fingerprint(sdp()), "");
  assert.equal(fingerprint(null), "");
});

test("proof: tied to the code, the role and both certificates", async () => {
  const p = await proof(SECRET, "phone", sdp(PHONE), sdp(COMPUTER));
  assert.match(p, /^[0-9a-f]{64}$/);
  assert.equal(p, await proof(SECRET, "phone", sdp(PHONE, PHONE), sdp(COMPUTER))); // both ends work out the same value
  assert.notEqual(p, await proof(SECRET, "computer", sdp(PHONE), sdp(COMPUTER))); // a proof cannot be sent back as the answer
  assert.notEqual(p, await proof(SECRET.replace("0", "1"), "phone", sdp(PHONE), sdp(COMPUTER)));
  // somebody in the middle shows each side a certificate of their own: the two ends then disagree
  assert.notEqual(p, await proof(SECRET, "phone", sdp(PHONE), sdp(OTHER)));
  assert.notEqual(p, await proof(SECRET, "phone", sdp(OTHER), sdp(COMPUTER)));
});

test("proof: refused without a single fingerprint on each side", async () => {
  await assert.rejects(proof(SECRET, "phone", sdp(), sdp(COMPUTER)));
  await assert.rejects(proof(SECRET, "phone", sdp(PHONE), sdp(COMPUTER, OTHER)));
  await assert.rejects(proof("", "phone", sdp(PHONE), sdp(COMPUTER)));
});
