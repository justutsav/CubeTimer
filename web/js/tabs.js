import { state } from "./state.js";
import { drawStats } from "./stats.js";
import { loadRecordings } from "./recordings.js";

const shown = [];
export const onTabShown = (fn) => shown.push(fn); // later tasks hook in here
export function showTab(name) {
  state.tab = name;
  document.querySelectorAll("nav button").forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === name));
  document.querySelectorAll("main > section").forEach((s) => (s.hidden = s.id !== `tab-${name}`));
  if (name === "stats") drawStats();
  if (name === "recordings") loadRecordings();
  shown.forEach((fn) => fn(name));
}
document.querySelectorAll("nav button").forEach((b) =>
  b.addEventListener("click", () => {
    showTab(b.dataset.tab);
    b.blur();
  })
);
