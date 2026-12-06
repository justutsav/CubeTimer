export function fmt(ms, decimals = 2) {
  if (ms === null || ms === undefined) return "—";
  if (ms === "DNF") return "DNF";
  const neg = ms < 0;
  ms = Math.abs(ms);
  const f = 10 ** (3 - decimals);
  const t = Math.floor(ms / f) * f; // truncate like WCA displays
  const m = Math.floor(t / 60000);
  const s = ((t % 60000) / 1000).toFixed(decimals);
  return (neg ? "-" : "") + (m ? `${m}:${s.padStart(decimals + 3, "0")}` : s);
}
export const fmtAvg = (v) => (typeof v === "number" ? fmt(Math.round(v / 10) * 10) : fmt(v)); // averages round, singles truncate
export function fmtSolve(s) {
  if (s.penalty === "DNF") return `DNF(${fmt(s.time_ms)})`;
  if (s.penalty === "+2") return `${fmt(s.time_ms + 2000)}+`;
  return fmt(s.time_ms);
}

/** Header status in plain words: "No cameras", "2 cameras ready", "Recording 1 camera", "Recording 2 of 3 cameras". */
export function camStatus(list) {
  const ready = list.filter((c) => c.online && c.enabled).length, rec = list.filter((c) => c.recording).length;
  const cams = (n) => `${n} camera${n === 1 ? "" : "s"}`;
  if (rec) return rec >= ready ? `Recording ${cams(rec)}` : `Recording ${rec} of ${cams(ready)}`;
  if (!list.length) return "No cameras";
  return ready ? `${cams(ready)} ready` : "No camera ready";
}
