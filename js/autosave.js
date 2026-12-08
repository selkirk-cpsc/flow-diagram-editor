// Autosave: keeps the current diagram (with its test plan) in the
// browser's local storage, so a closed tab or a crash does not lose
// work. The next time the editor opens in the same browser, it starts
// with that diagram.
//
// Saved as JSON: { diagram: "<the diagram's .json text>", fileBase,
// dirty, savedAt }. `storage` is window.localStorage (or a stand-in in
// tests).

import { fromJSON } from './model.js';

export const AUTOSAVE_KEY = 'fde.autosave';

// Returns true if it was saved, false if the browser refused (private
// browsing, storage full or turned off).
export function saveDraft(storage, { json, fileBase, dirty }) {
  try {
    storage.setItem(AUTOSAVE_KEY, JSON.stringify({ diagram: json, fileBase, dirty, savedAt: Date.now() }));
    return true;
  } catch {
    return false;
  }
}

// Returns { diagram, fileBase, dirty, savedAt }, or null if there is no
// usable autosaved diagram.
export function loadDraft(storage) {
  try {
    const raw = storage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return {
      diagram: fromJSON(data.diagram),
      fileBase: typeof data.fileBase === 'string' && data.fileBase ? data.fileBase : 'diagram',
      dirty: !!data.dirty,
      savedAt: Number(data.savedAt) || 0,
    };
  } catch {
    return null;
  }
}
