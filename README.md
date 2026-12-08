# Flow Diagram Editor

A browser-based editor for drawing flow diagrams in CPSC 100
(Introduction to Programming in C). Students open the link and start
drawing. They do not need to install anything, log in or make an account.

**Open the editor:** <https://selkirk-cpsc.github.io/flow-diagram-editor/>

Shapes and styles match the course's TikZ diagrams: start/stop ovals,
process boxes, input/output parallelograms, decision diamonds, and
stealth arrows. All text is monospace. There are also a dashed loop body
boundary and a green function block.

## Using it

- **Add a shape**: click it in the palette (it goes under the selected
  shape) or drag it onto the diagram. Type its text, then press Enter.
  Use Shift+Enter for a new line.
- **Edit text**: double-click a shape, or select it and press Enter.
- **Help**: click **Help** (top right) or press `?` for a short guide
  to everything below, including the keys.
- **Draw an arrow**: point at a shape to see its blue dots, then drag
  from a dot to another shape. The first arrow out of a decision is
  labelled True, the second False. Double-click a decision arrow to swap
  them.
- **Label an arrow** (e.g. "loop back"): double-click it.
- **Move an arrow's path**: click the arrow, then drag a circle (a
  corner) or a square (the middle of a line). The arrow keeps its right
  angles. Click **Auto route** to let the editor choose the path again.
- **Move**: drag a shape. It snaps into line with nearby shapes. Turn on
  **Snap to grid** to make shapes also jump to the grid of dots (every
  0.5 cm); the editor remembers the setting.
- **Resize**: select a shape and drag a corner. **Reset size** undoes it.
- **Loop body**: a dashed boundary. Select it and click a shape in the
  palette to add that shape inside it. Shapes inside move with it.
  Arrows do not attach to the loop body itself: draw the loop-back arrow
  from the last shape inside it to the decision.
- **Delete**: select a shape or arrow and press Delete.
- **Test plan**: click **Test plan** (top right) to open a table beside
  the diagram: one row per test, with Input, Expected output and What
  this test checks. Tab moves between boxes; **Add test** adds a row.
  PDF and PNG exports put the filled-in rows under the diagram (a
  checkbox in the export window leaves them out).
- **Keys**: arrow keys nudge the selected shape (Shift: further);
  Ctrl+D copies it (Ctrl+C / Ctrl+V also work; a loop body is copied with
  its contents); Ctrl+S saves, Ctrl+O opens; + and − zoom. The Help
  window lists them all.
- **Trace**: click **Trace** to step through the diagram one shape at a
  time (Page Down / Page Up, or a presentation clicker). The current
  shape is highlighted; at a decision the presenter chooses True or False
  (T / F). Add a column per variable and type the values in the trace
  table: the editor never works them out. The trace is not saved.
- **Demo mode**: for a projector. The diagram fills the screen with
  thicker lines, stronger colours and bold text, and the buttons, hint
  bar and test plan use larger text. Exports are not changed.
- **Undo / Redo**: the buttons at the top of the Edit section, or
  Ctrl+Z and Ctrl+Y (⌘Z and ⌘⇧Z on a Mac).
- **Zoom and move around**: pinch or Ctrl + scroll to zoom. Scroll or
  drag the background to move around.
- **Autosave**: the diagram and test plan are kept in the browser as you
  work, and come back the next time the editor opens in that browser.
  **New** starts a fresh one.
- **Save… / Open…**: save a `.json` file and open it again later.
- **Export PDF / PNG / SVG / TikZ**: PDF is the main button, as it is the
  file to hand in (the Help dialog says so too). The student types the file name. TikZ
  makes a `.tex` file using the course's TikZ styles; it compiles on its
  own, and its `tikzpicture` can be pasted into a handout. Every
  export also stores the diagram inside the file, so **Open…** can load
  an exported PDF, PNG or SVG back into the editor.

## Hosting on GitHub Pages

There is no build step. In the repository settings, under **Pages**, set
the source to "Deploy from a branch", choose `main` and `/ (root)`. The
editor is then at <https://selkirk-cpsc.github.io/flow-diagram-editor/>.

To run it locally, serve the folder with any static web server, e.g.:

```sh
python3 -m http.server
```

then open <http://localhost:8000/>. (Opening `index.html` directly from
disk does not work, because browsers block ES modules on `file://`.)

## Tests

With the local server running, open <http://localhost:8000/tests/>.
The page runs the tests and shows pass/fail for each one.

## Files

| File | What it does |
|---|---|
| `index.html`, `css/editor.css` | Page layout and styles |
| `js/main.js` | The editor: palette, mouse input, text editing, files |
| `js/shapes.js` | Shape styles and sizes (follows the TikZ styles) |
| `js/model.js` | Diagram data and the `.json` file format |
| `js/routing.js` | Right-angle arrow routing |
| `js/testplan.js` | Test plan helpers and the table drawn under exports |
| `js/history.js` | Undo / redo history |
| `js/trace.js` | Trace mode: where a trace starts and where each step goes |
| `js/autosave.js` | Keeps the diagram in the browser between visits |
| `js/render.js` | Draws a diagram as SVG |
| `js/pdf.js` | PDF writer (no library needed) with the diagram attached |
| `js/tikz.js` | TikZ export using the course styles |
| `js/png.js` | Stores the diagram inside PNG files |
| `js/export.js` | Export to SVG / PNG / PDF and reading them back |
