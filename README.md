# Pegboard Holder Maker

Photo of a tool in, printable pegboard holder (STL) out. Runs entirely in the browser; photos are never uploaded.

## Use it
Open `dist/index.html` in a browser (it is one self-contained file), or run `npm install` and `npm run dev`.

1. **Photo**: tool from straight above, with a ruler or bank card beside it.
2. **Scale**: drag a line over a known length and type the length.
3. **Trace**: drag a box for an automatic outline, or click around the tool. Adjust the points.
4. **Design**: pick a holder style and board, drag the yellow edges, download the STL.

## Units
The mm / in switch at the top changes every measurement in the app at any time. Inches can be typed as fractions, such as 5 7/8, and turn into decimals. Sizes are stored in millimeters, so switching never changes the design. The STL is always in millimeters, which is what slicers expect.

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
- Separate pegs print lying flat, which makes them strong. Print one first and check it in your board.
- Press the pegs into the sockets on the back with a drop of glue. Hooks go in the top row, pointing up
  (Skådis: all pegs are hooks and point down).
- To mount on round holes, tilt the top of the holder towards the board, push the hooks in, then swing the bottom down.

## Develop
- `npm test` checks the geometry, peg fit, STL output and auto-trace
- `npm run build` type-checks and writes `dist/index.html`

| File | Job |
| --- | --- |
| `src/trace.ts` | automatic outline |
| `src/geometry.ts` | 2D maths, hanging angle, best grab position |
| `src/pegs.ts` | board sizes, hook shape, check that the hook can be tilted in |
| `src/holder.ts` | builds the solid (manifold-3d) and the print layout |
| `src/units.ts` | showing and typing sizes in mm or inches |
| `src/label.ts` | raised lettering from the browser's own font |
| `src/editor.ts`, `src/wall.ts`, `src/preview.ts` | photo, front view, 3D view |
| `src/main.ts` | steps, form, files |
