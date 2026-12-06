// Cube Timer phone pairing: what the phone and the computer both work out from the secret code in the QR.
// A plain script: the phone page and the computer's page load it as it is, and the tests load it in Node.
//
// The secret never leaves the two devices. The public pairing service only sees peerId(secret), a hash of it.
// Before any video flows, each side sends proof() over the data channel: an HMAC of the secret over the
// certificate fingerprints of both ends of this one video connection. Somebody sitting in the middle of the
// handshake (the pairing service itself, say) has other certificates, so no proof it can pass on will match.
(function (root) {
  "use strict";
  const bytes = (text) => new TextEncoder().encode(text);
  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

  /** The id both sides use on the pairing service. */
  async function peerId(secret) {
    return "ct-" + hex(await crypto.subtle.digest("SHA-256", bytes("cubetimer peer id:" + secret))).slice(0, 32);
  }

  /** The one certificate fingerprint a session description announces; "" when it has none or more than one
   * (a description that names two certificates could show one here and use the other). */
  function fingerprint(sdp) {
    const found = new Set();
    for (const m of String(sdp || "").matchAll(/^a=fingerprint:(\S+)[ \t]+(\S+)/gim)) found.add(`${m[1].toLowerCase()} ${m[2].toUpperCase()}`);
    return found.size === 1 ? [...found][0] : "";
  }

  /** role: "phone" or "computer" (who is proving). Rejects when either description has no single fingerprint. */
  async function proof(secret, role, phoneSdp, computerSdp) {
    const a = fingerprint(phoneSdp), b = fingerprint(computerSdp);
    if (!secret || !a || !b) throw new Error("no certificate fingerprint to prove against");
    const key = await crypto.subtle.importKey("raw", bytes(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return hex(await crypto.subtle.sign("HMAC", key, bytes(`${role}|${a}|${b}`)));
  }

  root.CubeTimerPairing = { peerId, fingerprint, proof };
})(typeof globalThis !== "undefined" ? globalThis : this);
