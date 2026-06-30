# Labels

Two labels drawn on top of each other are worse than one label and a gap, so the
question this package answers is not "where does this text go" but "which of
these labels get drawn at all, and where".

Everything here works in screen pixels. Labels are laid out after the camera has
run, because a label's size does not change with the zoom while everything under
it does.

## Measuring

`measureText` needs metrics rather than a canvas, so the engine takes a
`FontMetrics`: an em size, an ascent, a descent, a line gap and an advance width
per code point. That makes measurement a pure function and lets the tests assert
exact numbers, which a real font's hinting would not.

An advance is given in font units and scaled by `size / unitsPerEm`. A code point
the metrics do not know takes the font's `defaultAdvance`, so an unknown glyph
still reserves room; dropping it instead makes the box too small and the text
overruns whatever was placed beside it.

Line height is `ascent + descent + lineGap`, all three scaled together. A box's
height is the line height times the number of lines, and its width is the widest
line — not the sum, which is the mistake that makes a wrapped label reserve a
strip the width of the whole string.

`wrapText` breaks on spaces and honours explicit newlines. A single word wider
than the limit is not broken: it overruns, and the box reports the width it
actually needs. Breaking mid-word would let the caller believe a limit was met
when the glyphs say otherwise.

## Anchors

An anchor says which part of the label sits on the position:

    top-left     top      top-right
    left         centre   right
    bottom-left  bottom   bottom-right

The name is where the _label_ is relative to the point, so `top` puts the label
above the point and `bottom-right` puts it below and to the right. A fixed offset
is added afterwards, in screen pixels, and it is applied in screen axes rather
than rotated with the map: a label sits above its point on the screen whatever
the bearing, which is what makes a rotating map readable.

## Overlap

Labels rotate with the map when the caller asks them to, so overlap is tested
between _oriented_ rectangles, not axis-aligned ones. Two convex shapes miss each
other exactly when some axis separates them, and for two rectangles the only axes
worth testing are the four edge normals — two per rectangle, and each pair is
parallel, so four tests settle it. An axis-aligned pair reduces to the ordinary
box overlap, and the code takes that path when both angles are zero rather than
running the general test on a special case.

Touching does not count. Two labels sharing an edge are not overlapping, which is
what lets a caller pack them edge to edge by asking for no padding; clearance is
expressed as padding, not as a fudge inside the overlap test.

Padding grows each rectangle before the test. It is applied per label, so a label
that wants clearance carries it, rather than every test carrying a global
constant.

## The index

Placed labels go into a uniform grid keyed by cell, not into the R-tree in
`indexing.md`. The difference is the access pattern: placement inserts and
queries alternately, and the packed tree is built once from everything it will
ever hold. A grid whose cell is about the size of a label touches a handful of
cells per query and needs no rebuilding.

The cell size is a parameter with a default of 64 pixels. Too small and a long
label spans many cells; too large and every query returns most of the labels. It
is not tuned automatically, because the right value depends on the caller's text
and guessing it from the first few labels would make the result depend on their
order.

## Placement

`placeLabels` takes a list of requests, each with a position, a size, a priority
and the anchors it will accept in order of preference. It works through them by
descending priority, breaking ties by the order they were given, and for each one
takes the first candidate anchor that does not collide with anything already
placed. A request with no free candidate is dropped and reported.

Greedy by priority is not optimal — a low-priority label can be blocked by a
high-priority one that had a second choice — and the alternative is a search over
every assignment, which is exponential and would have to be cut off anyway. What
matters more is that the answer is **stable**: the same requests in the same
order always give the same placement, so a label does not flicker between two
positions while the map is still.

Dropped labels are reported rather than silently discarded, because a caller that
knows a label was dropped can zoom or re-prioritise, and one that does not just
sees missing text.

## Labels along a line

A line label is placed at the point along a polyline where the text fits
straightest. The candidate positions are stepped along the line, and each one is
scored by the total turn — the sum of the absolute angle changes — over the span
the text would cover; the least total turn wins. Ties go to the candidate nearest
the middle of the line.

A span running off the end of the line is not a candidate. A line shorter than
the text has no candidate at all and the label is dropped, rather than being
drawn hanging off the end.

The reported angle is the direction of the span, folded so the text never reads
upside down: a direction in the western half turns by 180 degrees and the anchor
flips with it.

## Errors

`MALFORMED_INPUT` for a non-finite size, a negative priority, or an empty anchor
list. `EMPTY_GEOMETRY` for a line label on fewer than two points.

## What this build does not do yet

Nothing in this document.
