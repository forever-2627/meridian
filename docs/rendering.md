# Drawing a frame

How a set of features and a set of style layers become marks on a canvas. The
work is split in two on purpose: building the scene is arithmetic over
coordinates and produces a value, and painting the scene is a sequence of calls
on a drawing surface and produces nothing. Only the second half needs a browser,
so only the second half is hard to test, and it is kept as thin as it can be.

## The scene

A scene is a flat, ordered list of draws in screen pixels, together with the size
it was built for. Nothing in it refers to a feature, a layer's expressions or a
position on the ground: every value has already been resolved and every
coordinate has already been projected. A painter that is handed one needs no
access to the style, and a scene built for a viewport can be painted twice
without the styling being redone.

There are four kinds of draw, matching the four layer kinds: a fill, a line, a
circle and a text. Each carries its layer's id, which is what lets a frame be
attributed back to the rule that asked for it.

### Order

Draws come out in the order they are to be painted: by the layer's sort key,
and within one key by the order the features were given. The sort is stable.
Two features with the same key must come out in the same order on every frame
or the map flickers where they overlap, and a flicker that appears only where
two shapes touch is very hard to attribute to a sort.

### Projection and simplification

Positions are projected through the viewport, so a draw is in screen pixels with
the origin at the top-left corner of the surface and y downward. Simplification
happens **after** projection and its tolerance is therefore in pixels — a
quarter of a pixel by default, which is below what any display can show. A
tolerance in degrees would be sixty-five thousand times coarser at zoom 2 than at
zoom 18 — sixteen levels, each halving the ground a pixel covers — so a single
number could not serve both.

A ring is simplified as a ring: the closing point moves with the first one and
the result is still closed. Simplifying it as an open path is how a polygon
acquires a notch at its start.

### The bleed

Clipping is to the surface grown by a margin, never to the surface itself. A
shape clipped exactly at the edge loses whatever its style would have drawn
_over_ the edge — half a line width, a circle's radius and stroke, a label's
padding — and the loss reads as a seam running down the side of the map. The
margin is the widest such overhang among the draws being built, so it depends on
the style and is not a constant.

A feature that falls entirely outside the grown box produces no draws and is
counted as skipped. The count is reported on the scene: it is the cheap measure
of whether an index is worth adding, and unlike a timing it is the same number
on every machine.

### Winding

A polygon is stored as its outer ring followed by its holes, with the outer ring
clockwise and every hole anticlockwise, and it is painted with the non-zero rule.
Winding, not the even-odd rule, because even-odd cannot tell a hole from a second
disjoint part of the same polygon, and a multipolygon whose parts overlap comes
out with the overlap punched out.

### Text

A text draw is produced only where the resolved `text-field` is a non-empty
string. An empty label is not drawn faintly or drawn as nothing: it is not a
draw at all, because a placement engine that is handed one reserves room for a
mark nobody will ever see.

The anchor names the point of the text that sits at the draw's position:
`centre`, `left`, `right`, `top` or `bottom`. `left` means the text's left edge
is at the position, so the text extends to the right of it — the anchor is the
part of the label being pinned, not the direction it runs.

## Painting

The painter takes a scene and a drawing surface and issues one sequence of calls.
It computes nothing: any arithmetic that appears there is arithmetic that could
not be tested, so it belongs in the scene instead.

Opacity is applied at paint time, by multiplying the resolved colour's alpha by
the resolved opacity. Both are kept on the draw rather than being folded together
when the scene is built, because they come from separate style properties and a
scene that has already merged them cannot report which of the two made a feature
invisible.

### Device pixels

A canvas has two sizes: the one it occupies on the page, in CSS pixels, and the
one its backing store holds, in device pixels. On a display with a ratio of two
they differ by a factor of two, and a canvas whose backing store is set to the
CSS size is upscaled by the browser — the result is a map that is legible but
visibly soft, which is easy to mistake for a font problem.

The scene is always in CSS pixels. The painter sets the transform to the device
pixel ratio once, before anything is drawn, so nothing downstream of that has to
know the ratio. Sizes in the style — a line width, a circle radius, a text size —
are in CSS pixels for the same reason.

## The scale bar

A bar is the largest distance of the form 1, 2 or 5 times a power of ten whose
length on screen fits inside the room it has been given. One, two and five
because they are the numbers a reader can subdivide at a glance: half of a 2 km
bar is 1 km and a fifth of a 5 km bar is 1 km, whereas a third of a 3 km bar is
nothing anybody wants to work out. Rounding is always downward — a bar that
overflows its box is a layout fault, and one drawn shorter than it claims is a
lie about the map.

The length is measured at the row of the display the bar is drawn on, not at the
centre of the map. Mercator's scale grows as one over the cosine of the latitude,
so a tall window over Scandinavia differs by several percent between its middle
and its foot, and the bar is wrong by that much for no reason at all.

The printed ratio beside it — one to fifty thousand and so on — assumes the
display's pixels are the size the standard says they are, which almost none of
them are. That is why the bar is the primary readout and the ratio is a
secondary one: the bar stays true when the page itself is zoomed and the ratio
does not.

## Turning a layer off

A style the reader has edited is derived from the original, never stored beside
it. A hidden layer is **removed** from the derived style rather than given an
opacity of zero: the two look identical and are not, because a layer at zero
opacity is still matched, resolved, clipped and sorted for every feature it
covers, so turning off the heaviest layer on the map would save nothing.

A fade multiplies whatever the layer already said instead of replacing it, so a
style that varies its own opacity with the zoom goes on doing that at reduced
strength.

## Picking

What is under a pixel is answered against the features as they are drawn, not
against the ground: the index holds each feature's screen box and is rebuilt when
the camera moves. An index in ground coordinates would need every query
unprojected and a different notion of "within ten pixels" at each zoom, whereas
rebuilding this one is a single sort of the boxes.

The index narrows the search and does not decide it. A box overlapping the query
only means the feature might be near, so each candidate is measured properly: to
the nearest segment for a path, and to the shape itself for a polygon, which is
zero anywhere inside it. A hole counts as outside, and the distance then falls
back to the nearest edge — the hole's own edge, if that is nearest — so a click
just inside a hole still catches the shape the hole is in.

Hits come back nearest first. Among hits at the same distance, and everything
inside a polygon is at zero, the one drawn last wins: that is the one the reader
can see. The default reach is ten pixels, because a fingertip is not a pixel.

A click is a press and a release within a few pixels of each other. Measured
that way rather than by asking whether the viewport moved, since a drag of one
pixel moves it and is plainly not a drag.

## Errors

`MALFORMED_INPUT` for a non-finite pixel ratio, or one that is not positive.
`INVALID_BOUNDS` for a scene size with no extent. A feature whose geometry the
style cannot draw — a fill layer matching a point, say — is not an error: it
produces no draws, because a style is a set of rules over whatever arrives and a
source that gains a geometry type should not start raising.
