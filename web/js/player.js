import { $, showBanner } from "./api.js";
import { state, canvasState } from "./state.js";
import { fmtSolve } from "./format.js";
import { flipCss } from "./canvas.js";

// ---------- clip player: composed video first, separate angles on demand (first video drives sync)
let playerVideos = [];
export const openPlayer = (solve) => {
  const ok = solve.clips.filter((c) => c.status === "ok" || c.status === "short");
  if (!ok.length) {
    return showBanner(solve.clips.some((c) => c.status === "pending") ? "Video for this solve is still being made (about 15 s after the solve)." : "No video for this solve.");
  }
  showBanner("");
  state.player = { canvas: ok.find((c) => c.camera_id === "canvas"), angles: ok.filter((c) => c.camera_id !== "canvas") };
  $("#player-title").textContent = `${fmtSolve(solve)} · ${new Date(solve.started_at).toLocaleString()}`;
  showPlayerView(state.player.canvas ? "canvas" : "angles");
  $("#player").hidden = false;
};
function showPlayerView(view) {
  const p = state.player;
  p.view = view;
  const clips = view === "canvas" ? [p.canvas] : p.angles;
  $("#player-stage").classList.toggle("single", clips.length === 1);
  const flipOf = (c) => {
    const b = view === "angles" && canvasState.boxes.find((x) => x.id === `cam:${c.camera_id}`);
    return b ? ` style="transform:${flipCss(b)}"` : "";
  };
  $("#player-stage").innerHTML = clips.map((c) => `<video preload="auto" playsinline src="/clips/${c.path}"${flipOf(c)}></video>`).join("");
  $("#player-view").hidden = !(p.canvas && p.angles.length);
  $("#player-view").textContent = view === "canvas" ? "Angles" : "Composed";
  $("#player-play").textContent = "Play";
  playerVideos = [...document.querySelectorAll("#player-stage video")];
  const main = playerVideos[0];
  main.muted = false;
  playerVideos.slice(1).forEach((v) => (v.muted = true));
  const seek = $("#player-seek");
  const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  const showTime = () => {
    const d = main.duration || 0;
    if (!seek.matches(":active")) seek.value = d ? (main.currentTime / d) * 1000 : 0; // not while it is being dragged
    $("#player-time").textContent = `${clock(main.currentTime)} / ${clock(d)}`;
  };
  seek.oninput = () => { if (main.duration) main.currentTime = (seek.value / 1000) * main.duration; };
  main.onloadedmetadata = showTime;
  showTime();
  main.ontimeupdate = () => {
    playerVideos.forEach((v) => v !== main && Math.abs(v.currentTime - main.currentTime) > 0.1 && (v.currentTime = main.currentTime));
    showTime();
  };
  main.onplay = () => playerVideos.forEach((v) => v !== main && v.play());
  main.onpause = () => playerVideos.forEach((v) => v !== main && v.pause());
  main.onended = () => ($("#player-play").textContent = "Play");
}
$("#player-view").addEventListener("click", (e) => { e.currentTarget.blur(); showPlayerView(state.player.view === "canvas" ? "angles" : "canvas"); });
$("#player-play").addEventListener("click", (e) => {
  const main = playerVideos[0];
  if (!main) return;
  if (main.paused) { main.play(); e.currentTarget.textContent = "Pause"; } else { main.pause(); e.currentTarget.textContent = "Play"; }
});
function closePlayer() {
  playerVideos.forEach((v) => v.pause());
  $("#player").hidden = true;
}
$("#player-close").addEventListener("click", closePlayer);
window.addEventListener("keydown", (e) => {
  if ($("#player").hidden) return;
  if (e.key === "Escape") closePlayer();
  if (e.code === "Space") { e.preventDefault(); $("#player-play").click(); }
  const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; // a second back or forward; on the seek bar itself the bar handles it
  if (step && playerVideos[0] && e.target !== $("#player-seek")) { e.preventDefault(); playerVideos[0].currentTime += step; }
});
