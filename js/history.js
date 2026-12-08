// Undo / redo history.
//
// The history is a list of snapshots of the whole diagram (its saved
// JSON). After each finished change (a shape added, a drag let go, text
// typed) the editor records a snapshot; undo and redo step back and
// forward through the list. Diagrams are small, so whole snapshots are
// simple and cheap, and anything that is saved in the file (including
// the test plan, later) is undone too.

export class History {
  constructor(limit = 200) {
    this.limit = limit;
    this.reset('');
  }

  // Starts a new history whose only entry is `snapshot`.
  reset(snapshot) {
    this.list = [snapshot];
    this.at = 0;
  }

  current() {
    return this.list[this.at];
  }

  // Adds a snapshot after a change. Returns false if nothing changed.
  // A new change after some undos drops the steps that were undone.
  record(snapshot) {
    if (snapshot === this.current()) return false;
    this.list.length = this.at + 1;
    this.list.push(snapshot);
    if (this.list.length > this.limit) this.list.shift();
    this.at = this.list.length - 1;
    return true;
  }

  canUndo() {
    return this.at > 0;
  }

  canRedo() {
    return this.at < this.list.length - 1;
  }

  // Returns the snapshot to go back to, or null if there is none.
  undo() {
    if (!this.canUndo()) return null;
    this.at--;
    return this.current();
  }

  redo() {
    if (!this.canRedo()) return null;
    this.at++;
    return this.current();
  }
}
