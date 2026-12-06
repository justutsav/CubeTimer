export const $ = (s) => document.querySelector(s);
export const api = async (method, path, body) => {
  const r = await fetch(path, {
    method,
    headers: body && !(body instanceof Blob) ? { "Content-Type": "application/json" } : {},
    body: body instanceof Blob ? body : body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || r.statusText);
  return data;
};
export const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export function storeGet(k) {
  try { return localStorage.getItem(k); } catch { return null; }
}
export function storeSet(k, v) {
  try { localStorage.setItem(k, v); } catch {}
}
export function confirmClick(b, ask) { // second click within 3 s confirms (no browser dialogs)
  if (b.dataset.armed) return true;
  const label = b.textContent;
  b.dataset.armed = "1";
  b.textContent = ask;
  setTimeout(() => { delete b.dataset.armed; b.textContent = label; }, 3000);
  return false;
}
export function showBanner(msg) {
  const b = $("#banner");
  b.textContent = msg;
  b.hidden = !msg;
}
