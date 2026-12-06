import { $, api, esc, showBanner, confirmClick } from "./api.js";
import { state } from "./state.js";
import { fmtSolve } from "./format.js";
import { openPlayer } from "./player.js";
import { loadSolves } from "./solves.js";
import { icon } from "./icons.js";

const AUTO_NAME = /^\d{1,2} \S+ \d{4}, \d{2}:\d{2}$/; // "6 Dec 2026, 14:30": the name a session gives itself

// ---------- recordings: every solve with video, newest first, from all sessions
export async function loadRecordings() {
  const [{ solves }, { sessions }] = await Promise.all([api("GET", `/api/solves?session=all&profile=${state.profileId}`), api("GET", "/api/sessions")]);
  const names = Object.fromEntries(sessions.map((x) => [x.id, x.name]));
  const vids = solves.filter((x) => x.clips.some((c) => c.status === "ok" || c.status === "short")).reverse();
  state.recordings = vids;
  $("#rec-count-label").textContent = `${vids.length} recorded solve${vids.length === 1 ? "" : "s"}`;
  $("#rec-grid").innerHTML = vids.map((x, k) => {
    const c = x.clips.find((c) => c.camera_id === "canvas" && c.status === "ok") || x.clips.find((c) => c.status === "ok" || c.status === "short");
    return `<div class="rec-card" data-k="${k}"><button class="rc-open">
      <video muted preload="metadata" src="/clips/${c.path}#t=3.5"></video>
      <span class="rc-time">${fmtSolve(x)}${x.pb_now.length ? ' <span class="pb">PB</span>' : ""}${x.starred ? `<span class="rc-star" role="img" aria-label="Starred">${icon("star-filled", 14)}</span>` : ""}</span>
      <span class="muted">${[AUTO_NAME.test(names[x.session_id] || "") ? "" : names[x.session_id], new Date(x.started_at).toLocaleString()].filter(Boolean).map(esc).join(" · ")}</span></button>
      <div class="rc-actions"><button class="danger" data-del="clips">Delete video</button><button class="danger" data-del="solve">Delete solve + video</button></div></div>`;
  }).join("") || '<p class="muted">No recorded solves yet. Hold Space to start a solve; cameras record from that moment.</p>';
}
$("#rec-grid").addEventListener("click", async (e) => {
  const card = e.target.closest(".rec-card");
  if (!card) return;
  const x = state.recordings[Number(card.dataset.k)], del = e.target.closest("[data-del]");
  if (!del) { e.target.closest("button")?.blur(); return openPlayer(x); }
  del.blur();
  if (!confirmClick(del, "Click again to delete")) return;
  try { await api("DELETE", del.dataset.del === "clips" ? `/api/solves/${x.id}/clips` : `/api/solves/${x.id}`); } catch (err) { showBanner(`Delete failed: ${err.message}`); }
  await Promise.all([loadRecordings(), loadSolves()]);
});
