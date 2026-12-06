import { api } from "./api.js";
import { icon } from "./icons.js";

const MAX = 4000, SHOW_COUNT_FROM = 3500, WAIT_MS = 500;

/** "Chrome 131 on Linux": what a maintainer needs, without the rest of the user agent string. */
export function browserName() {
  const ua = navigator.userAgent;
  const m = ua.match(/(Edg|OPR|Firefox|Chrome)\/(\d+)/) || ua.match(/(Version)\/(\d+).*Safari/);
  const os = navigator.userAgentData?.platform || (ua.match(/\(([^;)]+)/) || [])[1];
  return m ? `${{ Edg: "Edge", OPR: "Opera", Version: "Safari" }[m[1]] || m[1]} ${m[2]}${os ? ` on ${os}` : ""}` : ua.slice(0, 100);
}

export function openReport() {
  if (document.querySelector("#report-dialog")) return;
  const dlg = document.createElement("dialog");
  dlg.className = "modal";
  dlg.id = "report-dialog";
  dlg.setAttribute("aria-labelledby", "report-title");
  dlg.innerHTML = `
    <div class="modal__head"><h2 id="report-title">Report a problem</h2>
      <button class="icon-btn" data-close aria-label="Close">${icon("close")}</button></div>
    <div class="modal__body">
      <div class="field">
        <label for="report-desc">What happened?</label>
        <span class="field__hint" id="report-hint">Optional, but it helps a lot. What did you do, and what did you expect?</span>
        <textarea id="report-desc" class="input report__desc" maxlength="${MAX}" aria-describedby="report-hint report-count"></textarea>
        <span class="field__hint" id="report-count" aria-live="polite"></span>
      </div>
      <div class="field">
        <span class="field__label" id="report-text-label">This is exactly what will be sent</span>
        <pre class="report__text" id="report-text" tabindex="0" aria-labelledby="report-text-label">Loading…</pre>
      </div>
      <p class="muted">The report holds the app version, your system, your browser, the state of your cameras and the last lines of the app's log. It never holds your name, your folders, network addresses or the phone pairing code.</p>
      <p id="report-msg" class="report__msg" role="status"></p>
    </div>
    <div class="modal__foot">
      <button class="btn btn--ghost spacer" id="report-copy" disabled>Copy report</button>
      <button class="btn" data-close>Cancel</button>
      <button class="btn btn--primary" id="report-open" disabled>Open GitHub issue</button>
    </div>`;
  const q = (s) => dlg.querySelector(s);
  const [desc, count, box, msg, copyBtn, openBtn] = ["#report-desc", "#report-count", "#report-text", "#report-msg", "#report-copy", "#report-open"].map(q);
  const say = (t, bad = false) => { msg.textContent = t; msg.classList.toggle("is-error", bad); };

  let timer = 0, seq = 0, current = null; // current = the report fetch in flight or done for the latest typing
  async function fetchReport(open = false) {
    const mine = ++seq;
    const res = await api("POST", "/api/report", { description: desc.value, browser: browserName(), open });
    if (mine === seq) box.textContent = res.text;
    return res;
  }
  function refresh() {
    clearTimeout(timer);
    current = fetchReport().then(
      () => { copyBtn.disabled = openBtn.disabled = false; },
      () => { copyBtn.disabled = openBtn.disabled = true; box.textContent = ""; say("Cube Timer could not be reached, so there is no report to show. Is the app still running?", true); }
    );
    return current;
  }
  desc.addEventListener("input", () => {
    count.textContent = desc.value.length >= SHOW_COUNT_FROM ? `${desc.value.length} of ${MAX} characters` : "";
    say("");
    clearTimeout(timer);
    current = null; // text on screen is stale until the next fetch lands
    timer = setTimeout(refresh, WAIT_MS);
  });

  copyBtn.addEventListener("click", async (e) => {
    e.currentTarget.blur();
    say("");
    try {
      if (!current) await refresh(); // typed just now: copy what is in the box after the update, not the old text
      await navigator.clipboard.writeText(box.textContent);
      say("Copied");
    } catch {
      say("Your browser did not allow copying. Select the text above and copy it by hand.", true);
    }
  });
  openBtn.addEventListener("click", async (e) => {
    e.currentTarget.blur();
    say("");
    clearTimeout(timer);
    try {
      await fetchReport(true);
      say("Opened in your browser. Press Submit there to send it.");
    } catch {
      say("Cube Timer could not be reached, so nothing was opened. Is the app still running?", true);
    }
  });
  dlg.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", (e) => { e.currentTarget.blur(); dlg.close(); }));
  dlg.addEventListener("close", () => { clearTimeout(timer); seq++; dlg.remove(); });

  document.querySelector("#modal-root").append(dlg);
  dlg.showModal();
  refresh();
}

export function init() {}
