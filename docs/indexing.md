# Spatial indexing

`src/engine/spatial` answers the question a map asks on every frame: of these
hundreds of thousands of things, which ones are in the viewport? Doing that by
walking the whole collection costs the frame budget several times over, so the
collection is arranged first and queried second.

Three structures live here, and choosing between them is a real decision rather
than a matter of taste.

| structure     | built for                                               | build cost              | query cost               |
| ------------- | ------------------------------------------------------- | ----------------------- | ------------------------ |
| quadtree      | points that arrive and leave while the map is open      | incremental             | output-sensitive         |
| packed R-tree | boxes known up front, queried far more often than built | one pass, no tree churn | output-sensitive         |
| curve order   | streaming, sorting, and cache locality                  | a sort                  | none — it is an ordering |

## Everything is in the plane

Every structure here indexes `Vec2` points or `PlaneBox` boxes, in projected
metres. None of them knows about the antimeridian, and that is deliberate: a box
that wraps the antimeridian is two boxes in the plane, and splitting it is the
projection layer's job, not the index's. An index handed a wrapped box would
have to carry the wrap through every comparison, for the benefit of the small
minority of queries that need it.

## The quadtree

A point quadtree with a node capacity. A node holds up to `capacity` points; the
next insertion past that splits it into four children and redistributes
everything it held. Nodes never merge on removal — a subtree that empties stays
split — because merging turns removal into a walk back up the tree, and the
churn from a point that repeatedly crosses a boundary costs more than the empty
nodes do.

The default capacity is 8. It is exposed because the right value depends on how
clustered the data is, and the cost of getting it wrong is real: a capacity of 1
gives a tree as deep as the data is clustered, and a capacity of 1,000 gives a
linear scan wearing a tree's clothes.

Depth is capped at 24 levels. Points that are exactly equal cannot be separated
by any number of splits, so without a cap a single duplicated point recurses
until the stack gives out. At the cap, a node simply holds more than its
capacity and says so through `maxOccupancy`.

Operations:

- `insert(point, value)` — returns nothing; a duplicate point is a second entry,
  not a replacement.
- `remove(point, value)` — removes one entry matching both, and reports whether
  it found one. Matching on the value as well as the point is what lets two
  things sit at the same place.
- `query(box)` — every entry whose point is inside the box, boundary included.
- `nearest(point, count)` — the `count` closest entries, nearest first, by a
  best-first walk over a queue ordered by the distance to each node's box. That
  walk visits a node only if its box is closer than the worst candidate held so
  far, which is what makes it output-sensitive rather than a full traversal.
- `within(point, radius)` — everything inside a circle, which is `query` on the
  circle's bounding box followed by an exact distance test. The box test first
  is not an optimisation to be removed: it is what keeps the exact test off the
  overwhelming majority of the collection.

## The packed R-tree

A static index over boxes, built by sort-tile-recursive packing. Given `n` boxes
and a node size `m`, the build sorts by the box centres' x, cuts the sorted list
into `ceil(sqrt(n/m))` vertical slices, sorts each slice by centre y, and cuts
each slice into runs of `m`. Each run becomes a leaf; the leaves are then packed
the same way, level by level, until one node remains.

The result is a balanced tree whose leaves are square-ish rather than long and
thin, which is what makes the query output-sensitive. A tree packed by a single
sort — by x alone, say — has leaves the full height of the data, and a query box
overlapping one column overlaps every leaf in it.

It is static on purpose. Insertion into an R-tree needs a split heuristic, and
the good ones are involved enough to be their own subject; a map's index is
almost always rebuilt wholesale when the data changes, so the trade is worth
taking.

`search(box)` returns the indices of every box overlapping the query, in no
particular order. `nearest(point, count)` is the same best-first walk as the
quadtree's, over box distances rather than point distances: for a box, the
distance is to the nearest point of the box, which is zero inside it.

## Curve ordering

`hilbertIndex(x, y, order)` and `mortonIndex(x, y, order)` map a pair of
non-negative integer coordinates onto a single integer, so that points close on
the line are usually close in the plane. Both take coordinates in
`[0, 2^order)`; `order` is at most 15, which keeps every index inside a 30-bit
integer and clear of the sign bit.

The two differ in how badly they lie. Morton order — interleave the bits — is
cheaper and has discontinuities: crossing a power-of-two boundary can send the
index a long way. The Hilbert curve has no such jumps, and neighbouring indices
are always adjacent cells, at the cost of a per-level rotation. Where the
ordering decides what gets fetched together, the Hilbert curve is worth its cost;
where it is only a tie-break, Morton is fine.

Both are invertible: `hilbertPoint` and `mortonPoint` recover the coordinates.

`orderPointsAlongCurve` quantises real coordinates into a grid of the requested
order, sorts by Hilbert index, and returns the permutation. It is what the R-tree
build would use if it packed by curve order instead of by tiling, and it is
exposed on its own because the same ordering is what a caller wants when
streaming features to a renderer.

## What this build does not do yet

Nothing in this document.
