export const state = {
  tab: "timer",
  profileId: null,
  sessionId: null, // this run's session of the current profile; null until its first solve
  sessions: [], // every profile's sessions (the Move-to list needs them all)
  profiles: [],
  selected: new Set(), // solve ids ticked on the Solves tab
  solves: [], // this run's session of the current profile (the timer view)
  shown: [], // the rows of the Solves tab, picked by #solves-scope
  summary: {},
  scramble: "",
  timer: "idle", // idle | holding | armed | running
  holdTimer: null,
  t0: 0,
  startedAt: 0,
};

export const canvasState = { layouts: [], presets: [], activeId: null, boxes: [], editing: false };
