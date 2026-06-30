# Viewport

A viewport is the answer to "what is on screen, and where". It holds a centre, a
zoom, a bearing and a size in pixels, and from those four things every other
question about the display is arithmetic.

    { centre: LatLng, zoom: number, bearing: number, width: number, height: number }

`tileSize` is carried alongside, because the pixel grid the viewport works in is
defined by it and a viewport built for 256-pixel tiles is not interchangeable
with one built for 512.

## Four spaces

Everything on a map is a point in one of four spaces, and most display bugs are a
value from one of them used as if it came from another.

| space       | units                  | origin                         | y direction |
| ----------- | ---------------------- | ------------------------------ | ----------- |
| geographic  | degrees                | equator and prime meridian     | north       |
| plane       | metres                 | projection centre              | north       |
| world pixel | pixels at a given zoom | north-west corner of the world | south       |
| screen      | pixels                 | top-left of the display        | south       |

Geographic to plane is the projection's business and is documented in
`projection.md`. This package owns the other two steps.

## Plane to world pixel

The world at zoom `z` is a square of

    worldSize(z) = tileSize * 2^z

pixels. `z` is real-valued here, not an integer: a viewport sitting at zoom 4.3
is a normal state, and only tile requests round it. The plane's extent is
`[-E, +E]` in both axes, with `E = WEB_MERCATOR_EXTENT_M`, so

    px = (x + E) / (2E) * worldSize(z)
    py = (E - y) / (2E) * worldSize(z)

The subtraction in `py` is the whole of the y flip, and it happens here and in
`tileFromPlane` and nowhere else.

World pixel x wraps modulo `worldSize`: a map showing the Pacific has copies of
the world either side of the one containing the centre, and a longitude of 179
and one of -181 are the same place. y does not wrap. Latitude beyond the Web
Mercator limit has no finite plane coordinate at all and is clamped by the
projection before it reaches this step.

## World pixel to screen

Take the offset from the centre in world pixels, rotate it by the bearing, and
add the screen centre:

    ox = px - centrePx                 (wrapped to the shortest way round)
    oy = py - centrePy

    sx = width  / 2 + ox * cos(b) + oy * sin(b)
    sy = height / 2 - ox * sin(b) + oy * cos(b)

`b` is the bearing in radians. Bearing is **the compass direction that appears at
the top of the screen**: at a bearing of 90 the map is turned so that east is up,
and a point due east of the centre is drawn above it. Check the formula against
that case rather than trusting the signs, because both sign conventions are
defensible and only one of them is this one.

The inverse rotates the other way:

    ox = sx' * cos(b) - sy' * sin(b)
    oy = sx' * sin(b) + sy' * cos(b)

with `sx' = sx - width / 2` and `sy' = sy - height / 2`.

The transform is a similarity: rotation, uniform scale, translation. There is no
pitch and no perspective, so a horizontal line on the ground is a straight line
on screen and a circle of fixed ground radius is a circle. That is a deliberate
limit of the model rather than an omission — pitch would make every one of these
a projective divide, and the label placement and hit testing in this codebase are
written against the affine case.

## Moving the camera

`panBy` shifts by a screen delta. It rotates the delta into world pixels first,
so panning right moves the map by a screen right regardless of the bearing.

`zoomAround` changes the zoom while keeping one screen pixel over the same ground
position. This is what a scroll wheel and a pinch both want, and it is not the
same as zooming about the centre. The order is fixed:

1. unproject the anchor pixel against the current viewport, giving a position;
2. build the candidate viewport at the new zoom, centre unchanged;
3. project that position against the candidate, giving where it would land;
4. shift the centre by the difference, in world pixels at the **new** zoom.

Doing step 4 at the old zoom is the common error, and it is invisible for small
zoom steps and obvious for large ones.

`rotateAround` is the same shape for bearing, and shares steps 1 to 4 with the
zoom case.

Each of these returns a new viewport. Nothing here mutates, so a gesture that
turns out to be cancelled is discarded rather than undone.

## Limits

A viewport is clamped on construction and after every move:

- zoom to `[minZoom, maxZoom]`, defaulting to `[0, 24]`;
- centre latitude to the Web Mercator limit;
- centre longitude normalised to `[-180, 180)`;
- bearing normalised to `[0, 360)`.

Clamping the centre is not the same as clamping the visible area. A viewport can
legitimately show space beyond the poles — the grey band above the top of the
world at low zoom — and the engine does not prevent it. A caller that wants the
map to stay full of world constrains its own centre.

`width` and `height` must be positive and finite. A zero-sized viewport arises
during layout, before the container has been measured, and returning nonsense for
it is worse than raising `INVALID_BOUNDS`.

## What is visible

`viewportBounds` returns the smallest geographic box containing the visible
region. Under rotation the visible region is a rotated rectangle and its bounding
box is larger than it, so the answer over-covers; it is the right answer for
"what might I need" and the wrong one for "is this point on screen", which is
`containsPosition`.

`visibleTiles` lists the tiles a frame needs. It takes the screen rectangle's
four corners into world pixels, bounds them, converts to a tile range at the
requested integer zoom, wraps x and clamps y to the grid. A tile crossing the
antimeridian appears once per world copy on screen, so the same tile can be
listed more than once with different world offsets; the list carries the offset
so a renderer can place both.

`fitBounds` inverts the question: given a geographic box and a padding in pixels,
find the largest zoom at which the box fits. It works on the rotated box, which
under a bearing is wider and taller than the box itself, so fitting at a bearing
zooms out further than fitting north-up would. That is the point of doing it: the
cheap version, fitting north-up and then turning the map, leaves the corners of
the box off the display. A box of zero extent has no largest zoom; it takes
`maxZoom`.

Padding may differ per edge, and asymmetric padding moves the centre as well as
the zoom — the box is centred in what is left of the display, not in the display.

## Errors

`INVALID_BOUNDS` for a non-positive size, an inverted box, or a fit whose padding
exceeds the viewport. `MALFORMED_INPUT` for a non-finite field.

## What this build does not do yet

Nothing in this document.
