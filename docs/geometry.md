# Plane geometry

Everything in `src/engine/geometry` works in the projected plane, on
`PlanePoint` values in metres. Nothing here knows about latitude, longitude or
the curvature of the earth: a caller projects first, works in the plane, and
unprojects the answer. That division is deliberate. Spherical trigonometry is
expensive and awkward to reason about, and for the areas a map viewport covers
the plane is a faithful enough stand-in — provided the caller has chosen a
projection suited to the region, which is the caller's problem and not this
package's.

The one thing the package will not do is pretend. Where a plane answer differs
from the answer on the ellipsoid — area, most obviously — the function says so
in its name and its documentation, and the geodesy package is where the exact
version lives.

## Points and vectors

A `Vec2` is `{ x, y }`, structurally the same shape as a `PlanePoint`, and the
two are interchangeable at the type level on purpose: a point is a vector from
the origin. Functions that treat their argument as a displacement are named for
displacements (`add`, `scale`, `rotate`), functions that treat it as a location
are named for locations (`closestPointOnSegment`).

Every operation returns a fresh frozen object. Nothing mutates its arguments.
The cost of the allocation is real but small compared with the cost of a bug in
which a shared point drifts under a caller who did not expect it.

Two derived quantities are worth naming because their sign carries meaning:

- `cross(a, b) = a.x * b.y - a.y * b.x` is twice the signed area of the
  triangle `(0, a, b)`. Positive means `b` lies counter-clockwise of `a`.
- `orientation(a, b, c)` returns `1`, `-1` or `0` for counter-clockwise,
  clockwise and collinear, computed as `sign(cross(b - a, c - a))`. Collinearity
  is decided against an absolute tolerance of `1e-9` square metres, which at map
  scales is far below any coordinate a caller can meaningfully supply.

## Angles

`angleOf(v)` is the angle of a vector measured counter-clockwise from the
positive x axis, in radians, in `(-pi, pi]` — plain `atan2`. `angleBetween(a, b)`
is the unsigned angle between two vectors in `[0, pi]`, computed through
`atan2(|cross|, dot)` rather than `acos(dot / (|a| |b|))`. The `acos` form loses
most of its precision for nearly parallel vectors, which is exactly the case
that matters when simplifying a polyline, and the `atan2` form does not.

Bearings are a different convention — clockwise from north — and belong to the
geodesy package. This package does not convert between them; a caller that needs
a compass bearing out of a plane vector is asking a question about the map, not
about the geometry, and should ask the projection.

## Segments

A `Segment` is `{ a, b }`. A segment of zero length is legal and behaves as the
point it degenerates to: its closest point is that point, and its intersection
with anything is either that point or nothing.

`closestPointOnSegment(segment, point)` projects onto the infinite line and then
clamps the parameter to `[0, 1]`. It returns both the point and the parameter,
because callers that are walking a polyline need to know _where_ along the
segment the foot landed, and recomputing it from the point loses precision near
the ends.

`segmentIntersection(p, q)` distinguishes four outcomes and reports which:

| kind        | meaning                                                          |
| ----------- | ---------------------------------------------------------------- |
| `none`      | the segments do not meet                                         |
| `point`     | they cross, or touch, at exactly one point                       |
| `collinear` | they lie on a common line and overlap in a sub-segment           |
| `touching`  | an endpoint of one lies on the other, and they are not collinear |

`touching` is separated from `point` because a caller stitching a ring together
cares a great deal about the difference between two edges that cross and two
edges that share an endpoint, and folding them together forces every such caller
to re-derive the distinction. The `collinear` result carries the overlapping
sub-segment, not merely a flag.

## Polygons

A polygon is a `Ring` — a readonly array of points — optionally followed by hole
rings. Rings are stored **open**: the closing point is not repeated. Callers
whose data arrives closed pass it through `openRing`, which drops a final point
equal to the first and leaves anything else alone.

Winding decides which side is inside. The package uses the convention that an
outer ring is counter-clockwise and a hole is clockwise, both in a plane whose y
axis increases northward. `signedRingArea` is the shoelace sum, halved, and
carries that sign; `ringArea` is its absolute value. A ring of fewer than three
distinct points has zero area and is not an error — an empty geometry is a
perfectly ordinary thing for a clip to produce.

`ringCentroid` is the area-weighted centroid, which for a degenerate ring falls
back to the arithmetic mean of the vertices. That fallback matters: the
area-weighted formula divides by the signed area, and a ring collapsed onto a
line would otherwise return infinities. The mean is the limit of the correct
answer as the area vanishes, so the fallback is the continuous choice, not a
patch over a division.

`pointInRing` uses the crossing-number rule, counting how many times a ray cast
in the `+x` direction crosses the ring's edges. A point exactly on an edge is
reported as **inside**, and the test for it is exact rather than a tolerance:
the point is on the edge if the orientation determinant is within the
collinearity tolerance and the point lies within the edge's bounding box.
`pointInPolygon` applies `pointInRing` to the outer ring and then excludes any
point that also falls inside a hole.

## Simplification

Two algorithms, because they answer different questions.

`simplifyDouglasPeucker(points, tolerance)` keeps the endpoints and recursively
keeps whichever intermediate point lies furthest from the chord, stopping when
that distance falls below `tolerance` metres. It guarantees a bound on the
distance between the simplified line and the original — no point of the input is
further than `tolerance` from the output — which is what a caller wants when the
question is "how wrong may this be on screen".

`simplifyVisvalingam(points, count)` repeatedly removes the vertex whose
triangle with its two neighbours has the smallest area, until `count` vertices
remain. It gives no distance guarantee at all, and in exchange it answers the
other question — "give me exactly this many points" — which the recursive
algorithm cannot answer without a search over tolerances. The effective areas
are kept monotonic: when a vertex is removed, its neighbours' recomputed areas
are raised to at least the removed vertex's area, so that a point cannot survive
a coarser simplification than one that already discarded it.

Neither algorithm closes rings. Simplifying a ring means simplifying its open
point list and accepting that the closing edge is not considered; a ring
simplified to fewer than three points is returned as it stands rather than being
padded back out.

## Clipping

`clipSegmentToBox` is Cohen–Sutherland: each endpoint gets a four-bit outcode
for the box sides it lies beyond, trivially accepting when both codes are zero
and trivially rejecting when the codes share a bit, otherwise pushing one
endpoint onto a boundary and repeating. It returns the clipped segment, or
`null` when nothing survives.

`clipRingToBox` is Sutherland–Hodgman, run once per box side, each pass walking
the ring and emitting the intersection whenever an edge crosses the side.

The ring must be simple. A ring that crosses itself has no interior for the
algorithm to keep, and the shoelace area of the result can then exceed the
shoelace area of the input, so the caller is responsible for not asking. The
algorithm is also known to produce degenerate connecting edges when the input is
concave and the result would be several disjoint pieces; those edges are
traversed twice in opposite directions, contribute nothing to the area, and are
left in place rather than being detected and removed. A caller that needs
genuinely separated pieces needs a different algorithm, and this package does not
offer one.

Both functions take an axis-aligned `PlaneBox` — `{ minX, minY, maxX, maxY }` —
and both treat the boundary as inclusive.

## Convex hulls

`convexHull(points)` is Andrew's monotone chain: sort by x then y, sweep once
for the lower chain and once for the upper, popping while the last three points
do not turn counter-clockwise. The result is a counter-clockwise ring with no
three collinear points and no repeated first point. Fewer than three distinct
input points yield those points in sorted order, which is the degenerate hull
and not an error.

`hullDiameter(hull)` walks the hull with rotating calipers, returning the pair of
vertices furthest apart and their separation. `minimumAreaRectangle(hull)` uses
the same walk with the observation that a minimum-area enclosing rectangle has a
side flush with a hull edge; it returns the four corners in counter-clockwise
order together with the area. Both take a hull, not a point set — they are
linear given one and it would be dishonest to hide a sort inside them.

## Errors

Every failure raises `GeoError` with one of the codes in `docs/errors.md`.
Specifically: `MALFORMED_INPUT` for a non-finite coordinate, a negative
tolerance or a vertex count below two, and `INVALID_BOUNDS` for a box whose
minima exceed its maxima. Degenerate _geometry_ — an empty ring, a zero-length
segment, a hull of one point — is never an error.

## What this build does not do yet

Nothing in this document.
