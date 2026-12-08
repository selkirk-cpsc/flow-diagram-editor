// The test plan: a list of tests the student plans for their program,
// each { input, expected, checks } (plain text, may have line breaks).
//
// This module holds the test helpers and lays out the test plan table
// that PDF and PNG exports draw under the diagram. The editor never fills
// in, suggests or checks a test: working out the expected output by hand
// is the point of the exercise.

import { CHAR_W, CM, FONT_SIZE, LINE_H } from './shapes.js';

export const FIELDS = ['input', 'expected', 'checks'];

// The words the assignment sheets use. Keep them.
export const HEADERS = {
  input: 'Input',
  expected: 'Expected output',
  checks: 'What this test checks',
};

export const NEW_DIAGRAM_TESTS = 3;

export function emptyTest() {
  return { input: '', expected: '', checks: '' };
}

export function emptyTests(count = NEW_DIAGRAM_TESTS) {
  return Array.from({ length: count }, emptyTest);
}

export function isEmptyTest(t) {
  return FIELDS.every((f) => !String(t[f] ?? '').trim());
}

// The tests to export: empty rows are left out.
export function filledTests(tests) {
  return (tests || []).filter((t) => !isEmptyTest(t));
}

// ---------------------------------------------------------------- table layout

const PAD_X = 0.2 * CM;
const PAD_Y = 0.15 * CM;
const GAP = 0.8 * CM;            // space between the diagram and the table
const TITLE_GAP = 0.25 * CM;
const MIN_TABLE_W = 17 * CM;     // about the width of a page
const MAX_TABLE_W = 28 * CM;     // wider than this, long lines wrap
const MIN_CHECKS_CHARS = 18;
export const TITLE = 'Test plan';
export const HEADER_FILL = '#EEEEEE';

// Splits text into lines that fit in `chars` characters: at spaces
// where possible, otherwise mid-word. Line breaks the student typed are
// kept.
export function wrapText(text, chars) {
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    let rest = line;
    while (rest.length > chars) {
      let cut = rest.lastIndexOf(' ', chars);
      if (cut <= 0) cut = chars;
      out.push(rest.slice(0, cut).trimEnd());
      rest = rest.slice(cut).replace(/^ /, '');
    }
    out.push(rest);
  }
  return out;
}

const longest = (text) => Math.max(0, ...String(text ?? '').split('\n').map((l) => l.length));

// Lays out the test plan table below a diagram whose drawing spans
// `bounds` (px). Everything is monospace, like the diagram, so widths
// are exact in every export. Returns null if there is nothing to show.
//
// Result: { box, title, rects: [{x, y, w, h, fill}], lines: [[x1, y1, x2, y2]],
//           texts: [{ text, x, y, bold }] } with y of text = baseline.
export function layoutTestTable(tests, bounds) {
  const rows = filledTests(tests);
  if (!rows.length) return null;

  const diagramW = bounds ? bounds.right - bounds.left : 0;
  const top = (bounds ? bounds.bottom : 0) + GAP;

  // Column widths in characters. The first column holds "Test 1" etc.
  const numChars = `Test ${rows.length}`.length;
  const natural = FIELDS.map((f) => Math.max(
    longest(HEADERS[f]), f === 'checks' ? MIN_CHECKS_CHARS : 0, ...rows.map((t) => longest(t[f])),
  ));
  const cellW = (chars) => chars * CHAR_W + 2 * PAD_X;
  const naturalW = cellW(numChars) + natural.reduce((s, c) => s + cellW(c), 0);
  const width = Math.max(diagramW, MIN_TABLE_W, Math.min(naturalW, MAX_TABLE_W));
  // Centred under the diagram.
  const left = bounds ? (bounds.left + bounds.right) / 2 - width / 2 : 0;

  // Share the width: columns that fit in their share keep their natural
  // width, the rest share what is left. Spare width goes to the last
  // column, which holds normal sentences.
  const avail = width - cellW(numChars) - FIELDS.length * 2 * PAD_X;
  const chars = new Array(FIELDS.length).fill(0);
  let open = [0, 1, 2];
  let room = avail;
  for (;;) {
    const share = room / open.length / CHAR_W;
    const fits = open.filter((i) => natural[i] <= share);
    if (!fits.length) {
      for (const i of open) chars[i] = Math.max(4, Math.floor(share));
      break;
    }
    for (const i of fits) {
      chars[i] = natural[i];
      room -= natural[i] * CHAR_W;
    }
    open = open.filter((i) => !fits.includes(i));
    if (!open.length) break;
  }
  const colW = [cellW(numChars), ...chars.map(cellW)];
  colW[colW.length - 1] += width - colW.reduce((s, w) => s + w, 0);

  const xs = [left];
  for (const w of colW) xs.push(xs[xs.length - 1] + w);

  const texts = [];
  const rects = [];
  const lines = [];
  const titleY = top + FONT_SIZE;
  texts.push({ text: TITLE, x: left, y: titleY, bold: true });

  let y = titleY + TITLE_GAP + 0.25 * FONT_SIZE;
  const tableTop = y;
  const addRow = (cells, bold, fill) => {
    const wrapped = cells.map((c, i) => (i === 0 ? [c] : wrapText(c, chars[i - 1])));
    const h = Math.max(...wrapped.map((w) => w.length)) * LINE_H + 2 * PAD_Y;
    if (fill) rects.push({ x: left, y, w: width, h, fill });
    wrapped.forEach((wl, i) => {
      wl.forEach((text, k) => {
        if (text) texts.push({ text, x: xs[i] + PAD_X, y: y + PAD_Y + k * LINE_H + 0.8 * FONT_SIZE + (LINE_H - FONT_SIZE) / 2, bold });
      });
    });
    y += h;
    lines.push([left, y, left + width, y]);
  };
  lines.push([left, tableTop, left + width, tableTop]);
  addRow(['', ...FIELDS.map((f) => HEADERS[f])], true, HEADER_FILL);
  rows.forEach((t, i) => addRow([`Test ${i + 1}`, ...FIELDS.map((f) => t[f])], false, null));
  for (const x of xs) lines.push([x, tableTop, x, y]);

  return {
    box: { left, top, right: left + width, bottom: y },
    rects,
    lines,
    texts,
  };
}
