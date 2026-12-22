# Pegboard Maker

Photo of a tool in, printable pegboard holder (3MF or STL) out. Runs entirely in the browser; photos are never uploaded.

## Use it
Open `dist/index.html` in a browser (it is one self-contained file), or run `npm install` and `npm run dev`.

1. **Photo**: tool from above, with a ruler, bank card or sheet of paper beside it.
2. **Scale**: drag a line over a known length and type the length. Or choose **Card or paper** and click its four corners: that also straightens a photo taken at an angle.
3. **Trace**: draw loosely around the tool with the **Lasso** and the outline snaps to its edges, also on wood grain and next to shadows. Fix what it got wrong with the **Add** and **Remove** brushes, or drag the points. **Draw** makes an outline by hand. If you can measure the real tool, enter its length to correct the scale: a thick tool looks bigger than the ruler lying below it.
4. **Design**: pick a holder style and board, drag the yellow edges, download the 3MF (states its units, keeps the pegs as separate objects) or STL.

Your work is kept in the browser: after closing the tab, **Continue** on the first page brings it back. **Save** writes it to a file.

## Units
The mm / in switch at the top changes every measurement in the app at any time. Inches can be typed as fractions, such as 5 7/8, and turn into decimals. Sizes are stored in millimeters, so switching never changes the design. The files are always in millimeters, which is what slicers expect.

## Holder styles
- **Hooks**: two rounded arms with a gap for the handle. For pliers and strippers, choose **Between the handles**: one hook up into the V below the pivot, plus straight side guards outside the handles so a top-heavy tool cannot tip off. Drag the line to just below the head or shoulder. Each arm follows the outline above it; tick **Level hooks** to put both at the same height.
- **Loop or cup**: a collar that follows the tool's width, open at the front for the shaft if you like. Drag it below the tip to close it.
- **Grip and cup**: for pencils, pens and other straight tools with nothing to hang them by. A cup under the tip and a collar higher up, joined by the back plate. Drag the line to set the height of the grip.
- **Shaped cradle**: set **Drops in by** to put the tool in from the front and lower it into place, so the walls can hug the tool instead of leaving room for everything below to pass through.
- **Open tray**: follows the outline flat against the board.

Hooks and loops can be repeated as a rack and can carry a raised label. They print standing up, without supports.

## Pegs
**Peg every** sets how many board holes there can be from one peg to the next across a wide holder: 1 for every hole, 2 for every other one. 0 lets the app choose.

**Board thickness** is shown for every board. Boards are often thinner or thicker than the usual size, so measure yours: the pegs and hooks are made to fit it. Each board type remembers its own value.

## Printing
- Under **Printer**, enter the size of your bed to be warned about prints that do not fit.
- Under **Pegboard**, download the test piece and print it first: a hook to try in your board, and three sockets marked with one, two and three lines. Enter the gap of the best one as **Peg fit gap**.
- Separate pegs print lying flat, which makes them strong.
- Press the pegs into the sockets on the back with a drop of glue. Hooks go in the top row, pointing up
  (Skådis: all pegs are hooks and point down).
- To mount on round holes, tilt the top of the holder towards the board, push the hooks in, then swing the bottom down.

## Develop
- `npm test` checks the geometry, peg fit, output files, photo straightening and auto-trace
- `npm run build` type-checks and writes `dist/index.html`
- Pushing to `main` tests, builds and publishes to GitHub Pages (`.github/workflows/pages.yml`). Once per repository, set Settings > Pages > Source to **GitHub Actions**

| File | Job |
| --- | --- |
| `src/trace.ts`, `src/trace.worker.ts` | lasso and brushes to outline, in a worker |
| `src/segment.ts`, `src/maxflow.ts` | separates tool and background: colour models plus a minimum cut (GrabCut) |
| `src/rectify.ts` | straightens a tilted photo from four corners |
| `src/geometry.ts` | 2D maths, hanging angle, best grab position |
| `src/pegs.ts` | board sizes, hook shape, check that the hook can be tilted in |
| `src/mount.ts` | pegs and sockets as solids, the test piece |
| `src/holder.ts`, `src/kit.ts` | builds the solid (manifold-3d) and the print layout |
| `src/engine.ts`, `src/engine.worker.ts` | run the builder in a worker, so the page stays responsive |
| `src/stl.ts`, `src/threemf.ts` | output files, bed size check |
| `src/units.ts` | showing and typing sizes in mm or inches |
| `src/label.ts` | raised lettering from the browser's own font |
| `src/editor.ts`, `src/wall.ts`, `src/preview.ts` | photo, front view, 3D view |
| `src/settings.ts`, `src/store.ts` | remembered settings, autosave |
| `src/form.ts`, `src/main.ts` | form controls; steps, design form, files |
