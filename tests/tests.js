// Browser tests. Open tests/index.html through a local web server, e.g.
//   python3 -m http.server   then   http://localhost:8000/tests/
// (ES modules do not load from file:// URLs.)

import { CM, SHAPE_TYPES, geometry, naturalSize } from '../js/shapes.js';
import * as M from '../js/model.js';
import { buildScene, labelBox } from '../js/render.js';
import { dragBend, dragSegment } from '../js/routing.js';
import { History } from '../js/history.js';
import { findStart, nextStep, shapeLabel } from '../js/trace.js';
import { AUTOSAVE_KEY, loadDraft, saveDraft } from '../js/autosave.js';
import { emptyTests, layoutTestTable } from '../js/testplan.js';
import { exportPDF, exportPNG, exportSVG, exportTikZ, readDiagramFile } from '../js/export.js';
import { texEscape } from '../js/tikz.js';
import { extractJSONFromPDF, pdfString } from '../js/pdf.js';
import { extractJSONFromPNG } from '../js/png.js';

const results = [];
async function test(name, fn) {
  let r;
  try {
    await fn();
    r = { name, ok: true };
  } catch (err) {
    r = { name, ok: false, err };
  }
  results.push(r);
  const li = document.createElement('li');
  li.className = r.ok ? 'pass' : 'fail';
  li.textContent = (r.ok ? 'PASS ' : 'FAIL ') + name + (r.ok ? '' : ' — ' + r.err.message);
  document.getElementById('results').appendChild(li);
}
function assert(cond, msg = 'assertion failed') {
  if (!cond) throw new Error(msg);
}
const near = (a, b, tol = 0.5) => Math.abs(a - b) <= tol;

// A while loop, as drawn in the course: a dashed loop body around the
// body's shapes, and a loop-back arrow from the last shape in the body
// around to the decision.
export function whileLoop() {
  const d = M.emptyDiagram();
  const start = M.addShape(d, 'startstop', 0, 0, 'Start');
  const init = M.addShape(d, 'process', 0, 2 * CM, 'i = 0');
  const cond = M.addShape(d, 'decision', 0, 4.2 * CM, 'i < 5');
  const body = M.addShape(d, 'loopbody', 0, 7.4 * CM, '');
  Object.assign(body, { w: 4.4 * CM, h: 3.6 * CM });
  const print = M.addShape(d, 'io', 0, 6.6 * CM, 'Print i');
  const inc = M.addShape(d, 'process', 0, 8.3 * CM, 'i = i + 1');
  const stop = M.addShape(d, 'startstop', 5 * CM, 4.2 * CM, 'Stop');
  M.addArrow(d, start.id, init.id);
  M.addArrow(d, init.id, cond.id);
  M.addArrow(d, cond.id, print.id);   // True
  M.addArrow(d, print.id, inc.id);
  const back = M.addArrow(d, inc.id, cond.id);
  back.label = 'loop back';
  M.addArrow(d, cond.id, stop.id);    // False
  return d;
}

function segmentCrossesBox(p, q, b) {
  const minX = Math.min(p.x, q.x), maxX = Math.max(p.x, q.x);
  const minY = Math.min(p.y, q.y), maxY = Math.max(p.y, q.y);
  return maxX > b.left + 1 && minX < b.right - 1 && maxY > b.top + 1 && minY < b.bottom - 1;
}

await test('process box is at least 3cm x 1cm', () => {
  const g = geometry({ type: 'process', x: 0, y: 0, text: 'x = 1' });
  assert(near(g.W, 3 * CM) && near(g.H, 1 * CM), `got ${g.W} x ${g.H}`);
});

await test('start/stop oval is at least 2.8cm x 1.2cm', () => {
  const g = geometry({ type: 'startstop', x: 0, y: 0, text: 'Start' });
  assert(near(g.W, 2.8 * CM) && near(g.H, 1.2 * CM), `got ${g.W} x ${g.H}`);
});

await test('decision diamond is twice as wide as tall', () => {
  const g = geometry({ type: 'decision', x: 0, y: 0, text: 'count <= 10' });
  assert(Math.abs(g.W / g.H - 2) < 0.4, `ratio ${g.W / g.H}`);
});

await test('shapes grow to fit long and multi-line text', () => {
  const short = geometry({ type: 'process', x: 0, y: 0, text: 'x' });
  const long = geometry({ type: 'process', x: 0, y: 0, text: 'total = total + price * quantity' });
  const multi = geometry({ type: 'process', x: 0, y: 0, text: 'a = 1\nb = 2\nc = 3' });
  assert(long.W > short.W, 'long text should be wider');
  assert(multi.H > short.H, 'three lines should be taller');
});

await test('input/output parallelogram leans right', () => {
  const g = geometry({ type: 'io', x: 0, y: 0, text: 'Print x' });
  const [bl, br, tr, tl] = g.outline.points;
  assert(tl[0] > bl[0] && tr[0] > br[0], 'top edge should be shifted right');
});

await test('function block is green with double side lines', () => {
  const g = geometry({ type: 'function', x: 0, y: 0, text: 'printTotal(t)' });
  assert(SHAPE_TYPES.function.fill === '#CCFFCC');
  assert(g.lines.length === 2, 'two side lines');
  assert(g.lines[0][0][0] > g.box.left && g.lines[1][0][0] < g.box.right, 'lines are inside the box');
});

await test('loop body is an unfilled dashed boundary', () => {
  const t = SHAPE_TYPES.loopbody;
  assert(t.fill === null && t.dashed && t.container);
  const d = M.emptyDiagram();
  const b = M.addShape(d, 'loopbody', 0, 0);
  assert(b.w > 0 && b.h > 0, 'new loop body has a size');
});

await test('resized shapes keep their size but never get smaller than their text', () => {
  const big = geometry({ type: 'process', x: 0, y: 0, text: 'x = 1', w: 200, h: 90 });
  assert(near(big.W, 200) && near(big.H, 90), `got ${big.W} x ${big.H}`);
  const text = 'a very long line of text in a box';
  const small = geometry({ type: 'process', x: 0, y: 0, text, w: 10, h: 10 });
  const nat = naturalSize({ type: 'process', text });
  assert(near(small.W, nat.W) && near(small.H, nat.H), 'should not shrink below its text');
});

await test('decision arrows are labelled True then False, and a third is refused', () => {
  const d = M.emptyDiagram();
  const c = M.addShape(d, 'decision', 0, 0, 'x > 0');
  const a = M.addShape(d, 'process', 0, 100);
  const b = M.addShape(d, 'process', 200, 0);
  const e = M.addShape(d, 'process', -200, 0);
  assert(M.addArrow(d, c.id, a.id).label === 'True');
  assert(M.addArrow(d, c.id, b.id).label === 'False');
  assert(M.arrowProblem(d, c.id, e.id), 'third arrow should be refused');
  M.swapTrueFalse(d, c.id);
  assert(d.arrows[0].label === 'False' && d.arrows[1].label === 'True', 'swap');
  M.removeArrow(d, d.arrows[1].id);
  assert(M.addArrow(d, c.id, b.id).label === 'True', 'refills the missing label');
});

await test('arrows to itself or duplicates are refused', () => {
  const d = M.emptyDiagram();
  const a = M.addShape(d, 'process', 0, 0);
  const b = M.addShape(d, 'process', 0, 100);
  assert(M.arrowProblem(d, a.id, a.id));
  M.addArrow(d, a.id, b.id);
  assert(M.arrowProblem(d, a.id, b.id));
});

await test('arrows cannot start or end on a loop body', () => {
  const d = M.emptyDiagram();
  const body = M.addShape(d, 'loopbody', 0, 0, '');
  const p = M.addShape(d, 'process', 0, 3 * CM, 'x = 1');
  assert(/loop body/.test(M.arrowProblem(d, body.id, p.id)), 'from loop body allowed');
  assert(/loop body/.test(M.arrowProblem(d, p.id, body.id)), 'to loop body allowed');
});

await test('deleting a shape deletes its arrows', () => {
  const d = whileLoop();
  const cond = d.shapes.find((s) => s.type === 'decision');
  M.removeShape(d, cond.id);
  assert(d.arrows.every((a) => a.from !== cond.id && a.to !== cond.id));
  assert(d.arrows.length === 2, `got ${d.arrows.length}`);
});

await test('lined-up shapes get a straight arrow', () => {
  const d = M.emptyDiagram();
  const a = M.addShape(d, 'process', 0, 0, 'a = 1');
  const b = M.addShape(d, 'process', 0, 3 * CM, 'b = 2');
  M.addArrow(d, a.id, b.id);
  const s = buildScene(d);
  assert(s.arrows[0].points.length === 2, `got ${s.arrows[0].points.length} points`);
});

// if / else: True goes down, False goes right, both join up again.
export function ifElse() {
  const d = M.emptyDiagram();
  const cond = M.addShape(d, 'decision', 0, 0, 'x > 0');
  const yes = M.addShape(d, 'io', 0, 2.2 * CM, 'Print "positive"');
  const no = M.addShape(d, 'io', 6 * CM, 2.2 * CM, 'Print "not positive"');
  const after = M.addShape(d, 'startstop', 0, 4.4 * CM, 'Stop');
  M.addArrow(d, cond.id, yes.id);
  M.addArrow(d, cond.id, no.id);
  M.addArrow(d, yes.id, after.id);
  M.addArrow(d, no.id, after.id);
  return d;
}

function checkClean(d) {
  const scene = buildScene(d);
  for (const a of scene.arrows) {
    const pts = a.points;
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i];
      assert(near(p.x, q.x, 0.01) || near(p.y, q.y, 0.01), `diagonal segment in ${a.arrow.id}`);
      for (const g of scene.geo.values()) {
        const own = g.shape.id === a.arrow.from || g.shape.id === a.arrow.to;
        // Arrows may cross a loop body's boundary to reach shapes inside.
        if (SHAPE_TYPES[g.shape.type].container && !own) continue;
        // Own shapes: only the first/last segment may touch them.
        if (own && (i === 1 || i === pts.length - 1)) continue;
        assert(!segmentCrossesBox(p, q, g.box), `${a.arrow.id} crosses ${g.shape.id}`);
      }
    }
  }
  return scene;
}

await test('while loop: arrows use right angles only and never cross a shape', () => {
  checkClean(whileLoop());
});

await test('if / else: arrows use right angles only and never cross a shape', () => {
  const scene = checkClean(ifElse());
  const f = scene.arrows.find((a) => a.arrow.label === 'False');
  assert(f.fromSide === 'e', `False leaves from ${f.fromSide}`);
});

await test('False arrow to a shape on the right is one straight line', () => {
  const scene = buildScene(whileLoop());
  const f = scene.arrows.find((a) => a.arrow.label === 'False');
  assert(f.points.length === 2, `got ${f.points.length} points`);
});

await test('loop-back arrow does not share a line with another arrow', () => {
  const scene = buildScene(whileLoop());
  const back = scene.arrows.find((a) => a.arrow.label === 'loop back');
  assert(back.toSide === 'w' || back.toSide === 'e', `enters from ${back.toSide}`);
  const f = scene.arrows.find((a) => a.arrow.label === 'False');
  assert(back.toSide !== f.fromSide, 'enters where False leaves');
});

await test('loop-back arrow goes around the loop body to the decision', () => {
  const d = whileLoop();
  const scene = buildScene(d);
  const back = scene.arrows.find((a) => a.arrow.label === 'loop back');
  const trueArrow = scene.arrows.find((a) => a.arrow.label === 'True');
  assert(back.points.length >= 4, 'should have bends');
  assert(back.toSide !== trueArrow.fromSide, 'should not enter where True leaves');
  assert(back.fromSide !== 'n', 'should not leave the loop body through its top');
});

await test('arrow labels do not cover shapes', () => {
  for (const d of [whileLoop(), ifElse()]) {
    const scene = buildScene(d);
    for (const a of scene.arrows) {
      if (!a.label) continue;
      const b = labelBox(a.label);
      for (const g of scene.geo.values()) {
        if (SHAPE_TYPES[g.shape.type].container) continue;
        const hit = b.left < g.box.right && b.right > g.box.left && b.top < g.box.bottom && b.bottom > g.box.top;
        assert(!hit, `"${a.label.text}" covers ${g.shape.text}`);
      }
    }
  }
});

await test('decision True/False arrows leave from different sides', () => {
  const scene = buildScene(whileLoop());
  const t = scene.arrows.find((a) => a.arrow.label === 'True');
  const f = scene.arrows.find((a) => a.arrow.label === 'False');
  assert(t.fromSide !== f.fromSide, `${t.fromSide} / ${f.fromSide}`);
});

await test('JSON keeps resized shapes and opens old "dashed" boxes as functions', () => {
  const d = M.fromJSON(JSON.stringify({
    format: M.FORMAT, version: 1,
    shapes: [
      { id: 's1', type: 'process', x: 0, y: 0, text: 'a', w: 200, h: 80 },
      { id: 's2', type: 'dashed', x: 0, y: 100, text: 'f()' },
    ],
    arrows: [],
  }));
  assert(d.shapes[0].w === 200 && d.shapes[0].h === 80, 'size kept');
  assert(d.shapes[1].type === 'function', 'dashed -> function');
  assert(M.toJSON(M.fromJSON(M.toJSON(d))) === M.toJSON(d));
});

await test('JSON save and load keeps the diagram', () => {
  const d = whileLoop();
  const back = M.fromJSON(M.toJSON(d));
  assert(M.toJSON(back) === M.toJSON(d));
});

// Right angles only, starting and ending on the arrow's ports.
function checkRightAngles(a, scene) {
  const pts = a.points;
  for (let i = 1; i < pts.length; i++) {
    assert(near(pts[i].x, pts[i - 1].x, 0.01) || near(pts[i].y, pts[i - 1].y, 0.01), `diagonal segment in ${a.arrow.id}`);
  }
  const p0 = scene.geo.get(a.arrow.from).ports[a.fromSide];
  const pn = scene.geo.get(a.arrow.to).ports[a.toSide];
  assert(near(pts[0].x, p0.x) && near(pts[0].y, p0.y), 'starts off its port');
  assert(near(pts.at(-1).x, pn.x) && near(pts.at(-1).y, pn.y), 'ends off its port');
}

await test('dragging the middle of a straight arrow sideways bends it', () => {
  const d = M.emptyDiagram();
  const a = M.addShape(d, 'process', 0, 0, 'a = 1');
  const b = M.addShape(d, 'process', 0, 3 * CM, 'b = 2');
  const arrow = M.addArrow(d, a.id, b.id);
  let r = buildScene(d).arrows[0];
  arrow.fromSide = r.fromSide;
  arrow.toSide = r.toSide;
  arrow.bends = dragSegment(r.points, r.fromSide, r.toSide, 0, 50, 0);
  const scene = buildScene(d);
  r = scene.arrows[0];
  checkRightAngles(r, scene);
  assert(r.points.some((p) => near(p.x, 50)), 'line moved to x = 50');
  assert(r.points.length === 6, `got ${r.points.length} points`);
});

await test('dragging a corner moves the lines on each side of it', () => {
  const d = whileLoop();
  let scene = buildScene(d);
  const r = scene.arrows.find((a) => a.arrow.label === 'loop back');
  const arrow = r.arrow;
  const k = 2;
  const to = { x: r.points[k].x - 40, y: r.points[k].y + 10 };
  arrow.fromSide = r.fromSide;
  arrow.toSide = r.toSide;
  arrow.bends = dragBend(r.points, k, to);
  scene = buildScene(d);
  const moved = scene.arrows.find((a) => a.arrow.id === arrow.id);
  checkRightAngles(moved, scene);
  assert(moved.points.some((p) => near(p.x, to.x) && near(p.y, to.y)), 'passes through the dragged corner');
});

await test('a bent arrow keeps right angles when a shape moves', () => {
  const d = whileLoop();
  let scene = buildScene(d);
  const r = scene.arrows.find((a) => a.arrow.label === 'loop back');
  Object.assign(r.arrow, { fromSide: r.fromSide, toSide: r.toSide, bends: dragBend(r.points, 1, { x: r.points[1].x - 30, y: r.points[1].y }) });
  for (const [dx, dy] of [[37, 0], [0, -23], [-80, 55]]) {
    const cond = d.shapes.find((s) => s.type === 'decision');
    cond.x += dx;
    cond.y += dy;
    scene = buildScene(d);
    checkRightAngles(scene.arrows.find((a) => a.arrow.id === r.arrow.id), scene);
  }
});

await test('JSON keeps hand-bent arrows; bends without sides are dropped', () => {
  const d = whileLoop();
  const r = buildScene(d).arrows[0];
  Object.assign(r.arrow, { fromSide: r.fromSide, toSide: r.toSide, bends: [{ x: 40, y: 20 }] });
  assert(M.toJSON(M.fromJSON(M.toJSON(d))) === M.toJSON(d), 'round trip');
  assert(M.fromJSON(M.toJSON(d)).arrows[0].bends[0].x === 40);
  const raw = JSON.parse(M.toJSON(d));
  raw.arrows[0].fromSide = null;
  assert(!M.fromJSON(JSON.stringify(raw)).arrows[0].bends, 'bends need both sides');
  assert(!('bends' in JSON.parse(M.toJSON(whileLoop())).arrows[0]), 'no bends key on normal arrows');
});

await test('undo and redo step through recorded diagrams', () => {
  const h = new History();
  const d = M.emptyDiagram();
  h.reset(M.toJSON(d));
  assert(!h.canUndo() && !h.canRedo(), 'empty history');
  const s = M.addShape(d, 'process', 0, 0, 'x = 1');
  assert(h.record(M.toJSON(d)), 'add recorded');
  s.x = 50;
  h.record(M.toJSON(d));
  assert(!h.record(M.toJSON(d)), 'no change is not recorded');
  assert(M.fromJSON(h.undo()).shapes[0].x === 0, 'undo the move');
  assert(M.fromJSON(h.undo()).shapes.length === 0, 'undo the add');
  assert(h.undo() === null, 'nothing more to undo');
  assert(M.fromJSON(h.redo()).shapes.length === 1, 'redo the add');
  s.text = 'y = 2';
  h.record(M.toJSON(d));
  assert(!h.canRedo(), 'a new change drops the undone steps');
  assert(M.fromJSON(h.undo()).shapes[0].text === 'x = 1', 'undo the typing');
});

await test('undo history keeps at most its limit', () => {
  const h = new History(3);
  h.reset('a');
  for (const snap of ['b', 'c', 'd']) h.record(snap);
  assert(h.undo() === 'c' && h.undo() === 'b' && h.undo() === null);
});

// ---------------------------------------------------------------- test plan

const SAMPLE_TESTS = [
  { input: '150\n1 30', expected: 'Average speed: 100.0 km/h', checks: 'a normal trip' },
  { input: '0\n0 45', expected: 'Distance: 0 km\nAverage speed: 0.0 km/h', checks: 'no distance (zero)' },
];

const pdfText = async (blob) => new TextDecoder('latin1').decode(new Uint8Array(await blob.arrayBuffer()));

await test('a new diagram starts with three empty tests', () => {
  const d = M.emptyDiagram();
  assert(d.tests.length === 3, `got ${d.tests.length}`);
  assert(d.tests.every((t) => t.input === '' && t.expected === '' && t.checks === ''));
});

await test('JSON round trip keeps the tests and their line breaks', () => {
  const d = whileLoop();
  d.tests = structuredClone(SAMPLE_TESTS);
  const json = M.toJSON(d);
  assert(JSON.parse(json).version === 2, 'format version 2');
  const back = M.fromJSON(json);
  assert(back.tests.length === 2);
  assert(back.tests[0].input === '150\n1 30', 'line break kept');
  assert(back.tests[1].expected === 'Distance: 0 km\nAverage speed: 0.0 km/h');
  assert(M.toJSON(back) === json, 'same JSON');
  const crlf = JSON.parse(json);
  crlf.tests[0].input = '150\r\n1 30';
  assert(M.fromJSON(JSON.stringify(crlf)).tests[0].input === '150\n1 30', 'Windows line breaks');
});

await test('an older file with no tests opens with three empty tests', () => {
  const old = JSON.parse(M.toJSON(whileLoop()));
  delete old.tests;
  old.version = 1;
  const d = M.fromJSON(JSON.stringify(old));
  assert(d.shapes.length === whileLoop().shapes.length, 'shapes kept');
  assert(d.tests.length === 3 && d.tests.every((t) => !t.input && !t.expected && !t.checks));
});

await test('test table leaves out empty rows and keeps the headers', () => {
  assert(layoutTestTable(emptyTests(), { left: 0, top: 0, right: 100, bottom: 100 }) === null, 'all empty: no table');
  const tests = [SAMPLE_TESTS[0], { input: ' ', expected: '', checks: '' }, SAMPLE_TESTS[1]];
  const t = layoutTestTable(tests, { left: 0, top: 0, right: 300, bottom: 200 });
  const words = t.texts.map((x) => x.text);
  for (const h of ['Test plan', 'Input', 'Expected output', 'What this test checks', 'Test 1', 'Test 2']) {
    assert(words.includes(h), `missing "${h}"`);
  }
  assert(!words.includes('Test 3'), 'empty row left out');
  assert(words.includes('1 30') && words.includes('Average speed: 0.0 km/h'), 'each typed line drawn');
  assert(t.box.top > 200, 'under the diagram');
});

await test('PDF export has the test plan table, unless empty or turned off', async () => {
  const d = whileLoop();
  d.tests = structuredClone(SAMPLE_TESTS);
  const withTable = await pdfText(exportPDF(d, 't'));
  assert(withTable.includes('(Expected output)') && withTable.includes('(Average speed: 100.0 km/h)'), 'table drawn');
  const off = await pdfText(exportPDF(d, 't', { testPlan: false }));
  assert(!off.includes('(Expected output)'), 'checkbox off: no table');
  const empty = await pdfText(exportPDF(whileLoop(), 't'));
  assert(!empty.includes('(Test plan)') && !empty.includes('(Expected output)'), 'empty test plan: no table');
  const back = await readDiagramFile(new File([exportPDF(d, 't')], 'x.pdf'));
  assert(back.tests[0].input === '150\n1 30', 'embedded JSON has the tests');
});

await test('PNG export with a test plan is taller; SVG stays diagram only', async () => {
  const d = whileLoop();
  d.tests = structuredClone(SAMPLE_TESTS);
  const size = async (blob) => {
    const img = new Image();
    img.src = URL.createObjectURL(blob);
    await img.decode();
    return img.naturalHeight;
  };
  const tall = await size(await exportPNG(d));
  const short = await size(await exportPNG(d, { testPlan: false }));
  assert(tall > short, `${tall} vs ${short}`);
  assert(!exportSVG(d).text.includes('Expected output'), 'SVG has no table');
  assert(exportSVG(d).text.includes('Average speed'), 'but its embedded JSON has the tests');
});

await test('undo removes a typed test row', () => {
  const h = new History();
  const d = M.emptyDiagram();
  h.reset(M.toJSON(d));
  M.addTest(d);
  h.record(M.toJSON(d));
  d.tests[3].input = '42';
  h.record(M.toJSON(d));
  assert(M.fromJSON(h.undo()).tests[3].input === '', 'undo the typing');
  assert(M.fromJSON(h.undo()).tests.length === 3, 'undo the new row');
  assert(M.fromJSON(h.redo()).tests.length === 4, 'redo');
});

// A stand-in for localStorage.
function fakeStorage({ full = false } = {}) {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { if (full) throw new DOMException('full', 'QuotaExceededError'); data.set(k, String(v)); },
    data,
  };
}

await test('autosave keeps the diagram, its tests and the file name', () => {
  const store = fakeStorage();
  assert(loadDraft(store) === null, 'nothing saved yet');
  const d = whileLoop();
  d.tests = structuredClone(SAMPLE_TESTS);
  assert(saveDraft(store, { json: M.toJSON(d), fileBase: 'a1-q1', dirty: true }));
  const back = loadDraft(store);
  assert(M.toJSON(back.diagram) === M.toJSON(d), 'same diagram');
  assert(back.diagram.tests[0].input === '150\n1 30', 'tests kept');
  assert(back.fileBase === 'a1-q1' && back.dirty === true);
});

await test('autosave ignores broken data and reports a full browser', () => {
  const store = fakeStorage();
  store.setItem(AUTOSAVE_KEY, '{not json');
  assert(loadDraft(store) === null, 'broken JSON');
  store.setItem(AUTOSAVE_KEY, JSON.stringify({ diagram: '{"format":"other"}' }));
  assert(loadDraft(store) === null, 'not a diagram');
  assert(saveDraft(fakeStorage({ full: true }), { json: '{}', fileBase: 'x', dirty: false }) === false);
});

await test('trace starts at the Start oval and follows the arrows', () => {
  const d = whileLoop();
  const start = findStart(d);
  assert(M.findShape(d, start).text === 'Start', 'starts at Start');
  const step1 = nextStep(d, start);
  assert(step1.kind === 'next' && M.findShape(d, step1.arrow.to).text === 'i = 0');
  const cond = d.shapes.find((s) => s.type === 'decision');
  const choice = nextStep(d, cond.id);
  assert(choice.kind === 'decision', 'decision asks True / False');
  assert(M.findShape(d, choice.true.to).text === 'Print i', 'True goes into the loop');
  assert(M.findShape(d, choice.false.to).text === 'Stop', 'False goes to Stop');
  const stop = d.shapes.find((s) => s.text === 'Stop');
  assert(nextStep(d, stop.id).kind === 'end', 'Stop is the end');
  const inc = d.shapes.find((s) => s.text === 'i = i + 1');
  assert(nextStep(d, inc.id).arrow.to === cond.id, 'loop back to the decision');
});

await test('trace start without a Start oval, and shape labels on one line', () => {
  const d = M.emptyDiagram();
  assert(findStart(d) === null, 'empty diagram');
  const a = M.addShape(d, 'process', 0, 0, 'x = 1');
  const b = M.addShape(d, 'io', 0, 100, 'Print x');
  M.addArrow(d, a.id, b.id);
  assert(findStart(d) === a.id, 'first shape with no arrow in');
  assert(shapeLabel({ text: 'Print\n  "x is", x' }) === 'Print "x is", x');
});

await test('loading rejects files that are not diagrams', () => {
  for (const bad of ['', 'hello', '{}', '{"format":"other","shapes":[]}', '[1,2]']) {
    let threw = false;
    try { M.fromJSON(bad); } catch { threw = true; }
    assert(threw, `accepted ${JSON.stringify(bad)}`);
  }
});

await test('loading drops broken shapes and arrows', () => {
  const d = M.fromJSON(JSON.stringify({
    format: M.FORMAT, version: 1,
    shapes: [{ id: 's1', type: 'process', x: 0, y: 0, text: 'ok' }, { id: 's2', type: 'cloud' }],
    arrows: [{ id: 'a1', from: 's1', to: 's2' }],
  }));
  assert(d.shapes.length === 1 && d.arrows.length === 0);
});

await test('PDF strings escape brackets and non-ASCII text', () => {
  assert(pdfString('f(x)') === '(f\\(x\\))');
  assert(pdfString('a\\b') === '(a\\\\b)');
  assert(pdfString('café') === '(caf\\351)');
  assert(pdfString('x ≤ 3') === '(x ? 3)');
});

const d = whileLoop();
d.shapes[1].text = 'i = 0\n// "quoted" (brackets) café';
const json = M.toJSON(d);

await test('PDF export contains the diagram JSON', async () => {
  const blob = exportPDF(d, 'test');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert(extractJSONFromPDF(bytes) === json, 'JSON mismatch');
  const back = await readDiagramFile(new File([blob], 'x.pdf'));
  assert(M.toJSON(back) === json);
  document.getElementById('sample-pdf').textContent = btoa(String.fromCharCode(...bytes));
  const ifBytes = new Uint8Array(await exportPDF(ifElse(), 'if').arrayBuffer());
  document.getElementById('sample-ifelse').textContent = btoa(String.fromCharCode(...ifBytes));
});

await test('PNG export contains the diagram JSON', async () => {
  const blob = await exportPNG(d);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert(extractJSONFromPNG(bytes) === json, 'JSON mismatch');
  const back = await readDiagramFile(new File([blob], 'x.png'));
  assert(M.toJSON(back) === json);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  document.getElementById('sample-png').textContent = btoa(bin);
});

await test('SVG export contains the diagram JSON', async () => {
  const svg = exportSVG(d).text;
  const back = await readDiagramFile(new File([svg], 'x.svg'));
  assert(M.toJSON(back) === json);
  document.getElementById('sample-svg').textContent = svg;
});

await test('TikZ export uses the course styles and reopens in the editor', async () => {
  const d = whileLoop();
  const tex = exportTikZ(d);
  for (const style of ['startstop', 'process', 'io', 'decision', 'arrow', 'loopbody', 'function']) {
    assert(tex.includes(`\\tikzstyle{${style}}`), `defines ${style}`);
  }
  assert(tex.includes('\\begin{tikzpicture}') && tex.includes('\\documentclass'), 'compiles on its own');
  assert((tex.match(/\\node \(s\d+\)/g) || []).length === d.shapes.length, 'one node per shape');
  assert((tex.match(/\\draw \[arrow\]/g) || []).length === d.arrows.length, 'one draw per arrow');
  assert(tex.includes('{True}') && tex.includes('{False}') && tex.includes('{loop back}'), 'arrow labels');
  assert(tex.includes('\\node (s1) [startstop] at (0,0) {Start};'), 'node in cm, y up');
  const back = await readDiagramFile(new File([tex], 'x.tex'));
  assert(M.toJSON(back) === M.toJSON(d), 'reopens the same diagram');
});

await test('TikZ export escapes LaTeX special characters', () => {
  assert(texEscape('printf("%d\\n", x_1);') === 'printf("\\%d\\textbackslash{}n", x\\_1);');
  assert(texEscape('a & b # {c} $ ^ ~') === 'a \\& b \\# \\{c\\} \\$ \\^{} \\textasciitilde{}');
});

await test('opening a non-diagram file gives a clear message', async () => {
  let msg = '';
  try { await readDiagramFile(new File(['%PDF-1.4 nothing here'], 'x.pdf')); } catch (e) { msg = e.message; }
  assert(/no diagram/.test(msg), msg);
});

const failed = results.filter((r) => !r.ok);
document.getElementById('summary').textContent =
  failed.length ? `${failed.length} of ${results.length} tests FAILED` : `All ${results.length} tests passed`;
document.body.dataset.done = 'true';
