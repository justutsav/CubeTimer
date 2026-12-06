import { $, api, esc } from "./api.js";
import { icon } from "./icons.js";
import { showTab } from "./tabs.js";
import { startTour } from "./guide/coach.js";
import { openReport } from "./report.js";

function openAbout() {
  if ($("#about-dialog")) return;
  const dlg = document.createElement("dialog");
  dlg.className = "modal";
  dlg.id = "about-dialog";
  dlg.setAttribute("aria-labelledby", "about-title");
  dlg.innerHTML = `
    <div class="modal__head"><h2 id="about-title">About Cube Timer</h2>
      <button class="icon-btn" data-close aria-label="Close">${icon("close")}</button></div>
    <div class="modal__body about">
      <img src="/web/logo.svg" alt="" width="48" height="48">
      <p class="about__name">Cube Timer</p>
      <p class="muted" id="about-info">Loading…</p>
      <p id="about-link"></p>
      <p class="muted">MIT licence. Free to use and share.</p>
      <p class="muted">Your video never leaves this computer.</p>
    </div>
    <div class="modal__foot"><button class="btn btn--primary" data-close>Close</button></div>`;
  dlg.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", (e) => { e.currentTarget.blur(); dlg.close(); }));
  dlg.addEventListener("close", () => dlg.remove());
  $("#modal-root").append(dlg);
  dlg.showModal();
  api("GET", "/api/app").then(
    (a) => {
      $("#about-info").textContent = `Version ${a.version}. Camera mode: ${a.mode}.`;
      $("#about-link").innerHTML = `<a href="https://github.com/${esc(a.repo)}" target="_blank" rel="noopener">Project page on GitHub</a>`;
    },
    () => { $("#about-info").textContent = "The version could not be read. Is the app still running?"; }
  );
}

export function init() {
  const btn = $("#help-btn"), menu = $("#help-menu");
  const items = [...menu.querySelectorAll('[role="menuitem"]')];
  const isOpen = () => !menu.hidden;
  const set = (open) => {
    menu.hidden = !open;
    menu.toggleAttribute("data-blocks-timer", open); // Space or Enter on a menu item must not start the timer
    btn.setAttribute("aria-expanded", String(open));
  };
  const close = (refocus) => { set(false); if (refocus) btn.focus(); };
  const move = (to) => items[(to + items.length) % items.length].focus();

  btn.addEventListener("click", () => {
    if (isOpen()) return close(false);
    set(true);
    items[0].focus();
  });
  document.addEventListener("click", (e) => { if (isOpen() && !menu.contains(e.target) && !btn.contains(e.target)) close(false); });
  menu.addEventListener("keydown", (e) => {
    const i = items.indexOf(document.activeElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); move(to); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === "Tab") close(false);
  });
  btn.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isOpen()) { e.stopPropagation(); close(true); }
    else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !isOpen()) { e.preventDefault(); set(true); move(e.key === "ArrowDown" ? 0 : -1); }
    else if (e.key === "ArrowDown" && isOpen()) { e.preventDefault(); move(0); }
  });

  const actions = { "help-guide": () => showTab("guide"), "help-tour": startTour, "help-report": openReport, "help-about": openAbout };
  items.forEach((it) => it.addEventListener("click", (e) => {
    // a mouse click blurs (Space must reach the timer); a keyboard activation keeps focus on the help button
    const byKey = e.detail === 0;
    close(byKey);
    if (!byKey) it.blur();
    actions[it.id]?.();
  }));
}
