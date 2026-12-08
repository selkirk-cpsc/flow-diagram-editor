// Trace mode: stepping through a diagram, one shape at a time, the way
// students trace a program by hand in tutorials.
//
// The presenter decides every step: Next follows the arrow out of the
// current shape, and at a decision they choose True or False. Variable
// values are typed into the trace table by hand. The editor never reads
// the shapes' text as code, so it never works out an answer.

import { isContainer } from './shapes.js';

// The shape a trace starts at: the Start oval, or else a shape that no
// arrow goes into. Returns a shape id, or null.
export function findStart(diagram) {
  const shapes = diagram.shapes.filter((s) => !isContainer(s));
  const hasIn = new Set(diagram.arrows.map((a) => a.to));
  const ovals = shapes.filter((s) => s.type === 'startstop');
  const start = ovals.find((s) => /^\s*start\s*$/i.test(s.text))
    ?? ovals.find((s) => !hasIn.has(s.id))
    ?? shapes.find((s) => !hasIn.has(s.id) && diagram.arrows.some((a) => a.from === s.id));
  return start?.id ?? null;
}

// Where the trace can go from a shape:
//   { kind: 'next', arrow }                     one way on
//   { kind: 'decision', true: arrow, false: arrow }   either may be null
//   { kind: 'end' }                             no arrow out (e.g. Stop)
export function nextStep(diagram, shapeId) {
  const out = diagram.arrows.filter((a) => a.from === shapeId);
  const shape = diagram.shapes.find((s) => s.id === shapeId);
  if (shape?.type === 'decision') {
    return {
      kind: 'decision',
      true: out.find((a) => a.label === 'True') ?? null,
      false: out.find((a) => a.label === 'False') ?? null,
    };
  }
  if (!out.length) return { kind: 'end' };
  return { kind: 'next', arrow: out[0] };
}

// The text of a shape on one line, for the trace table's Shape column.
export function shapeLabel(shape) {
  return shape ? shape.text.split('\n').map((l) => l.trim()).filter(Boolean).join(' ') : '';
}
