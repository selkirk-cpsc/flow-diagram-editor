// The editor: palette, canvas interaction, text editing, files.

import {
  CHAR_W, CM, FONT_SIZE, LINE_H, SHAPE_TYPES, SIDES, geometry, isContainer, naturalSize, textLines,
} from './shapes.js';
import * as M from './model.js';
import { buildScene, drawOrder, drawScene, el, labelBox, sceneBounds } from './render.js';
import { dragBend, dragSegment } from './routing.js';
import { History } from './history.js';
import { loadDraft, saveDraft } from './autosave.js';
import { FIELDS, HEADERS, filledTests } from './testplan.js';
import { findStart, nextStep, shapeLabel } from './trace.js';
import { exportPDF, exportPNG, exportSVG, exportTikZ, readDiagramFile } from './export.js';

const PALETTE = ['startstop', 'process', 'io', 'decision', 'loopbody', 'function'];
const SNAP = 6;              // screen px: snap centres that are this close
const GRID = 0.5 * CM;       // the background dots; shapes snap to them
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;

const $ = (id) => document.getElementById(id);
const svg = $('canvas');
const content = $('content');
const overlay = $('overlay');
const wrap = $('canvas-wrap');
const textEditor = $('text-editor');

const state = {
  diagram: M.emptyDiagram(),
  scene: null,
  selected: null,       // { kind: 'shape' | 'arrow', id }
  hover: null,          // shape id under the pointer
  drag: null,           // current pointer action
  editing: null,        // { kind, id, original } while typing
  guides: [],
  snapGrid: false,      // "Snap to grid" button
  demo: false,          // "Demo mode" button: projector display
  panel: null,          // right-hand panel: null (closed), 'tests' or 'trace'
  // Trace mode: the steps so far, each { shape, via (arrow id), values
  // (one per variable), output }, and the variables' names. `view` is a
  // step clicked in the table to look at it again.
  trace: { steps: [], vars: [], view: null },
  view: { x: 0, y: 0, zoom: 1.5 },
  dirty: false,
  fileBase: 'diagram',
};

// ---------------------------------------------------------------- view

function viewSize() {
  return { w: wrap.clientWidth, h: wrap.clientHeight };
}

function applyView() {
  const { w, h } = viewSize();
  const { x, y, zoom } = state.view;
  svg.setAttribute('viewBox', `${x} ${y} ${w / zoom} ${h / zoom}`);
  // The dots are the grid, so they move and scale with the diagram.
  // Zoomed far out, show every 2nd or 4th dot so they do not crowd.
  let step = GRID * zoom;
  while (step < 12) step *= 2;
  wrap.style.backgroundSize = `${step}px ${step}px`;
  wrap.style.backgroundPosition = `${-mod(x * zoom, step) - step / 2}px ${-mod(y * zoom, step) - step / 2}px`;
  $('zoom-level').textContent = `${Math.round(zoom * 100)}%`;
  if (state.editing) positionEditor();
}

const mod = (a, b) => ((a % b) + b) % b;

function toWorld(clientX, clientY) {
  const r = svg.getBoundingClientRect();
  return { x: state.view.x + (clientX - r.left) / state.view.zoom, y: state.view.y + (clientY - r.top) / state.view.zoom };
}

function toScreen(x, y) {
  return { x: (x - state.view.x) * state.view.zoom, y: (y - state.view.y) * state.view.zoom };
}

function zoomAt(factor, clientX, clientY) {
  const before = toWorld(clientX, clientY);
  state.view.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, state.view.zoom * factor));
  const r = svg.getBoundingClientRect();
  state.view.x = before.x - (clientX - r.left) / state.view.zoom;
  state.view.y = before.y - (clientY - r.top) / state.view.zoom;
  applyView();
  renderOverlay();
}

function zoomCentre(factor) {
  const r = svg.getBoundingClientRect();
  zoomAt(factor, r.left + r.width / 2, r.top + r.height / 2);
}

function fitView() {
  const { w, h } = viewSize();
  const b = state.scene && sceneBounds(state.scene);
  if (!b) {
    state.view = { zoom: 1.5, x: -w / 2 / 1.5, y: -1.5 * CM };
  } else {
    const pad = 1 * CM;
    const bw = b.right - b.left + 2 * pad;
    const bh = b.bottom - b.top + 2 * pad;
    // In demo mode the diagram fills the screen, however big that makes it.
    const most = state.demo ? MAX_ZOOM : 2;
    const zoom = Math.min(most, Math.max(MIN_ZOOM, Math.min(w / bw, h / bh)));
    state.view = {
      zoom,
      x: (b.left + b.right) / 2 - w / 2 / zoom,
      y: (b.top + b.bottom) / 2 - h / 2 / zoom,
    };
  }
  applyView();
  renderOverlay();
}

// Scrolls so that a box (world coords) is on screen.
function ensureVisible(box) {
  const { w, h } = viewSize();
  const v = state.view;
  const pad = 20 / v.zoom;
  const vw = w / v.zoom;
  const vh = h / v.zoom;
  if (box.left - pad < v.x) v.x = box.left - pad;
  else if (box.right + pad > v.x + vw) v.x = box.right + pad - vw;
  if (box.top - pad < v.y) v.y = box.top - pad;
  else if (box.bottom + pad > v.y + vh) v.y = box.bottom + pad - vh;
  applyView();
}

// ---------------------------------------------------------------- render

function render() {
  state.scene = buildScene(state.diagram, { demo: state.demo });
  content.replaceChildren();
  drawScene(content, state.scene, { interactive: true });
  if (state.editing) {
    const attr = state.editing.kind === 'shape' ? 'data-shape' : 'data-arrow';
    content.querySelector(`[${attr}="${CSS.escape(state.editing.id)}"]`)?.classList.add('editing');
  }
  renderOverlay();
  updateToolbar();
}

function changed() {
  record();
  render();
}

// ---------------------------------------------------------------- undo / redo

const history = new History();

// Adds the diagram to the undo history if it changed since the last
// record. Called when a change is finished (not on every step of a drag
// or every key typed), so one undo takes back one whole action.
function record() {
  if (history.record(M.toJSON(state.diagram))) state.dirty = true;
  if (state.panel === 'trace') renderTrace();
  updateToolbar();
  autosaveSoon();
}

// ---------------------------------------------------------------- autosave

// The diagram is saved in the browser shortly after each change (and
// right away when the tab is closed or hidden), so closing the tab does
// not lose work. The next visit in the same browser starts with it.
const AUTOSAVE_DELAY = 500;
let autosaveTimer = null;
let autosaveWarned = false;

function autosaveNow() {
  clearTimeout(autosaveTimer);
  autosaveTimer = null;
  const ok = saveDraft(localStorage, { json: M.toJSON(state.diagram), fileBase: state.fileBase, dirty: state.dirty });
  if (!ok && !autosaveWarned) {
    autosaveWarned = true;
    toast('This browser is not keeping your work. Click Save… to keep a copy.');
  }
}

function autosaveSoon() {
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(autosaveNow, AUTOSAVE_DELAY);
}

window.addEventListener('pagehide', autosaveNow);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') autosaveNow();
});

function undoRedo(redo) {
  commitEdit();
  if (state.drag) return;
  const snapshot = redo ? history.redo() : history.undo();
  if (snapshot === null) return;
  state.diagram = M.fromJSON(snapshot);
  const sel = state.selected;
  if (sel && !(sel.kind === 'shape' ? M.findShape(state.diagram, sel.id) : M.findArrow(state.diagram, sel.id))) {
    state.selected = null;
  }
  state.hover = null;
  state.dirty = true;
  render();
  renderTests();
  if (state.panel === 'trace') renderTrace();
  autosaveSoon();
}

function sceneArrow(id) {
  return state.scene.arrows.find((a) => a.arrow.id === id);
}

function renderOverlay() {
  overlay.replaceChildren();
  const z = state.view.zoom;
  const sel = state.selected;
  const drag = state.drag;

  if (sel?.kind === 'shape' && state.scene.geo.has(sel.id)) {
    const b = state.scene.geo.get(sel.id).box;
    const pad = 5 / z;
    el('rect', {
      class: 'sel-box',
      x: b.left - pad, y: b.top - pad,
      width: b.right - b.left + 2 * pad, height: b.bottom - b.top + 2 * pad,
      'stroke-width': 1.5 / z, 'stroke-dasharray': `${5 / z} ${4 / z}`,
    }, overlay);
    // Corner handles for resizing.
    if (!drag || drag.kind === 'resize') {
      const size = 9 / z;
      for (const [corner, x, y] of [
        ['nw', b.left - pad, b.top - pad], ['ne', b.right + pad, b.top - pad],
        ['sw', b.left - pad, b.bottom + pad], ['se', b.right + pad, b.bottom + pad],
      ]) {
        el('rect', {
          class: `handle handle-${corner}`, 'data-handle': corner,
          x: x - size / 2, y: y - size / 2, width: size, height: size, 'stroke-width': 1.5 / z,
        }, overlay);
      }
    }
  }
  if (sel?.kind === 'arrow') {
    const a = sceneArrow(sel.id);
    if (a) {
      el('polyline', {
        class: 'sel-arrow', points: a.points.map((p) => `${p.x},${p.y}`).join(' '), 'stroke-width': 8 / z,
      }, overlay);
      bendHandles(a.points, z);
    }
  }

  // Trace mode: the current shape, and the arrow taken to reach it.
  const step = traceHighlight();
  if (step) {
    const via = step.via && sceneArrow(step.via);
    if (via) {
      el('polyline', {
        class: 'trace-arrow', points: via.points.map((p) => `${p.x},${p.y}`).join(' '), 'stroke-width': 7 / z,
      }, overlay);
    }
    const g = state.scene.geo.get(step.shape);
    if (g) {
      const b = g.box;
      const pad = 6 / z;
      el('rect', {
        class: 'trace-box', x: b.left - pad, y: b.top - pad, rx: 6 / z,
        width: b.right - b.left + 2 * pad, height: b.bottom - b.top + 2 * pad, 'stroke-width': 4 / z,
      }, overlay);
    }
  }

  for (const g of state.guides) {
    const { w, h } = viewSize();
    const v = state.view;
    const attrs = g.axis === 'x'
      ? { x1: g.at, x2: g.at, y1: v.y, y2: v.y + h / z }
      : { y1: g.at, y2: g.at, x1: v.x, x2: v.x + w / z };
    el('line', { class: 'guide', ...attrs, 'stroke-width': 1 / z }, overlay);
  }

  // Connection dots: on every shape while drawing an arrow, otherwise on
  // the shape under the pointer and the selected shape.
  let portShapes;
  if (drag?.kind === 'connect') portShapes = state.diagram.shapes.map((s) => s.id);
  else if ((drag?.kind === 'move' || drag?.kind === 'resize' || drag?.kind === 'bend') && drag.moved) portShapes = [];
  else portShapes = [...new Set([state.hover, sel?.kind === 'shape' ? sel.id : null].filter(Boolean))];

  if (drag?.kind === 'connect' && drag.target && !drag.target.side) {
    const b = state.scene.geo.get(drag.target.id)?.box;
    if (b) {
      const pad = 4 / z;
      el('rect', {
        class: 'shape-target', x: b.left - pad, y: b.top - pad,
        width: b.right - b.left + 2 * pad, height: b.bottom - b.top + 2 * pad, 'stroke-width': 2 / z,
      }, overlay);
    }
  }

  for (const id of portShapes) {
    const g = state.scene.geo.get(id);
    // Loop bodies are boundaries: arrows go to the shapes inside them.
    if (!g || isContainer(g.shape)) continue;
    for (const side of SIDES) {
      const p = g.ports[side];
      const isTarget = drag?.kind === 'connect' && drag.target?.id === id && drag.target?.side === side;
      el('circle', {
        class: 'port' + (isTarget ? ' target' : ''),
        cx: p.x, cy: p.y, r: 5.5 / z, 'stroke-width': 1.5 / z,
        'data-port': `${id}:${side}`,
      }, overlay);
    }
  }

  if (drag?.kind === 'connect' && drag.moved) {
    const p = state.scene.geo.get(drag.from)?.ports[drag.side];
    if (p) {
      el('line', {
        class: 'connect-line', x1: p.x, y1: p.y, x2: drag.cur.x, y2: drag.cur.y,
        'stroke-width': 1.5 / z, 'stroke-dasharray': `${5 / z} ${4 / z}`,
      }, overlay);
    }
  }

  if (drag?.kind === 'palette' && drag.at) {
    const ghost = el('g', { class: 'ghost' }, overlay);
    const d = M.emptyDiagram();
    M.addShape(d, drag.type, drag.at.x, drag.at.y, '');
    drawScene(ghost, buildScene(d));
  }
}

// Handles on the selected arrow: a square in the middle of each line
// (drag it sideways to move the line) and a circle on each corner (drag
// it anywhere to move the corner).
function bendHandles(pts, z) {
  for (let k = 0; k + 1 < pts.length; k++) {
    const p = pts[k];
    const q = pts[k + 1];
    if (Math.abs(q.x - p.x) + Math.abs(q.y - p.y) < 30 / z) continue;   // too short to grab
    const size = 9 / z;
    const vertical = Math.abs(p.x - q.x) < 0.5;
    el('rect', {
      class: 'seg-handle ' + (vertical ? 'seg-v' : 'seg-h'), 'data-seg': k,
      x: (p.x + q.x) / 2 - size / 2, y: (p.y + q.y) / 2 - size / 2,
      width: size, height: size, 'stroke-width': 1.5 / z,
    }, overlay);
  }
  for (let k = 1; k < pts.length - 1; k++) {
    el('circle', {
      class: 'bend-handle', 'data-bend': k, cx: pts[k].x, cy: pts[k].y, r: 5.5 / z, 'stroke-width': 1.5 / z,
    }, overlay);
  }
}

// Snaps a dragged corner or line so it lines up with the arrow's other
// corners, its ends, or a shape's centre; otherwise to the grid.
function snapBend(p, points, skip) {
  const targets = [
    ...points.filter((_, i) => !skip.includes(i)),
    ...state.diagram.shapes.map((s) => ({ x: s.x, y: s.y })),
  ];
  return snapPoint(p, targets);
}

// Snaps a point: each of x and y lines up with the nearest target close
// by (shown with a pink guide line), or else, with Snap to grid on, goes
// to the nearest grid dot.
function snapPoint(p, targets) {
  const tol = SNAP / state.view.zoom;
  let bestX = null;
  let bestY = null;
  for (const t of targets) {
    if (Math.abs(t.x - p.x) <= tol && (bestX === null || Math.abs(t.x - p.x) < Math.abs(bestX - p.x))) bestX = t.x;
    if (Math.abs(t.y - p.y) <= tol && (bestY === null || Math.abs(t.y - p.y) < Math.abs(bestY - p.y))) bestY = t.y;
  }
  const guides = [];
  if (bestX !== null) guides.push({ axis: 'x', at: bestX });
  if (bestY !== null) guides.push({ axis: 'y', at: bestY });
  const grid = (v) => (state.snapGrid ? snapToGrid(v) : v);
  return { x: bestX ?? grid(p.x), y: bestY ?? grid(p.y), guides };
}

function snapToGrid(v) {
  return Math.round(v / GRID) * GRID;
}

function updateToolbar() {
  const sel = state.selected;
  const shape = sel?.kind === 'shape' ? M.findShape(state.diagram, sel.id) : null;
  const arrow = sel?.kind === 'arrow' ? M.findArrow(state.diagram, sel.id) : null;
  const fromDecision = arrow && M.findShape(state.diagram, arrow.from)?.type === 'decision';
  const decisionWithArrows = shape?.type === 'decision' && M.outgoing(state.diagram, shape.id).length > 0;

  // The Edit panel shows only the buttons that apply to the selected item.
  $('btn-undo').disabled = !history.canUndo();
  $('btn-redo').disabled = !history.canRedo();
  $('edit-empty').hidden = !!sel;
  $('btn-edit').textContent = arrow ? 'Edit label' : 'Edit text';
  $('btn-edit').hidden = !sel || fromDecision;
  $('btn-delete').hidden = !sel;
  $('btn-swap').hidden = !(fromDecision || decisionWithArrows);
  $('btn-auto').hidden = !arrow;
  $('btn-fit-size').hidden = !shape;
  $('btn-fit-size').disabled = !(shape && shape.w);
  $('btn-auto').disabled = !(arrow && (arrow.fromSide || arrow.toSide || arrow.bends));

  // The hint bar: what to do with the mouse, then the keys that work
  // right now. Help has the full list of keys.
  let hint;
  let keys;
  const inTestPlan = document.activeElement?.closest?.('#test-rows textarea');
  const inTrace = document.activeElement?.closest?.('#tab-trace textarea, #tab-trace input');
  const tracing = state.panel === 'trace' && state.trace.steps.length > 0;
  const traceNextKind = tracing ? nextStep(state.diagram, state.trace.steps.at(-1).shape).kind : null;
  const atDecision = traceNextKind === 'decision';
  if (state.editing) {
    hint = state.editing.kind === 'shape' ? 'Type the text.' : 'Type the label.';
    keys = state.editing.kind === 'shape'
      ? [['Shift+Enter', 'new line'], ['Enter', 'done'], ['Esc', 'cancel']]
      : [['Enter', 'done'], ['Esc', 'cancel']];
  } else if (inTrace) {
    hint = 'Type the value at this step. Leave it empty if it did not change. A grey ? means no value yet.';
    keys = [['Tab', 'next box'], ['Shift+Tab', 'back']];
  } else if (tracing && !sel) {
    hint = atDecision ? 'Is the condition True or False?' : 'The highlighted shape is the current step.';
    if (atDecision) keys = [['T', 'True'], ['F', 'False'], ['PgUp', 'back']];
    else if (traceNextKind === 'end') keys = [['PgUp', 'back']];
    else keys = [['PgDn', 'next'], ['PgUp', 'back']];
  } else if (inTestPlan) {
    hint = 'Write the test. Write the output exactly as the program prints it.';
    keys = [['Tab', 'next box'], ['Shift+Tab', 'back'], ['Enter', 'new line']];
  } else if (fromDecision) {
    hint = 'Double-click the arrow to swap True and False. Drag a square or a circle to move its lines.';
    keys = [['Delete', 'delete'], ['Esc', 'unselect']];
  } else if (arrow) {
    hint = 'Double-click the arrow to add a label. Drag a square or a circle to move its lines.';
    keys = [['Delete', 'delete'], ['Esc', 'unselect']];
  } else if (shape && isContainer(shape)) {
    hint = 'Drag a corner to resize. Shapes inside move with it.';
    keys = [['Enter', 'label'], ['Arrows', 'move'], [`${CTRL}+D`, 'copy'], ['Delete', 'delete']];
  } else if (shape) {
    hint = 'Drag a blue dot to another shape to draw an arrow. Drag a corner to resize.';
    keys = [['Enter', 'type'], ['Arrows', 'move'], [`${CTRL}+D`, 'copy'], ['Delete', 'delete']];
  } else if (!state.diagram.shapes.length) {
    hint = 'Click a shape on the left (or drag it here) to add it to your diagram.';
    keys = [['?', 'help and all keys']];
  } else {
    hint = 'Click a shape to select it. Drag the background to move around.';
    keys = [['Arrows', 'move around'], ['+ / −', 'zoom'], [`${CTRL}+Z`, 'undo'], ['?', 'all keys']];
  }
  $('hint-text').textContent = hint;
  const list = $('hint-keys');
  list.replaceChildren();
  for (const [k, what] of keys) {
    const item = document.createElement('span');
    item.className = 'hint-key';
    const kbd = document.createElement('kbd');
    kbd.textContent = k;
    item.append(kbd, ` ${what}`);
    list.append(item);
  }
}

// Mac keyboards use ⌘ where others use Ctrl.
const CTRL = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl';

// ---------------------------------------------------------------- messages

let toastTimer = null;
function toast(message) {
  const t = $('toast');
  t.textContent = message;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4000);
}

// ---------------------------------------------------------------- shapes

// The shape at a point: the topmost drawn, so shapes inside a loop body
// win over the loop body, and inner loop bodies over outer ones.
function shapeAt(p, pad = 0) {
  const order = drawOrder(state.scene);
  for (let i = order.length - 1; i >= 0; i--) {
    const b = order[i].box;
    if (p.x >= b.left - pad && p.x <= b.right + pad && p.y >= b.top - pad && p.y <= b.bottom + pad) return order[i].shape;
  }
  return null;
}

// Shapes whose centre is inside a loop body (including nested loop
// bodies and their contents). They move with it.
function contents(container) {
  const b = state.scene.geo.get(container.id).box;
  return state.diagram.shapes.filter((s) =>
    s.id !== container.id && s.x > b.left && s.x < b.right && s.y > b.top && s.y < b.bottom);
}

// Snaps a shape's centre so it lines up with other shapes' centres, or
// else to the grid (if Snap to grid is on).
function snapCentre(x, y, exclude = new Set()) {
  const targets = state.diagram.shapes.filter((s) => !exclude.has(s.id));
  return snapPoint({ x, y }, targets);
}

function boxesOverlap(a, b, gap) {
  return a.left < b.right + gap && a.right + gap > b.left && a.top < b.bottom + gap && a.bottom + gap > b.top;
}

function newShapeText(type) {
  if (type === 'startstop' && state.diagram.shapes.some((s) => s.type === 'startstop' && /^start$/i.test(s.text.trim()))) {
    return 'Stop';
  }
  return SHAPE_TYPES[type].defaultText;
}

// Where to put a shape added by clicking the palette: inside the
// selected loop body, under the selected shape, or in the middle of
// the screen.
function defaultPosition(type, text) {
  const sel = state.selected?.kind === 'shape' ? M.findShape(state.diagram, state.selected.id) : null;
  const probe = geometry({ type, x: 0, y: 0, text, ...SHAPE_TYPES[type].defaultSize });
  let x;
  let y;
  if (sel && isContainer(sel) && !SHAPE_TYPES[type].container) {
    x = sel.x;
    y = geometry(sel).box.top + 0.8 * CM + probe.H / 2;
  } else if (sel) {
    x = sel.x;
    y = geometry(sel).box.bottom + 1 * CM + probe.H / 2;
  } else {
    const { w, h } = viewSize();
    const v = state.view;
    x = v.x + w / 2 / v.zoom;
    y = state.diagram.shapes.length ? v.y + h / 2 / v.zoom : v.y + 2 * CM;
    if (state.snapGrid) x = snapToGrid(x);
  }
  // On a grid dot (rounding down would bring it closer to the shape above).
  if (state.snapGrid) y = Math.ceil(y / GRID - 0.01) * GRID;
  // Move down until it does not overlap another shape. Loop bodies are
  // boundaries, so shapes may go inside them.
  const others = state.diagram.shapes.filter((s) => !isContainer(s));
  for (let i = 0; i < 100; i++) {
    const box = geometry({ type, x, y, text, ...SHAPE_TYPES[type].defaultSize }).box;
    if (!others.some((s) => boxesOverlap(geometry(s).box, box, 0.3 * CM))) break;
    y += GRID;
  }
  return { x, y };
}

function addNewShape(type, at) {
  commitEdit();
  const text = newShapeText(type);
  const { x, y } = at ?? defaultPosition(type, text);
  const shape = M.addShape(state.diagram, type, x, y, text);
  state.selected = { kind: 'shape', id: shape.id };
  changed();
  ensureVisible(state.scene.geo.get(shape.id).box);
  startEdit('shape', shape.id, true);
}

// ---------------------------------------------------------------- nudge, copy and paste

// A shape and, for a loop body, everything inside it.
function groupOf(shape) {
  return isContainer(shape) ? [shape, ...contents(shape)] : [shape];
}

// Moves the selected shape (with a loop body's contents, and hand-bent
// arrows between moved shapes) by dx, dy. Holding an arrow key repeats
// this; the undo step is recorded when the key is let go.
function nudgeSelected(dx, dy) {
  const shape = state.selected?.kind === 'shape' && M.findShape(state.diagram, state.selected.id);
  if (!shape) return false;
  const group = groupOf(shape);
  const ids = new Set(group.map((g) => g.id));
  for (const g of group) {
    g.x += dx;
    g.y += dy;
  }
  if (state.snapGrid) {
    // Keep the moved shape on a grid dot; its contents move the same way.
    const ox = snapToGrid(shape.x) - shape.x;
    const oy = snapToGrid(shape.y) - shape.y;
    for (const g of group) {
      g.x += ox;
      g.y += oy;
    }
    dx += ox;
    dy += oy;
  }
  for (const a of state.diagram.arrows) {
    if (a.bends && ids.has(a.from) && ids.has(a.to)) a.bends = a.bends.map((q) => ({ x: q.x + dx, y: q.y + dy }));
  }
  state.dirty = true;
  render();
  ensureVisible(state.scene.geo.get(shape.id).box);
  autosaveSoon();
  return true;
}

// The editor's own clipboard: copies of shapes and the arrows between them.
let clipboard = null;

function copySelected() {
  const shape = state.selected?.kind === 'shape' && M.findShape(state.diagram, state.selected.id);
  if (!shape) return false;
  const group = groupOf(shape);
  const ids = new Set(group.map((g) => g.id));
  clipboard = {
    shapes: structuredClone(group),
    arrows: structuredClone(state.diagram.arrows.filter((a) => ids.has(a.from) && ids.has(a.to))),
    pasted: 0,
  };
  return true;
}

// Pastes the copied shapes a little below and to the right of the
// original (further each time), and selects the pasted shape.
function paste() {
  if (!clipboard) return false;
  commitEdit();
  clipboard.pasted++;
  const off = clipboard.pasted * 2 * GRID;
  const newId = new Map();
  for (const c of clipboard.shapes) {
    const s = M.addShape(state.diagram, c.type, c.x + off, c.y + off, c.text);
    delete s.w;
    delete s.h;
    if (c.w) Object.assign(s, { w: c.w, h: c.h });
    newId.set(c.id, s.id);
  }
  for (const c of clipboard.arrows) {
    const a = M.addArrow(state.diagram, newId.get(c.from), newId.get(c.to), c.fromSide, c.toSide);
    a.label = c.label;
    if (c.bends) a.bends = c.bends.map((q) => ({ x: q.x + off, y: q.y + off }));
  }
  state.selected = { kind: 'shape', id: newId.get(clipboard.shapes[0].id) };
  changed();
  ensureVisible(state.scene.geo.get(state.selected.id).box);
  return true;
}

function deleteSelected() {
  const sel = state.selected;
  if (!sel) return;
  if (sel.kind === 'shape') M.removeShape(state.diagram, sel.id);
  else M.removeArrow(state.diagram, sel.id);
  state.selected = null;
  state.hover = null;
  changed();
}

function swapSelected() {
  const sel = state.selected;
  if (!sel) return;
  const decisionId = sel.kind === 'shape' ? sel.id : M.findArrow(state.diagram, sel.id)?.from;
  if (!decisionId) return;
  M.swapTrueFalse(state.diagram, decisionId);
  changed();
}

function resetSizeSelected() {
  const shape = state.selected?.kind === 'shape' && M.findShape(state.diagram, state.selected.id);
  if (!shape) return;
  delete shape.w;
  delete shape.h;
  Object.assign(shape, SHAPE_TYPES[shape.type].defaultSize);
  changed();
}

function autoRouteSelected() {
  const arrow = state.selected?.kind === 'arrow' && M.findArrow(state.diagram, state.selected.id);
  if (!arrow) return;
  arrow.fromSide = null;
  arrow.toSide = null;
  delete arrow.bends;
  changed();
}

// ---------------------------------------------------------------- text editing

function startEdit(kind, id, selectAll = false) {
  commitEdit();
  const obj = kind === 'shape' ? M.findShape(state.diagram, id) : M.findArrow(state.diagram, id);
  if (!obj) return;
  if (kind === 'arrow' && M.findShape(state.diagram, obj.from)?.type === 'decision') return;
  state.editing = { kind, id, original: kind === 'shape' ? obj.text : obj.label };
  state.selected = { kind, id };
  textEditor.value = state.editing.original;
  textEditor.hidden = false;
  render();
  positionEditor();
  textEditor.focus();
  if (selectAll) textEditor.select();
  else textEditor.setSelectionRange(textEditor.value.length, textEditor.value.length);
}

function positionEditor() {
  const ed = state.editing;
  if (!ed) return;
  const z = state.view.zoom;
  const lines = textLines(textEditor.value);
  const chars = Math.max(1, ...lines.map((l) => l.length)) + 1;
  const w = chars * CHAR_W * z;
  const h = lines.length * LINE_H * z;
  let left;
  let top;
  const shape = ed.kind === 'shape' ? M.findShape(state.diagram, ed.id) : null;
  textEditor.style.textAlign = shape && !isContainer(shape) ? 'center' : 'left';
  if (shape && isContainer(shape)) {
    // Loop body label: top-left corner.
    const first = state.scene.geo.get(shape.id).text[0];
    const c = toScreen(first.x, first.y - 0.8 * FONT_SIZE);
    left = c.x;
    top = c.y - (LINE_H - FONT_SIZE) * z / 2;
  } else if (shape) {
    const c = toScreen(shape.x, shape.y);
    left = c.x - w / 2;
    top = c.y - h / 2;
  } else {
    const a = sceneArrow(ed.id);
    if (!a) return;
    let p;
    if (a.label) {
      const b = labelBox(a.label);
      p = { x: b.left, y: (b.top + b.bottom) / 2 };
    } else {
      // Middle of the longest segment.
      let best = 0;
      for (let i = 1; i < a.points.length; i++) {
        const q = a.points[i - 1];
        const r = a.points[i];
        const len = Math.abs(r.x - q.x) + Math.abs(r.y - q.y);
        if (len > best) { best = len; p = { x: (q.x + r.x) / 2 + 6, y: (q.y + r.y) / 2 }; }
      }
    }
    const c = toScreen(p.x, p.y);
    left = c.x;
    top = c.y - h / 2;
  }
  Object.assign(textEditor.style, {
    left: `${left}px`,
    top: `${top}px`,
    width: `${w}px`,
    height: `${h}px`,
    fontSize: `${FONT_SIZE * z}px`,
    lineHeight: `${LINE_H * z}px`,
  });
}

function applyEditorText() {
  const ed = state.editing;
  if (!ed) return;
  if (ed.kind === 'shape') {
    const s = M.findShape(state.diagram, ed.id);
    if (s) s.text = textEditor.value;
  } else {
    const a = M.findArrow(state.diagram, ed.id);
    if (a) a.label = textEditor.value.replace(/\s*\n\s*/g, ' ');
  }
}

function finishEdit(keep) {
  const ed = state.editing;
  if (!ed) return;
  if (!keep) textEditor.value = ed.original;
  applyEditorText();
  state.editing = null;
  textEditor.hidden = true;
  record();
  render();
}

function commitEdit() { finishEdit(true); }

textEditor.addEventListener('input', () => {
  if (state.editing?.kind === 'arrow' && textEditor.value.includes('\n')) {
    textEditor.value = textEditor.value.replace(/\n/g, '');
  }
  applyEditorText();
  render();
  positionEditor();
  autosaveSoon();
});

textEditor.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    commitEdit();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    finishEdit(false);
  }
});

textEditor.addEventListener('blur', () => commitEdit());

// ---------------------------------------------------------------- canvas pointer input

function connectTarget(e) {
  const hit = document.elementFromPoint(e.clientX, e.clientY);
  const port = hit?.closest?.('[data-port]');
  if (port) {
    const [id, side] = port.dataset.port.split(':');
    return { id, side };
  }
  const s = shapeAt(toWorld(e.clientX, e.clientY), 8 / state.view.zoom);
  return s && !isContainer(s) ? { id: s.id, side: null } : null;
}

// Double-clicks are detected here rather than with the dblclick event:
// the canvas is redrawn on every click, so the element under the first
// click is gone by the second and the browser's dblclick goes astray.
let lastDown = null;

function onDoubleClick(shapeEl, arrowEl) {
  if (shapeEl) {
    startEdit('shape', shapeEl.dataset.shape);
  } else if (arrowEl) {
    const arrow = M.findArrow(state.diagram, arrowEl.dataset.arrow);
    if (M.findShape(state.diagram, arrow.from)?.type === 'decision') {
      M.swapTrueFalse(state.diagram, arrow.from);
      changed();
    } else {
      startEdit('arrow', arrow.id);
    }
  }
}

svg.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 && e.button !== 1) return;
  commitEdit();
  const p = toWorld(e.clientX, e.clientY);
  const bendEl = e.target.closest('[data-bend], [data-seg]');
  if (bendEl && e.button === 0 && state.selected?.kind === 'arrow') {
    // Move a corner or a line of the selected arrow. The new path is
    // worked out from the path at the start of the drag each time.
    const a = sceneArrow(state.selected.id);
    state.drag = {
      kind: 'bend', id: a.arrow.id, start: p, moved: false,
      points: a.points.map((q) => ({ ...q })), fromSide: a.fromSide, toSide: a.toSide,
      bend: 'bend' in bendEl.dataset ? Number(bendEl.dataset.bend) : null,
      seg: 'seg' in bendEl.dataset ? Number(bendEl.dataset.seg) : null,
    };
    svg.setPointerCapture(e.pointerId);
    e.preventDefault();
    return;
  }
  const handle = e.target.closest('[data-handle]');
  if (handle && e.button === 0 && state.selected?.kind === 'shape') {
    // Resize from a corner; the opposite corner stays where it is.
    const corner = handle.dataset.handle;
    const b = state.scene.geo.get(state.selected.id).box;
    const sx = corner.includes('w') ? -1 : 1;
    const sy = corner.includes('n') ? -1 : 1;
    state.drag = {
      kind: 'resize', id: state.selected.id, sx, sy, moved: false,
      fixed: { x: sx < 0 ? b.right : b.left, y: sy < 0 ? b.bottom : b.top },
    };
    svg.setPointerCapture(e.pointerId);
    e.preventDefault();
    return;
  }
  const port = e.target.closest('[data-port]');
  const shapeEl = port ? null : e.target.closest('[data-shape]');
  const arrowEl = e.target.closest('[data-arrow]');

  const key = e.button === 0 ? (shapeEl?.dataset.shape ?? arrowEl?.dataset.arrow ?? null) : null;
  const now = performance.now();
  const isDouble = key !== null && lastDown?.key === key && now - lastDown.t < 500 &&
    Math.hypot(e.clientX - lastDown.x, e.clientY - lastDown.y) < 6;
  lastDown = isDouble ? null : { key, t: now, x: e.clientX, y: e.clientY };
  if (isDouble) {
    e.preventDefault();
    onDoubleClick(shapeEl, arrowEl);
    return;
  }

  if (e.button === 1 || (!port && !shapeEl && !arrowEl)) {
    if (e.button === 0) state.selected = null;
    state.drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: state.view.x, vy: state.view.y };
    svg.classList.add('panning');
    render();
  } else if (port) {
    const [id, side] = port.dataset.port.split(':');
    state.drag = { kind: 'connect', from: id, side, start: p, cur: p, moved: false, target: null };
  } else if (shapeEl) {
    const s = M.findShape(state.diagram, shapeEl.dataset.shape);
    state.selected = { kind: 'shape', id: s.id };
    // A loop body carries the shapes inside it.
    const carried = isContainer(s) ? contents(s).map((c) => ({ shape: c, x: c.x, y: c.y })) : [];
    const exclude = new Set([s.id, ...carried.map((c) => c.shape.id)]);
    // Hand-bent arrows between shapes that all move keep their shape.
    const bent = state.diagram.arrows
      .filter((a) => a.bends && exclude.has(a.from) && exclude.has(a.to))
      .map((a) => ({ arrow: a, bends: a.bends.map((q) => ({ ...q })) }));
    state.drag = {
      kind: 'move', id: s.id, x0: s.x, y0: s.y, dx: s.x - p.x, dy: s.y - p.y,
      sx: e.clientX, sy: e.clientY, moved: false, carried, bent, exclude,
    };
    render();
  } else {
    state.selected = { kind: 'arrow', id: arrowEl.dataset.arrow };
    state.drag = null;
    render();
  }
  if (state.drag) svg.setPointerCapture(e.pointerId);
  e.preventDefault();
});

svg.addEventListener('pointermove', (e) => {
  const drag = state.drag;
  if (!drag) {
    const s = shapeAt(toWorld(e.clientX, e.clientY), 10 / state.view.zoom);
    const id = s?.id ?? null;
    if (id !== state.hover) {
      state.hover = id;
      renderOverlay();
    }
    return;
  }
  const p = toWorld(e.clientX, e.clientY);
  if (drag.kind === 'pan') {
    state.view.x = drag.vx - (e.clientX - drag.sx) / state.view.zoom;
    state.view.y = drag.vy - (e.clientY - drag.sy) / state.view.zoom;
    applyView();
  } else if (drag.kind === 'move') {
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 3) return;
    drag.moved = true;
    const s = M.findShape(state.diagram, drag.id);
    const snapped = snapCentre(p.x + drag.dx, p.y + drag.dy, drag.exclude);
    s.x = snapped.x;
    s.y = snapped.y;
    for (const c of drag.carried) {
      c.shape.x = c.x + s.x - drag.x0;
      c.shape.y = c.y + s.y - drag.y0;
    }
    for (const b of drag.bent) {
      b.arrow.bends = b.bends.map((q) => ({ x: q.x + s.x - drag.x0, y: q.y + s.y - drag.y0 }));
    }
    state.guides = snapped.guides;
    render();
  } else if (drag.kind === 'bend') {
    if (!drag.moved && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) * state.view.zoom < 3) return;
    drag.moved = true;
    const arrow = M.findArrow(state.diagram, drag.id);
    const pts = drag.points;
    let bends;
    if (drag.bend !== null) {
      const k = drag.bend;
      const snapped = snapBend(p, pts, [k - 1, k, k + 1]);
      state.guides = snapped.guides;
      bends = dragBend(pts, k, snapped);
    } else {
      const k = drag.seg;
      const mid = { x: (pts[k].x + pts[k + 1].x) / 2, y: (pts[k].y + pts[k + 1].y) / 2 };
      const snapped = snapBend({ x: mid.x + p.x - drag.start.x, y: mid.y + p.y - drag.start.y }, pts, [k, k + 1]);
      const vertical = Math.abs(pts[k].x - pts[k + 1].x) < 0.5;
      state.guides = snapped.guides.filter((g) => g.axis === (vertical ? 'x' : 'y'));
      bends = dragSegment(pts, drag.fromSide, drag.toSide, k, snapped.x - mid.x, snapped.y - mid.y);
    }
    arrow.fromSide = drag.fromSide;
    arrow.toSide = drag.toSide;
    arrow.bends = bends;
    render();
  } else if (drag.kind === 'resize') {
    drag.moved = true;
    const s = M.findShape(state.diagram, drag.id);
    const nat = naturalSize(s);
    s.w = Math.max(nat.W, (p.x - drag.fixed.x) * drag.sx);
    s.h = Math.max(nat.H, (p.y - drag.fixed.y) * drag.sy);
    s.x = drag.fixed.x + (drag.sx * s.w) / 2;
    s.y = drag.fixed.y + (drag.sy * s.h) / 2;
    render();
  } else if (drag.kind === 'connect') {
    drag.cur = p;
    drag.moved = drag.moved || Math.hypot(p.x - drag.start.x, p.y - drag.start.y) * state.view.zoom > 4;
    const t = connectTarget(e);
    drag.target = t && t.id !== drag.from ? t : null;
    renderOverlay();
  }
});

function endPointer(e) {
  const drag = state.drag;
  if (!drag) return;
  state.drag = null;
  state.guides = [];
  svg.classList.remove('panning');
  if ((drag.kind === 'move' || drag.kind === 'resize' || drag.kind === 'bend') && drag.moved) {
    state.dirty = true;
  } else if (drag.kind === 'connect') {
    if (!drag.moved) {
      state.selected = { kind: 'shape', id: drag.from };
    } else if (e.type === 'pointerup' && drag.target) {
      const problem = M.arrowProblem(state.diagram, drag.from, drag.target.id);
      if (problem) {
        toast(problem);
      } else {
        const arrow = M.addArrow(state.diagram, drag.from, drag.target.id, drag.side, drag.target.side);
        state.selected = { kind: 'arrow', id: arrow.id };
        state.dirty = true;
      }
    } else if (e.type === 'pointerup') {
      toast('To draw an arrow, let go of the mouse on another shape.');
    }
  }
  record();
  render();
}

svg.addEventListener('pointerup', endPointer);
svg.addEventListener('pointercancel', endPointer);
svg.addEventListener('pointerleave', () => {
  if (!state.drag && state.hover) {
    state.hover = null;
    renderOverlay();
  }
});

// Trackpad two-finger scroll and mouse wheel move the view; pinch (or
// Ctrl + wheel) zooms.
svg.addEventListener('wheel', (e) => {
  e.preventDefault();
  const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
  const dx = e.deltaX * scale;
  const dy = e.deltaY * scale;
  if (e.ctrlKey || e.metaKey) {
    zoomAt(Math.min(1.25, Math.max(0.8, Math.pow(1.0018, -dy))), e.clientX, e.clientY);
  } else {
    state.view.x += dx / state.view.zoom;
    state.view.y += dy / state.view.zoom;
    applyView();
  }
}, { passive: false });

// ---------------------------------------------------------------- palette

function paletteIcon(type) {
  const d = M.emptyDiagram();
  const s = M.addShape(d, type, 0, 0, '');
  if (isContainer(s)) Object.assign(s, { w: 3 * CM, h: 1.25 * CM });
  const scene = buildScene(d);
  const b = scene.geo.values().next().value.box;
  const icon = el('svg', { viewBox: `${b.left - 2} ${b.top - 2} ${b.right - b.left + 4} ${b.bottom - b.top + 4}`, 'aria-hidden': 'true' });
  drawScene(icon, scene);
  return icon;
}

function buildPalette() {
  const palette = $('palette');
  for (const type of PALETTE) {
    const btn = document.createElement('button');
    btn.className = 'palette-item';
    btn.title = `Add a ${SHAPE_TYPES[type].name} shape (click, or drag onto the diagram)`;
    const label = document.createElement('span');
    label.textContent = SHAPE_TYPES[type].name;
    btn.append(paletteIcon(type), label);

    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      btn.setPointerCapture(e.pointerId);
      state.drag = { kind: 'palette', type, sx: e.clientX, sy: e.clientY, moved: false, at: null };
    });
    btn.addEventListener('pointermove', (e) => {
      const drag = state.drag;
      if (drag?.kind !== 'palette') return;
      drag.moved = drag.moved || Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6;
      const r = wrap.getBoundingClientRect();
      const over = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if (drag.moved && over) {
        const p = toWorld(e.clientX, e.clientY);
        const snapped = snapCentre(p.x, p.y);
        drag.at = { x: snapped.x, y: snapped.y };
        state.guides = snapped.guides;
      } else {
        drag.at = null;
        state.guides = [];
      }
      renderOverlay();
    });
    const end = (e) => {
      const drag = state.drag;
      if (drag?.kind !== 'palette') return;
      state.drag = null;
      state.guides = [];
      if (e.type === 'pointerup' && !drag.moved) addNewShape(type);
      else if (e.type === 'pointerup' && drag.at) addNewShape(type, drag.at);
      else renderOverlay();
    };
    btn.addEventListener('pointerup', end);
    btn.addEventListener('pointercancel', end);
    // Keyboard: Enter / Space on the button.
    btn.addEventListener('click', (e) => {
      if (e.detail === 0) addNewShape(type);
    });
    palette.appendChild(btn);
  }
}

// ---------------------------------------------------------------- files

function cleanFileName(name, ext) {
  let n = name.trim().replace(/[\\/:*?"<>|]+/g, '-');
  if (n.toLowerCase().endsWith(ext)) n = n.slice(0, -ext.length);
  n = n.replace(/\.+$/, '').trim();
  return (n || 'diagram') + ext;
}

// Asks the student for a file name. Resolves to the name, or null if
// they cancel.
// `tests` shows the "put the test plan under the diagram" checkbox
// (PDF and PNG exports of a diagram with a test plan).
function askFileName(title, ext, note, { tests = false } = {}) {
  const dialog = $('name-dialog');
  const input = $('name-input');
  $('name-tests-row').hidden = !tests;
  $('name-tests').checked = true;
  $('name-title').textContent = title;
  $('name-note').textContent = note;
  $('name-ok').textContent = title.startsWith('Save') ? 'Save' : 'Export';
  input.value = state.fileBase + ext;
  dialog.returnValue = '';
  dialog.showModal();
  input.focus();
  input.setSelectionRange(0, state.fileBase.length);
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      if (dialog.returnValue !== 'ok') return resolve(null);
      const name = cleanFileName(input.value, ext);
      state.fileBase = name.slice(0, -ext.length);
      resolve(name);
    }, { once: true });
  });
}

$('name-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    $('name-dialog').close('ok');
  }
});

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function needShapes() {
  if (state.diagram.shapes.length) return true;
  toast('Your diagram is empty. Add some shapes first.');
  return false;
}

const REOPEN_NOTE = 'You can open this file in the editor again later.';

async function saveJSON() {
  commitEdit();
  const name = await askFileName('Save diagram', '.json', REOPEN_NOTE);
  if (!name) return;
  download(new Blob([M.toJSON(state.diagram)], { type: 'application/json' }), name);
  state.dirty = false;
  autosaveSoon();
}

async function exportAs(kind) {
  commitEdit();
  if (!needShapes()) return;
  const ext = kind === 'tikz' ? '.tex' : '.' + kind;
  const tests = (kind === 'pdf' || kind === 'png') && filledTests(state.diagram.tests).length > 0;
  const title = kind === 'tikz' ? 'Export TikZ' : `Export ${kind.toUpperCase()}`;
  const name = await askFileName(title, ext, REOPEN_NOTE, { tests });
  if (!name) return;
  const testPlan = tests && $('name-tests').checked;
  try {
    let blob;
    if (kind === 'pdf') blob = exportPDF(state.diagram, state.fileBase, { testPlan });
    else if (kind === 'png') blob = await exportPNG(state.diagram, { testPlan });
    else if (kind === 'svg') blob = new Blob([exportSVG(state.diagram).text], { type: 'image/svg+xml' });
    else blob = new Blob([exportTikZ(state.diagram)], { type: 'application/x-tex' });
    download(blob, name);
    state.dirty = false;
    autosaveSoon();
  } catch (err) {
    console.error(err);
    toast('Sorry, the export did not work. Please try again.');
  }
}

function confirmReplace(message) {
  return !(state.dirty && state.diagram.shapes.length) || window.confirm(message);
}

async function openFile(file) {
  if (!confirmReplace('Open this file? Your current diagram will be replaced.')) return;
  try {
    const diagram = await readDiagramFile(file);
    commitEdit();
    state.diagram = diagram;
    state.selected = null;
    state.hover = null;
    // Opening a file can be undone, in case it replaced work by mistake.
    history.record(M.toJSON(state.diagram));
    state.dirty = false;
    state.fileBase = file.name.replace(/\.[^.]*$/, '') || 'diagram';
    render();
    renderTests();
    resetTrace();
    fitView();
    autosaveSoon();
  } catch (err) {
    console.error(err);
    toast(err.message || 'Sorry, this file could not be opened.');
  }
}

function newDiagram() {
  if (!confirmReplace('Start a new diagram? Your current diagram will be cleared.')) return;
  commitEdit();
  state.diagram = M.emptyDiagram();
  state.selected = null;
  state.hover = null;
  history.record(M.toJSON(state.diagram));
  state.dirty = false;
  state.fileBase = 'diagram';
  render();
  renderTests();
  resetTrace();
  fitView();
  autosaveSoon();
}

$('file-input').addEventListener('change', (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (file) openFile(file);
});

wrap.addEventListener('dragover', (e) => {
  if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
});
wrap.addEventListener('drop', (e) => {
  const file = e.dataTransfer?.files[0];
  if (!file) return;
  e.preventDefault();
  openFile(file);
});

window.addEventListener('beforeunload', (e) => {
  if (state.dirty && state.diagram.shapes.length) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// ---------------------------------------------------------------- toolbar and keys

$('btn-new').addEventListener('click', newDiagram);
$('btn-open').addEventListener('click', () => $('file-input').click());
$('btn-save').addEventListener('click', saveJSON);
$('btn-pdf').addEventListener('click', () => exportAs('pdf'));
$('btn-png').addEventListener('click', () => exportAs('png'));
$('btn-svg').addEventListener('click', () => exportAs('svg'));
$('btn-tikz').addEventListener('click', () => exportAs('tikz'));
$('btn-edit').addEventListener('click', () => state.selected && startEdit(state.selected.kind, state.selected.id));
$('btn-swap').addEventListener('click', swapSelected);
$('btn-auto').addEventListener('click', autoRouteSelected);
$('btn-fit-size').addEventListener('click', resetSizeSelected);
$('btn-delete').addEventListener('click', deleteSelected);
$('btn-zoom-in').addEventListener('click', () => zoomCentre(1.25));
$('btn-zoom-out').addEventListener('click', () => zoomCentre(0.8));
$('btn-fit').addEventListener('click', fitView);
$('btn-grid').addEventListener('click', () => setSnapGrid(!state.snapGrid));
$('btn-demo').addEventListener('click', () => setDemo(!state.demo));

// Demo mode: big, high-contrast drawing and large text for a projector.
// Exports are not changed. The setting is remembered in this browser.
function setDemo(on) {
  state.demo = on;
  document.body.classList.toggle('demo', on);
  $('btn-demo').setAttribute('aria-pressed', String(on));
  $('btn-demo').classList.toggle('on', on);
  try { localStorage.setItem('fde.demo', on ? '1' : '0'); } catch { /* private mode */ }
  render();
  if (state.panel === 'tests') testRows.querySelectorAll('textarea').forEach(grow);
  fitView();
}

// The setting is remembered in this browser.
function setSnapGrid(on) {
  state.snapGrid = on;
  $('btn-grid').setAttribute('aria-pressed', String(on));
  $('btn-grid').classList.toggle('on', on);
  try { localStorage.setItem('fde.snapGrid', on ? '1' : '0'); } catch { /* private mode */ }
}
$('btn-help').addEventListener('click', openHelp);
$('btn-undo').addEventListener('click', () => undoRedo(false));
$('btn-redo').addEventListener('click', () => undoRedo(true));

function openHelp() {
  commitEdit();
  const dialog = $('help-dialog');
  if (dialog.open) return;
  dialog.showModal();
  dialog.querySelector('.help-body').scrollTop = 0;
}

document.addEventListener('keydown', (e) => {
  // While typing (in a shape, a file name or, later, the test plan), keys
  // belong to the text box, which has its own undo.
  if (e.target.closest?.('input, textarea, dialog') || state.editing) return;
  const key = e.key.toLowerCase();
  const ctrl = (e.ctrlKey || e.metaKey) && !e.altKey;
  if (ctrl && (key === 'z' || key === 'y')) {
    e.preventDefault();
    undoRedo(key === 'y' || e.shiftKey);
  } else if (ctrl && key === 's') {
    e.preventDefault();          // not the browser's "save this web page"
    saveJSON();
  } else if (ctrl && key === 'o') {
    e.preventDefault();
    $('file-input').click();
  } else if (state.panel === 'trace' && !ctrl && ['PageDown', 'PageUp'].includes(e.key)) {
    // A presentation clicker sends Page Down / Page Up.
    e.preventDefault();
    if (e.key === 'PageDown') traceNext();
    else traceBack();
  } else if (state.panel === 'trace' && !ctrl && (key === 't' || key === 'f') && state.trace.steps.length) {
    e.preventDefault();
    traceChoose(key === 't');
  } else if (e.target.closest?.('#test-panel')) {
    // On the test plan's buttons, keys are not for the diagram.
  } else if (ctrl && key === 'c') {
    if (copySelected()) e.preventDefault();
  } else if (ctrl && key === 'v') {
    if (paste()) e.preventDefault();
  } else if (ctrl && key === 'd') {
    e.preventDefault();          // not the browser's bookmark
    if (copySelected()) paste();
  } else if (e.key.startsWith('Arrow') && !ctrl) {
    e.preventDefault();
    const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    // A small step, or one grid dot with Snap to grid on; Shift: 1 cm.
    const step = e.shiftKey ? 2 * GRID : state.snapGrid ? GRID : 2;
    if (!nudgeSelected(dx * step, dy * step)) {
      // Nothing selected: move around the diagram.
      state.view.x += (dx * 60) / state.view.zoom;
      state.view.y += (dy * 60) / state.view.zoom;
      applyView();
    }
  } else if ((e.key === '+' || e.key === '=') && !ctrl) {
    zoomCentre(1.25);
  } else if (e.key === '-' && !ctrl) {
    zoomCentre(0.8);
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    if (state.selected) {
      e.preventDefault();
      deleteSelected();
    }
  } else if ((e.key === 'Enter' || e.key === 'F2') && state.selected && e.target === document.body) {
    e.preventDefault();
    startEdit(state.selected.kind, state.selected.id);
  } else if (e.key === 'Escape') {
    state.selected = null;
    render();
  } else if (e.key === '?') {
    e.preventDefault();
    openHelp();
  }
});

// A nudge with the arrow keys is one undo step when the key is let go.
document.addEventListener('keyup', (e) => {
  if (e.key.startsWith('Arrow') && !state.editing && !e.target.closest?.('input, textarea, dialog')) record();
});

window.addEventListener('resize', applyView);

// ---------------------------------------------------------------- test plan panel

const PLACEHOLDERS = {
  input: 'what you type',
  expected: 'the exact lines it prints',
  checks: 'e.g. the time is under an hour',
};
const TEST_W = { min: 300, max: 1000, initial: 480 };
const testRows = $('test-rows');
const testPanel = $('test-panel');

// Text boxes grow to fit what is typed.
function grow(box) {
  box.style.height = 'auto';
  box.style.height = `${box.scrollHeight + 2}px`;
}

// Rebuilds the table from the diagram (on open, new, undo, add, delete;
// not while typing, so the cursor stays where it is).
function renderTests() {
  testRows.replaceChildren();
  state.diagram.tests.forEach((t, i) => {
    const tr = document.createElement('tr');
    const th = document.createElement('th');
    th.scope = 'row';
    th.className = 'test-num';
    th.textContent = `Test ${i + 1}`;
    tr.append(th);
    for (const f of FIELDS) {
      const td = document.createElement('td');
      const box = document.createElement('textarea');
      box.className = `test-cell test-${f}`;
      box.rows = 1;
      box.spellcheck = f === 'checks';
      box.placeholder = PLACEHOLDERS[f];
      box.value = t[f];
      box.dataset.row = i;
      box.dataset.field = f;
      box.setAttribute('aria-label', `Test ${i + 1}, ${HEADERS[f]}`);
      td.append(box);
      tr.append(td);
    }
    const del = document.createElement('td');
    del.className = 'test-del';
    const btn = document.createElement('button');
    btn.className = 'test-delete';
    btn.textContent = '×';
    btn.title = `Delete test ${i + 1}`;
    btn.setAttribute('aria-label', `Delete test ${i + 1}`);
    btn.tabIndex = -1;   // Tab goes from box to box
    btn.dataset.row = i;
    del.append(btn);
    tr.append(del);
    testRows.append(tr);
  });
  if (state.panel === 'tests') testRows.querySelectorAll('textarea').forEach(grow);
}

testRows.addEventListener('input', (e) => {
  const box = e.target.closest('textarea');
  if (!box) return;
  state.diagram.tests[box.dataset.row][box.dataset.field] = box.value;
  state.dirty = true;
  grow(box);
  autosaveSoon();
});

// The hint bar shows the test plan's keys while a box has the cursor.
testRows.addEventListener('focusin', updateToolbar);
testRows.addEventListener('focusout', () => setTimeout(updateToolbar));

// A finished edit of a box (it loses focus) is one undo step.
testRows.addEventListener('change', (e) => {
  if (e.target.closest('textarea')) record();
});

testRows.addEventListener('click', (e) => {
  const btn = e.target.closest('.test-delete');
  if (!btn) return;
  M.removeTest(state.diagram, Number(btn.dataset.row));
  record();
  renderTests();
});

$('btn-add-test').addEventListener('click', () => {
  M.addTest(state.diagram);
  record();
  renderTests();
  const boxes = testRows.querySelectorAll('textarea');
  boxes[boxes.length - 3]?.focus();
});

// Opens the right-hand panel on a tab ('tests' or 'trace'), or closes
// it (null). The panel takes its own space, so it never covers the
// diagram. Remembered in this browser.
function setPanel(tab) {
  state.panel = tab;
  testPanel.hidden = !tab;
  for (const [name, button, section] of [['tests', 'btn-tests', 'tab-tests'], ['trace', 'btn-trace', 'tab-trace']]) {
    const on = tab === name;
    $(button).setAttribute('aria-pressed', String(on));
    $(button).classList.toggle('on', on);
    $(`tab-btn-${name}`).setAttribute('aria-selected', String(on || (!tab && name === 'tests')));
    $(section).hidden = !(on || (!tab && name === 'tests'));
  }
  try { localStorage.setItem('fde.panel', tab ?? ''); } catch { /* private mode */ }
  if (tab === 'tests') testRows.querySelectorAll('textarea').forEach(grow);
  if (tab === 'trace') renderTrace();
  renderOverlay();
  updateToolbar();
}

function setTestWidth(w) {
  const width = Math.round(Math.min(TEST_W.max, window.innerWidth * 0.7, Math.max(TEST_W.min, w)));
  document.documentElement.style.setProperty('--test-w', `${width}px`);
  return width;
}

$('btn-tests').addEventListener('click', () => setPanel(state.panel === 'tests' ? null : 'tests'));
$('btn-trace').addEventListener('click', () => setPanel(state.panel === 'trace' ? null : 'trace'));
$('tab-btn-tests').addEventListener('click', () => setPanel('tests'));
$('tab-btn-trace').addEventListener('click', () => setPanel('trace'));

// Drag the panel's left edge to resize it.
const resizer = $('test-resizer');
resizer.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  resizer.setPointerCapture(e.pointerId);
  const right = testPanel.getBoundingClientRect().right;
  const move = (ev) => {
    setTestWidth(right - ev.clientX);
    testRows.querySelectorAll('textarea').forEach(grow);
  };
  const up = () => {
    resizer.removeEventListener('pointermove', move);
    const w = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--test-w'), 10);
    try { localStorage.setItem('fde.testPanelWidth', String(w)); } catch { /* private mode */ }
  };
  resizer.addEventListener('pointermove', move);
  resizer.addEventListener('pointerup', up, { once: true });
  resizer.addEventListener('pointercancel', up, { once: true });
});

// The canvas gets narrower or wider when the panel opens, closes or is
// resized: keep the drawing's scale.
new ResizeObserver(() => applyView()).observe(wrap);

function initTestPanel() {
  let tab = null;
  let width = TEST_W.initial;
  try {
    tab = localStorage.getItem('fde.panel');
    if (tab === null) tab = localStorage.getItem('fde.testPanelOpen') === '1' ? 'tests' : null;   // older setting
    width = Number(localStorage.getItem('fde.testPanelWidth')) || TEST_W.initial;
  } catch { /* private mode */ }
  setTestWidth(width);
  renderTests();
  setPanel(tab === 'tests' || tab === 'trace' ? tab : null);
}

// ---------------------------------------------------------------- trace mode

const trace = state.trace;
const traceRows = $('trace-rows');

const currentStep = () => trace.steps[trace.steps.length - 1] ?? null;

// The shape (and the arrow taken to reach it) to highlight: the step
// clicked in the table, or else the latest step.
function traceHighlight() {
  if (state.panel !== 'trace' || !trace.steps.length) return null;
  return trace.steps[trace.view ?? trace.steps.length - 1];
}

// A new or opened diagram starts with no trace.
function resetTrace() {
  Object.assign(state.trace, { steps: [], vars: [], view: null });
  if (state.panel === 'trace') renderTrace();
  renderOverlay();
}

function traceStart() {
  commitEdit();
  const start = findStart(state.diagram);
  if (!start) {
    toast('Add a Start oval with an arrow out of it first.');
    return;
  }
  trace.steps = [{ shape: start, via: null, values: trace.vars.map(() => ''), output: '' }];
  trace.view = null;
  afterTraceStep();
}

function traceGo(arrow) {
  if (!arrow) return;
  trace.steps.push({ shape: arrow.to, via: arrow.id, values: trace.vars.map(() => ''), output: '' });
  trace.view = null;
  afterTraceStep();
}

function traceNext() {
  const step = currentStep();
  if (!step) return traceStart();
  const next = nextStep(state.diagram, step.shape);
  if (next.kind === 'next') traceGo(next.arrow);
}

function traceChoose(value) {
  const step = currentStep();
  if (!step) return;
  const next = nextStep(state.diagram, step.shape);
  if (next.kind !== 'decision') return;
  const arrow = value ? next.true : next.false;
  if (!arrow) toast(`This decision has no ${value ? 'True' : 'False'} arrow.`);
  traceGo(arrow);
}

function traceBack() {
  if (trace.steps.length <= 1) return;
  trace.steps.pop();
  trace.view = null;
  afterTraceStep();
}

function afterTraceStep() {
  renderTrace();
  renderOverlay();
  updateToolbar();
  const step = traceHighlight();
  const g = step && state.scene.geo.get(step.shape);
  if (g) ensureVisible(g.box);
  // Show the newest row.
  traceRows.lastElementChild?.scrollIntoView({ block: 'nearest' });
}

// Steps whose shape was deleted end the trace there.
function checkTrace() {
  const cut = trace.steps.findIndex((st) => !M.findShape(state.diagram, st.shape));
  if (cut >= 0) {
    trace.steps.length = cut;
    trace.view = null;
  }
}

function renderTrace() {
  checkTrace();
  const step = currentStep();
  const next = step ? nextStep(state.diagram, step.shape) : null;
  const decision = next?.kind === 'decision';

  $('trace-start').textContent = step ? 'Start again' : 'Start';
  $('trace-start').classList.toggle('primary', !step);
  $('trace-back').disabled = trace.steps.length <= 1;
  $('trace-next').hidden = decision;
  $('trace-next').disabled = !step || next.kind !== 'next';
  $('trace-true').hidden = !decision;
  $('trace-false').hidden = !decision;
  let status = '';
  if (!step) status = 'Click Start to begin at the Start oval.';
  else if (decision) status = 'Is the condition True or False?';
  else if (next.kind === 'end') status = 'This is the end of the diagram.';
  $('trace-status').textContent = status;

  // Header: Step, Shape, one column per variable (its name can be
  // typed), Output.
  const head = $('trace-head');
  head.replaceChildren();
  const th = (text, cls) => {
    const cell = document.createElement('th');
    cell.scope = 'col';
    if (cls) cell.className = cls;
    if (text) cell.textContent = text;
    head.append(cell);
    return cell;
  };
  th('Step', 'trace-num');
  th('Shape', 'trace-shape');
  trace.vars.forEach((name, i) => {
    const cell = th('', 'trace-var');
    const wrapEl = document.createElement('div');
    wrapEl.className = 'trace-var-head';
    const input = document.createElement('input');
    input.className = 'trace-var-name';
    input.value = name;
    input.placeholder = 'name';
    input.spellcheck = false;
    input.setAttribute('aria-label', `Variable ${i + 1} name`);
    input.addEventListener('input', () => { trace.vars[i] = input.value; });
    const del = document.createElement('button');
    del.className = 'test-delete';
    del.textContent = '×';
    del.title = 'Remove this variable';
    del.setAttribute('aria-label', `Remove variable ${name || i + 1}`);
    del.tabIndex = -1;
    del.addEventListener('click', () => {
      trace.vars.splice(i, 1);
      for (const st of trace.steps) st.values.splice(i, 1);
      renderTrace();
    });
    wrapEl.append(input, del);
    cell.append(wrapEl);
  });
  th('Output', 'trace-out');

  traceRows.replaceChildren();
  const highlighted = trace.view ?? trace.steps.length - 1;
  trace.steps.forEach((st, r) => {
    const tr = document.createElement('tr');
    tr.className = r === highlighted ? 'current' : '';
    tr.dataset.step = r;
    const num = document.createElement('td');
    num.className = 'trace-num';
    num.textContent = r + 1;
    const shapeCell = document.createElement('td');
    shapeCell.className = 'trace-shape';
    shapeCell.textContent = shapeLabel(M.findShape(state.diagram, st.shape));
    if (st.via) {
      const label = M.findArrow(state.diagram, st.via)?.label;
      if (label === 'True' || label === 'False') shapeCell.title = `Reached by the ${label} arrow`;
    }
    tr.append(num, shapeCell);
    const box = (value, onInput, cls, aria) => {
      const td = document.createElement('td');
      const ta = document.createElement('textarea');
      ta.className = `test-cell ${cls}`;
      ta.rows = 1;
      ta.spellcheck = false;
      ta.value = value;
      ta.setAttribute('aria-label', aria);
      ta.addEventListener('input', () => { onInput(ta.value); grow(ta); });
      td.append(ta);
      tr.append(td);
      return ta;
    };
    trace.vars.forEach((name, i) => {
      const ta = box(st.values[i] ?? '', (v) => { st.values[i] = v; tracePlaceholders(i); },
        'trace-cell', `Step ${r + 1}, ${name || 'variable ' + (i + 1)}`);
      ta.dataset.var = i;
    });
    box(st.output, (v) => { st.output = v; }, 'trace-cell', `Step ${r + 1}, output`);
    traceRows.append(tr);
  });
  trace.vars.forEach((_, i) => tracePlaceholders(i));
  traceRows.querySelectorAll('textarea').forEach(grow);
}

// A grey "?" in a variable's empty boxes above the first value typed for
// it: the variable has no value yet (garbage in C; in Python it does not
// exist yet). Below that, an empty box means "unchanged". Only a hint:
// nothing is stored.
function tracePlaceholders(i) {
  const boxes = [...traceRows.querySelectorAll(`textarea[data-var="${i}"]`)];
  const first = trace.steps.findIndex((st) => String(st.values[i] ?? '').trim() !== '');
  boxes.forEach((b, r) => { b.placeholder = first === -1 || r < first ? '?' : ''; });
}

// Clicking a row (not a box in it) highlights that step's shape again.
traceRows.addEventListener('click', (e) => {
  if (e.target.closest('textarea')) return;
  const tr = e.target.closest('tr[data-step]');
  if (!tr) return;
  const r = Number(tr.dataset.step);
  trace.view = r === trace.steps.length - 1 ? null : r;
  renderTrace();
  renderOverlay();
});

$('trace-start').addEventListener('click', traceStart);
$('trace-next').addEventListener('click', traceNext);
$('trace-back').addEventListener('click', traceBack);
$('trace-true').addEventListener('click', () => traceChoose(true));
$('trace-false').addEventListener('click', () => traceChoose(false));
$('trace-add-var').addEventListener('click', () => {
  trace.vars.push('');
  for (const st of trace.steps) st.values.push('');
  renderTrace();
  const names = $('trace-head').querySelectorAll('.trace-var-name');
  names[names.length - 1]?.focus();
});

// ---------------------------------------------------------------- start

// Start with the diagram autosaved in this browser, if there is one.
function restoreDraft() {
  let draft = null;
  try { draft = loadDraft(localStorage); } catch { /* storage turned off */ }
  if (!draft) return false;
  state.diagram = draft.diagram;
  state.fileBase = draft.fileBase;
  state.dirty = draft.dirty;
  return draft.diagram.shapes.length > 0 || filledTests(draft.diagram.tests).length > 0;
}

buildPalette();
try { setSnapGrid(localStorage.getItem('fde.snapGrid') === '1'); } catch { /* private mode */ }
try {
  state.demo = localStorage.getItem('fde.demo') === '1';
  document.body.classList.toggle('demo', state.demo);
  $('btn-demo').setAttribute('aria-pressed', String(state.demo));
  $('btn-demo').classList.toggle('on', state.demo);
} catch { /* private mode */ }
const restored = restoreDraft();
initTestPanel();
history.reset(M.toJSON(state.diagram));
render();
fitView();
if (restored) toast('Your diagram from last time is back. Click New to start a new one.');

// For automated tests.
window.__editor = { state, render, addNewShape, history, record };
