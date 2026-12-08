// Export to TikZ, using the course's TikZ styles, so a diagram drops
// straight into a .tex handout.
//
// The file compiles on its own (standalone class). The tikzpicture
// between the "copy from here" lines can be pasted into any document
// that defines the same styles. The diagram's JSON is kept in a comment
// at the end, so the file can be opened in the editor again.

import { CM, geometry, isContainer, textLines } from './shapes.js';
import { buildScene, drawOrder } from './render.js';

export const TIKZ_JSON_PREFIX = '% flow-diagram-json: ';

// The course's styles (see CLAUDE.md). Keep in step with the handouts.
const STYLES = String.raw`\tikzstyle{startstop} = [ellipse, draw=black, thick, align=center, minimum width=2.8cm, minimum height=1.2cm, fill=blue!10]
\tikzstyle{process}   = [rectangle, minimum width=3cm, minimum height=1cm, text centered, draw=black, fill=orange!20]
\tikzstyle{io}        = [trapezium, trapezium left angle=70, trapezium right angle=110, draw, thick, align=center, inner xsep=8pt, inner ysep=6pt, fill=orange!20]
\tikzstyle{decision}  = [diamond, aspect=2, text centered, draw=black, fill=white!10]
\tikzstyle{arrow}     = [thick,->,>=stealth]
\tikzstyle{loopbody}  = [rectangle, draw, thick, dashed]
\tikzstyle{function}  = [rectangle, minimum width=3cm, minimum height=1cm, text centered, inner xsep=0.35cm, draw=black, fill=green!20,
                         path picture={\draw ([xshift=0.25cm]path picture bounding box.north west) -- ([xshift=0.25cm]path picture bounding box.south west);
                                       \draw ([xshift=-0.25cm]path picture bounding box.north east) -- ([xshift=-0.25cm]path picture bounding box.south east);}]
\tikzset{every node/.append style={font=\ttfamily}}`;

const ANCHOR = { n: 'north', s: 'south', e: 'east', w: 'west' };
const LABEL_ANCHOR = { start: 'base west', end: 'base east', middle: 'base' };

// Numbers in cm, at most 2 decimals.
const num = (v) => {
  const r = Math.round(v * 100) / 100;
  return Object.is(r, -0) ? '0' : String(r);
};
// Editor px (y down) to TikZ cm (y up).
const at = (p) => `(${num(p.x / CM)},${num(-p.y / CM)})`;

// Escapes text for LaTeX. Text is in \ttfamily, where all these
// characters print as typed.
const TEX_ESCAPES = {
  '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', $: '\\$', '&': '\\&', '#': '\\#',
  '^': '\\^{}', _: '\\_', '%': '\\%', '~': '\\textasciitilde{}',
};
export function texEscape(text) {
  return String(text).replace(/[\\{}$&#^_%~]/g, (c) => TEX_ESCAPES[c]);
}

// A node's text: lines joined with \\ (which needs align=...).
function nodeText(text) {
  return textLines(text).map(texEscape).join(' \\\\ ');
}

function nodeFor(shape) {
  const style = shape.type;
  const opts = [style];
  const lines = textLines(shape.text);
  const g = geometry(shape);
  if (isContainer(shape)) {
    // A loop body is an empty dashed box; its label goes in its top-left corner.
    opts.push(`minimum width=${num(g.W / CM)}cm`, `minimum height=${num(g.H / CM)}cm`);
    if (shape.text.trim()) {
      opts.push(`label={[anchor=north west, align=left]north west:${nodeText(shape.text)}}`);
    }
    return `  \\node (${shape.id}) [${opts.join(', ')}] at ${at(shape)} {};`;
  }
  if (lines.length > 1 && style !== 'startstop' && style !== 'io') opts.push('align=center');
  // A shape the student made bigger keeps its size.
  if (shape.w) opts.push(`minimum width=${num(g.W / CM)}cm`);
  if (shape.h) opts.push(`minimum height=${num(g.H / CM)}cm`);
  return `  \\node (${shape.id}) [${opts.join(', ')}] at ${at(shape)} {${nodeText(shape.text)}};`;
}

// An arrow from anchor to anchor, through the editor's right-angle bends.
function drawFor(a) {
  const from = `${a.arrow.from}.${ANCHOR[a.fromSide]}`;
  const to = `${a.arrow.to}.${ANCHOR[a.toSide]}`;
  const bends = a.points.slice(1, -1);
  let path;
  if (!bends.length) {
    // A straight line: "|-" / "-|" keep it exactly vertical / horizontal.
    const vertical = a.fromSide === 'n' || a.fromSide === 's';
    path = `(${from}) -- (${from} ${vertical ? '|-' : '-|'} ${to})`;
  } else {
    path = [`(${from})`, ...bends.map(at), `(${to})`].join(' -- ');
  }
  return `  \\draw [arrow] ${path};`;
}

function labelFor(a) {
  const l = a.label;
  return `  \\node [anchor=${LABEL_ANCHOR[l.anchor]}] at ${at(l)} {${texEscape(l.text)}};`;
}

// Returns the .tex file as a string.
export function exportTikZ(diagram, json) {
  const scene = buildScene(diagram);
  const order = drawOrder(scene);
  const lines = [
    '% Flow diagram exported from the Flow Diagram Editor.',
    '% This file compiles on its own. To use the diagram in a handout, copy',
    '% the tikzpicture into a document that defines the same styles.',
    '\\documentclass[tikz, border=5pt]{standalone}',
    '\\usetikzlibrary{shapes.geometric, arrows}',
    STYLES,
    '\\begin{document}',
    '% ---- copy from here ----',
    '\\begin{tikzpicture}',
    ...order.map((g) => nodeFor(g.shape)),
    ...scene.arrows.map(drawFor),
    ...scene.arrows.filter((a) => a.label).map(labelFor),
    '\\end{tikzpicture}',
    '% ---- to here ----',
    '\\end{document}',
    '',
    '% The diagram, so this file can be opened in the editor again:',
    TIKZ_JSON_PREFIX + JSON.stringify(JSON.parse(json)),
    '',
  ];
  return lines.join('\n');
}

// Finds the diagram JSON in a .tex file made by exportTikZ, or null.
export function extractJSONFromTikZ(text) {
  const line = text.split(/\r?\n/).find((l) => l.startsWith(TIKZ_JSON_PREFIX));
  return line ? line.slice(TIKZ_JSON_PREFIX.length) : null;
}
