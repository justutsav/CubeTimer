import { $, api, esc } from "./api.js";
import { state } from "./state.js";

// A session is one app run of one profile, made by the server at its first solve. Nobody creates or names one.
// Old versions kept the chosen session in localStorage; those keys are dead now.
try { Object.keys(localStorage).filter((k) => k === "session" || k.startsWith("session:")).forEach((k) => localStorage.removeItem(k)); } catch {}

export const scopeUrl = (scope) => `/api/solves?session=${scope}&profile=${state.profileId}`;
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

// Fills #solves-scope and #stats-scope: This session, All sessions, then this profile's past sessions that have solves, newest first.
// A scope that no longer exists (its solves were moved or deleted, or the profile changed) falls back to "This session".
export async function loadSessions() {
  state.sessions = (await api("GET", "/api/sessions")).sessions;
  const past = state.sessions.filter((s) => s.profile_id === state.profileId && s.solve_count > 0 && s.id !== state.sessionId).reverse();
  for (const sel of [$("#solves-scope"), $("#stats-scope")]) {
    const keep = sel.value;
    sel.innerHTML = `<option value="current">This session</option><option value="all">All sessions</option>` +
      past.map((s) => `<option value="${s.id}">${esc(s.name)} (${plural(s.solve_count, "solve")})</option>`).join("");
    sel.value = [...sel.options].some((o) => o.value === keep) ? keep : "current";
  }
}
