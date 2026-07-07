# Elevation rasters

A regular grid of heights, and the things drawn from one: slope, aspect,
hillshade and contours.

## The grid

A grid is a rectangle of samples with a geographic extent, a width and a height
in samples, and a flat array of heights in row-major order starting at the
north-west corner. Row-major from the north-west is the order every raster format
in this area writes, and reading a grid bottom-up because the plane's y axis
points north is the single commonest way to produce a hillshade lit from the
wrong side.

A sample is a point, not a cell. The extent runs from the centre of the first
sample to the centre of the last, so a grid of `w` samples spans `w − 1` intervals
and the spacing is the extent divided by that, never by `w`. Getting this wrong
scales every slope by `w / (w − 1)`, which is invisible on a large grid and badly
wrong on a small one.

A height may be absent, written as `null`. Absent is not zero: sea level is a
real height and a hole in the data is not. Anything computed from a
neighbourhood containing an absent sample is itself absent.

`sampleAt` reads a height at a position by bilinear interpolation of the four
samples around it, and is absent if any of those four is. `resolutionOf` gives
the ground distance between samples in metres, north-south and east-west
separately, since a degree of longitude is shorter than a degree of latitude
everywhere but the equator.

## Slope and aspect

Both come from the gradient, and the gradient is estimated by the third-order
finite difference over the eight neighbours of a sample — Horn's method. The
weights are 1, 2, 1 along each edge:

```
dz/dx = ((c + 2f + i) − (a + 2d + g)) / (8 · spacingX)
dz/dy = ((g + 2h + i) − (a + 2b + c)) / (8 · spacingY)
```

for the neighbourhood written `a b c / d e f / g h i` reading west to east and
north to south. The centre sample takes no part in its own gradient, which is
what makes the estimate insensitive to a single bad sample.

Slope is `atan(hypot(dz/dx, dz/dy))` in radians, and rises with the vertical
exaggeration applied to the heights before the difference is taken.

Aspect is the compass direction the surface faces, which is downhill:
`(90 − atan2(dz/dy, −dz/dx)) mod 360`, in degrees clockwise from north. The
`90 −` is the conversion from a mathematical angle, measured anticlockwise from
east, to a bearing, measured clockwise from north; folding the raw angle into
0 to 360 instead leaves every aspect a quarter turn out and mirrored, which
still reads as a plausible map. Note `dz/dy` above is south minus north, so it
is negative where the ground rises northward. Aspect is undefined where the
slope is zero — a flat
sample faces nowhere, and reporting north for it draws a false lineation across
every plain.

An edge sample has no full neighbourhood. Its gradient is taken over the
neighbours it does have, with the missing side mirrored from the present one,
which leaves the edge slope biased low rather than absent.

## Hillshade

The standard illumination model: a light at an azimuth and an altitude, both in
degrees, giving a brightness from 0 to 1 at each sample.

```
brightness = cos(zenith)·cos(slope) + sin(zenith)·sin(slope)·cos(azimuth − aspect)
```

where `zenith` is 90° minus the altitude. Negative brightness is clamped to zero:
a surface facing away from the light is unlit rather than negatively lit.

The default light is at azimuth 315° and altitude 45°, from the north-west. That
is conventional and it is not arbitrary: a relief lit from the south-east reads as
inverted to most people, hills becoming hollows, and the illusion is strong enough
that it survives being told about it.

## Contours

A contour is the line along which the surface is at a given height. Extraction is
by marching squares over each cell of four neighbouring samples, classified by
which of the four corners are above the threshold, giving sixteen cases of which
fourteen are unambiguous.

The two ambiguous cases are the saddles, where opposite corners are above and the
other two below. Both readings are geometrically valid and they connect the
segments in opposite ways, so the choice has to be made consistently or the
extracted lines cross themselves. It is settled by the average of the four
corners: above the threshold the high corners join, below it the low ones do. The
average, not the centre sample, because there is no centre sample — the cell is
four corners with nothing in the middle.

Segments are stitched into rings and open lines: a run that returns to its start
is a ring, and one that ends at the edge of the grid is an open line, and the two
must be told apart because only a ring can be filled.

Each level is extracted independently. Levels do not interact, and a contour at
100 metres is the same line whether or not one at 200 was asked for.

## Errors

`MALFORMED_INPUT` for a grid whose height count does not match its width times
its height, a width or height below two, a non-finite spacing, an azimuth or
altitude out of range, or a contour level list that is not increasing.
`INVALID_BOUNDS` for an extent with no extent. `EMPTY_GEOMETRY` for a grid of no
samples at all.

## What this build does not do yet

Contours are specified above and are not extracted. `contourLines` raises
`NOT_IMPLEMENTED`. What is missing is the sixteen-case marching-squares
classification, the saddle rule the two ambiguous cases need, and the stitching
of the loose per-cell segments into rings and open lines. The pieces that stand
apart from those are built and tested: reading a cell's four corners,
`cellAverage` for the value a saddle turns on, the levels a given interval puts
inside a grid's range, and the interpolation of one crossing along one cell
edge. The grid, the gradient, slope, aspect and hillshade are all built and
tested as well.
