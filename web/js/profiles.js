import { $, api, esc } from "./api.js";
import { state } from "./state.js";
import { loadSolves, showLast } from "./solves.js";
import { loadRecordings } from "./recordings.js";

// ---------- profiles: the main one and opens by default; friends get their own
export async function loadProfiles(selectId) {
  const { profiles, main_id } = await api("GET", "/api/profiles");
  state.profiles = profiles;
  state.mainProfileId = main_id;
  $("#profile").innerHTML = profiles.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join("");
  state.profileId = Number(selectId || main_id);
  $("#profile").value = state.profileId;
}
$("#profile").addEventListener("change", async (e) => {
  state.profileId = Number(e.target.value);
  state.newPb = false;
  e.target.blur();
  await loadSolves(); // this profile's session of this run, if it has solved yet
  showLast();
  if (state.tab === "recordings") loadRecordings();
});
$("#new-profile").addEventListener("click", () => {
  $("#new-profile-form").hidden = false;
  $("#new-profile-name").focus();
});
async function createProfile() {
  const name = $("#new-profile-name").value.trim();
  if (!name) return;
  const { id } = await api("POST", "/api/profiles", { name });
  $("#new-profile-form").hidden = true;
  $("#new-profile-name").value = "";
  await loadProfiles(id);
  state.newPb = false;
  await loadSolves();
  showLast();
  if (state.tab === "recordings") loadRecordings();
}
$("#new-profile-ok").addEventListener("click", createProfile);
$("#new-profile-name").addEventListener("keydown", (e) => {
  if (e.key === "Enter") createProfile();
  if (e.key === "Escape") $("#new-profile-form").hidden = true;
});
