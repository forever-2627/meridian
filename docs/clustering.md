# Clustering

Drawing ten thousand points at zoom three draws one dark smear. Clustering
replaces a crowd with a single mark carrying a count, and the question the rest
of this file answers is which points join which mark, and what the mark stands
for once they have.

## What a cluster is

A cluster is a set of one or more points, a representative position, and a
weight. A point carries a weight of its own, defaulting to one, and a cluster's
weight is the sum of the weights of its members: clustering ten stops that serve
one passenger each is not the same thing as clustering one stop that serves ten,
and a count that has forgotten the difference cannot be scaled by.

The representative position is the weighted mean of the members, in the plane
rather than on the sphere. Averaging longitude and latitude directly puts the
mean of two points either side of the antimeridian in the middle of the wrong
ocean, so points are projected before they are averaged and the mean is
unprojected afterwards.

A cluster of exactly one point is still a cluster. Reporting a lone point as
something else forces every caller to handle two shapes for one idea, and the
lone point is the common case at the zoom levels anybody looks closely at.

## Grid clustering at one zoom

Points are clustered by the cell they fall in. The cell size is given in pixels
at the zoom being drawn, which is the unit that matters: a cluster exists to stop
marks overlapping on a screen, and marks overlap in pixels rather than in metres.
A radius of sixty pixels at zoom nine means the same amount of screen at zoom
three, and a different amount of ground.

The cell a point falls in is its world coordinate at that zoom divided by the
cell size and rounded down. A point exactly on a cell boundary belongs to the
cell to the east and south of it, which is the convention the rest of this
project uses for a half-open interval and is stated here because the alternative
is equally reasonable and produces different clusters.

Cells are visited in reading order from the north-west, and the clusters come
back in that order. Two runs over the same points at the same zoom produce the
same clusters in the same order, including the order of the members inside each
one, which is what lets a caller diff two frames rather than redraw them.

The world wraps in x and clustering respects that: a point at longitude 179 and
one at longitude -179 are two cells apart at low zoom, not a world apart. It does
not wrap in y, since the projection does not reach the poles.

## Distances between clusters

The separation of two clusters is the distance between their representative
positions, in pixels at the zoom in question. That is what a caller needs to
decide whether two marks would collide, and it is not the same ordering as the
distance in metres: near the poles a pixel covers far less ground than at the
equator, so two clusters that are far apart in metres can be adjacent on screen.

## What this build does not do yet

A cluster hierarchy is specified here and not built. `clusterHierarchy` raises
`NOT_IMPLEMENTED`.

The hierarchy is one structure covering every zoom rather than a fresh clustering
per zoom. It is built from the deepest zoom upward: the clusters at one zoom are
the input to the clustering at the zoom above, so a cluster at zoom five is made
of clusters at zoom six and not directly of points, and a point's weight reaches
the top by having been carried through every level between. Building each zoom
from the points instead is what makes a mark jump sideways as the map zooms out,
because two independent clusterings of the same points agree about nothing.

Each cluster in the hierarchy also knows its expansion zoom: the first zoom at
which its members no longer fall in one cell, which is where a click on the mark
should take the map. That number is a property of the tree and not of any one
level, so it can only be worked out once the level below is in hand.

The single-zoom grid clustering above is built and tested, along with the weights,
the wrapped cell arithmetic and the pixel separations.

## Errors

`MALFORMED_INPUT` for a cell size that is not finite and positive, a zoom outside
the tiling scheme's range, or a weight that is negative or not finite.
`EMPTY_GEOMETRY` for clustering no points at all, since there is no representative
position for nothing.
