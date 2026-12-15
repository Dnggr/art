/**
 * history.js
 * A generic undo/redo stack. Each "state" is just a plain object the caller
 * defines (for the studio engine: a copy of the effect's params).
 * We snapshot on discrete, deliberate actions only (slider released,
 * preset applied, randomize, reset) -- NEVER on every slider tick.
 *
 * PROBLEM: if we pushed a snapshot on every 'input' event while dragging a
 * slider, undo would be useless (hundreds of near-identical micro-states
 * between "undo" and anything meaningful).
 * SOLUTION: tool code pushes to history on 'change' (fires once, when the
 * user releases the slider/finishes the drag) while using 'input' only to
 * re-render the live preview. See studio-engine.js (commit()) for where that split
 * happens.
 *
 * PROBLEM: an unbounded stack grows forever on a long session.
 * SOLUTION: cap the stack at MAX_ENTRIES and drop the oldest entry once the
 * cap is hit -- undo history doesn't need to go back forever, just far
 * enough to recover from recent mistakes.
 */
window.PF = window.PF || {};

PF.History = class History {
  constructor(maxEntries = 25) {
    this.maxEntries = maxEntries;
    this.stack = [];
    this.index = -1; // points at the currently-applied state
  }

  /** Push a new state, discarding any "future" redo states beyond it. */
  push(state) {
    this.stack = this.stack.slice(0, this.index + 1);
    this.stack.push(state);
    if (this.stack.length > this.maxEntries) {
      this.stack.shift();
    } else {
      this.index++;
    }
    // When we shift() the array shrinks, so index effectively stays put
    // relative to the new front -- recompute defensively either way:
    this.index = this.stack.length - 1;
  }

  canUndo() { return this.index > 0; }
  canRedo() { return this.index < this.stack.length - 1; }

  undo() {
    if (!this.canUndo()) return null;
    this.index--;
    return this.stack[this.index];
  }

  redo() {
    if (!this.canRedo()) return null;
    this.index++;
    return this.stack[this.index];
  }

  current() {
    return this.index >= 0 ? this.stack[this.index] : null;
  }

  clear(initialState) {
    this.stack = initialState ? [initialState] : [];
    this.index = this.stack.length - 1;
  }
};
