# Flow Diagram Editor

A browser-based editor for drawing programming flow diagrams, built for
CPSC 100 (Introduction to Programming in C, Selkirk College). It has two
uses:

1. **Instructor demos**: drawing diagrams live on a projector in lectures
   and tutorials, and exporting diagrams for course handouts.
2. **Student use**: students draw flow diagrams for practice in
   tutorials, and export them to upload to Moodle for assignments.

The instructor also plans to use it in a second course taught in
**Python**, so keep features and wording language-neutral: nothing that
only makes sense for C (e.g. trace mode shows "?" for a variable with
no value yet, which fits both C's garbage and Python's "not defined").

Students are first-year programmers using college lab computers or their
own laptops. The editor must work with no install, no login and no
account: they open a link and start drawing.

## Hosting and stack

- Hosted on **GitHub Pages** as a static site. No server and no backend;
  everything runs in the browser.
- Prefer **plain HTML, CSS and JavaScript (ES modules) with no build
  step**, so the repo deploys to Pages as-is and stays easy to maintain.
  Add a build tool (e.g. Vite) only if a real need comes up, and say why.
- Render diagrams as **SVG**. Keep dependencies minimal; vendor any
  library you need (e.g. a PDF library) instead of relying on a CDN at
  runtime, so the editor keeps working if a CDN is blocked on the lab
  network.
- Must work in current Chrome, Edge and Firefox on Windows, macOS and
  ChromeOS. Mouse is the main input; trackpads must work too.

## Diagram notation (must match the course)

The course's existing diagrams are TikZ. The editor's shapes and look
must match them so that live demos, handouts and student work all look
the same. The TikZ styles are:

```latex
\tikzstyle{startstop} = [ellipse, draw=black, thick, align=center, minimum width=2.8cm, minimum height=1.2cm, fill=blue!10]
\tikzstyle{process}   = [rectangle, minimum width=3cm, minimum height=1cm, text centered, draw=black, fill=orange!20]
\tikzstyle{io}        = [trapezium, trapezium left angle=70, trapezium right angle=110, draw, thick, align=center, inner xsep=8pt, inner ysep=6pt, fill=orange!20]
\tikzstyle{decision}  = [diamond, aspect=2, text centered, draw=black, fill=white!10]
\tikzstyle{arrow}     = [thick,->,>=stealth]
% Added for the editor (not in the original course styles):
\tikzstyle{loopbody}  = [rectangle, draw, thick, dashed]
\tikzstyle{function}  = [rectangle, minimum width=3cm, minimum height=1cm, text centered, inner xsep=0.35cm, draw=black, fill=green!20,
                         path picture={\draw ([xshift=0.25cm]path picture bounding box.north west) -- ([xshift=0.25cm]path picture bounding box.south west);
                                       \draw ([xshift=-0.25cm]path picture bounding box.north east) -- ([xshift=-0.25cm]path picture bounding box.south east);}]
\tikzset{every node/.append style={font=\ttfamily}}
```

So, in the editor:

| Shape | Use | Look |
|---|---|---|
| Oval (`startstop`) | Start / Stop | ellipse, light blue fill (`blue!10` ≈ `#E6E6FF`) |
| Rectangle (`process`) | process, variable assignment | orange fill (`orange!20` ≈ `#FFE6CC`) |
| Parallelogram (`io`) | input / output | slanted sides, same orange fill |
| Diamond (`decision`) | condition | white fill, about twice as wide as tall |
| Loop body | boundary around the shapes in a loop body (W5) | dashed rectangle, no fill; holds process, io and decision shapes; resizable |
| Function | function call (W7) | "predefined process": rectangle with a double line at each end, light green fill (`green!20` = `#CCFFCC`) |
| Arrow | flow | solid line with a stealth arrowhead |

- All text in shapes is **monospace**.
- Decision diamonds have exactly two outgoing arrows, labelled
  **True** and **False**.
- **Loop-back arrows** run from the last shape in the loop body back up
  to the decision diamond. Arrows never start or end on the loop body
  itself (it has no connection points); they cross its dashed border. They must route cleanly around shapes with
  right-angle bends, as in the TikZ `-- ++(-2.4,0) |-` paths, never cut
  diagonally across the diagram.
- Arrow labels (True / False / "loop back") sit beside the arrow.
- Every shape can be resized, but never smaller than its text. Shapes
  inside a loop body move with it.

### Shape ladder

The course unlocks shapes week by week:

| Week | Shapes available |
|---|---|
| W1–W3 | oval, rectangle, parallelogram, arrow |
| W4 | + diamond |
| W5–W6 | + loop-back arrow, loop body |
| W7+ | full set (+ function) |

The editor does **not** limit its palette by week (no `?week=` setting):
there is one version of the app, with every shape, for every week.

## Features, in build order

Build in milestones. Each one should leave a working, deployable editor.

1. **Core editor**: add each shape from a palette, edit its text, drag to
   move, delete; connect shapes with arrows; True/False labels on
   decision arrows; export to **PDF** and **PNG**; save and load a
   `.json` diagram file.
2. **Test plan panel**: a toggle that opens a right-hand panel where
   students write the test plan for the program they are planning (see
   "Test plan panel" below). Build this next: the assignments' design
   questions need it. Milestone 2 also adds **undo/redo** (Undo and Redo
   buttons in the left panel's Edit section, Ctrl+Z / Ctrl+Y), which
   the test plan needs.
3. **Classroom-ready**: autosave to the browser so a closed tab does not
   lose work, snap-to-grid and alignment guides, clean right-angle arrow
   routing (especially loop-backs), keyboard shortcuts. **No starter
   templates** (`if`, `while`, ...): students must practise building
   these patterns from scratch. A possible later idea: a separate tab
   of fixed worked examples that students can look at and copy from.
4. **Demo mode**: large, high-contrast rendering for a projector, and a
   **trace mode** that steps through the diagram highlighting the current
   shape and showing variable values, to match the course's tracing
   exercises.
5. **Later / optional**: export to TikZ using the styles above, so
   diagrams drop straight into the course's `.tex` handouts; checking a
   student diagram against an answer key.

## Test plan panel

Since December 2026, Question 1 of most CPSC 100 assignments is a
**design question**: students hand in a flow diagram and a test plan, and write
no code. The editor is where they plan the program, so the test plan
belongs beside the diagram.

**What students see**

- A **Test plan** toggle button in the toolbar opens and closes a panel
  on the right of the canvas. The panel takes its own space and the
  canvas gets narrower, so the panel never covers the diagram. It is
  closed when the editor first opens; remember whether it was open
  (with the autosave).
- The panel holds one table with exactly these column headers, in this
  order: **Input**, **Expected output**, **What this test checks**.
  These are the words the assignment sheets use, so keep them.
- Each row is one test, numbered Test 1, Test 2, ... A new diagram
  starts with **three empty rows**. An **Add test** button adds a row
  and each row has a delete button. There is no maximum: some
  assignments ask for four or five tests.
- Cells are multi-line text boxes that grow as you type. Input and
  output often span several lines (several numbers typed, several lines
  printed). **Input** and **Expected output** use the monospace font,
  because the output must be written exactly as the program prints it.
  **What this test checks** uses the normal font.
- Tab and Shift+Tab move between cells. While the cursor is in a cell,
  the diagram's keyboard shortcuts (Delete, Enter, undo) must not act on
  the diagram.
- The panel can be made wider or narrower by dragging its left edge. On
  a narrow window it may sit below the canvas instead.
- The panel is always available; Assignment 1 uses it.

**What the editor must not do**

- It does not fill in, suggest, check or work out expected outputs, and
  it does not run anything. Working out the expected output by hand is
  the point of the exercise (see the non-goals).
- Empty cells show only a grey placeholder, e.g. "what you type", "the exact lines it prints", "e.g. the time is
  under an hour".

**Saving and exporting**

- The tests are part of the diagram: add a `tests` list to the saved
  JSON, e.g. `"tests": [{"input": "150\n1 30", "expected": "Average
  speed: 100.0 km/h", "checks": "a normal trip"}]`. Bump the format
  `version`; older files with no `tests` open with three empty rows.
  Tests go into autosave and undo/redo like any other change.
- **PDF and PNG exports include the test plan** as a table under the
  diagram, with the same three headers, so one file holds everything
  the design question asks for. Leave out empty rows. If every row is
  empty, export the diagram alone. Add a checkbox in the export dialog,
  on by default, to leave the table out. SVG export stays diagram only.
- The JSON embedded in an exported file includes the tests, so a
  submission reopens with its test plan.
- In demo mode (milestone 4) the panel uses the large projector text
  too.

**Tests to add** (in `tests/`): the JSON round trip keeps the tests and
their line breaks; an older file with no `tests` opens; an export with
an empty test plan has no table; undo removes a typed row.

## Student submission rules

- In tutorials, students draw diagrams for practice and do not hand them
  in. In assignments, they export a diagram and upload it to Moodle.
- The editor does **not** impose a filename format. On export, students
  type their own filename (default to something simple like
  `diagram.pdf`); the assignment sheet tells them what to call it.
- **Embed the diagram's JSON in every exported PDF/SVG** (e.g. as PDF
  metadata or an attached file). This lets the instructor reopen a
  submission in the editor and makes automatic checking possible later.
- Design questions (a diagram and a test plan, no code) are uploaded
  as one exported PDF that holds both; see "Test plan panel".
- Diagrams are graded on: (1) every step matches the student's actual
  code (in a design question: the diagram solves the problem described); (2) correct flowchart symbols; (3) one box per meaningful step,
  not one box per line of code; (4) legible, accurate labels. The editor
  should make these easy to get right (clear shapes, readable text) but
  must not do the student's thinking for them: no auto-generating a
  diagram from code.

## Non-goals

- No accounts, no server-side storage, no collaboration features.
- No generating diagrams from C code.
- Not a general-purpose diagramming tool: only the shapes above.

## Writing style for anything students read

- The course's weekly sessions are **tutorials**, never "labs".
- Plain, short wording; students are beginners and many are not native
  English speakers.
