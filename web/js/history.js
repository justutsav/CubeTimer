// Undo history for the layout editor. Pure: no DOM, no server.
// It holds snapshots (any value compared with ===; canvas.js passes JSON strings) and a cursor on the current one.
// The caller pushes the state before a change and the state after it; a push equal to the current snapshot is
// ignored, so "after" of one change and "before" of the next are kept once. Keeps the last `limit` steps.
export function createHistory(limit = 100) {
  let states = [];
  let at = -1;
  return {
    push(snapshot) {
      if (at >= 0 && states[at] === snapshot) return;
      states = states.slice(0, at + 1); // a new change drops what could have been redone
      states.push(snapshot);
      if (states.length > limit + 1) states = states.slice(-(limit + 1));
      at = states.length - 1;
    },
    undo() { return at > 0 ? states[--at] : null; },
    redo() { return at < states.length - 1 ? states[++at] : null; },
    canUndo: () => at > 0,
    canRedo: () => at < states.length - 1,
    clear() { states = []; at = -1; },
  };
}
