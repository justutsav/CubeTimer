import { $, api, storeGet, storeSet } from "./api.js";
import { icon } from "./icons.js";

// Theme: "light", "dark" or "system" (the default). The saved pref lives on the server (PATCH /api/prefs {theme});
// localStorage mirrors it so the inline script in <head> can set data-theme before the first paint.
const root = document.documentElement;
const dark = matchMedia("(prefers-color-scheme: dark)");
const effective = () => (root.dataset.theme === "system" || !root.dataset.theme ? (dark.matches ? "dark" : "light") : root.dataset.theme);

function paintButton() {
  const b = $("#theme-btn"), next = effective() === "dark" ? "light" : "dark";
  b.innerHTML = icon(next === "dark" ? "moon" : "sun");
  b.setAttribute("aria-label", `Switch to ${next} theme`);
  b.title = `Switch to ${next} theme`;
}
function apply(theme) {
  root.dataset.theme = theme;
  storeSet("theme", theme);
  paintButton();
}

let clicked = false;
export async function initTheme() {
  paintButton();
  dark.addEventListener("change", paintButton);
  $("#theme-btn").addEventListener("click", (e) => {
    e.currentTarget.blur();
    clicked = true;
    const theme = effective() === "dark" ? "light" : "dark";
    apply(theme);
    api("PATCH", "/api/prefs", { theme }).catch(() => {}); // still switched on this browser if the save fails
  });
  try {
    const { theme } = await api("GET", "/api/prefs");
    if (!clicked && theme && theme !== (storeGet("theme") || "system")) apply(theme); // chosen in another browser
  } catch {}
}
