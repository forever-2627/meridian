# Tiling

A tile pyramid cuts the projected world into a grid of square images, doubling
the grid in each direction at every zoom level. Zoom 0 is one tile covering the
world; zoom `z` is a `2^z` by `2^z` grid.

## Tile identity

A tile is `{ x, y, z }`. `z` is the zoom level, `x` counts eastward from the west
edge of the world and `y` counts **southward** from the north edge.

`y` counting southward is the convention every raster tile service uses and it is
the opposite of the projected plane's northward `y`. The conversion happens in
exactly one place, `tileFromPlane`, so that nothing else in the codebase has to
remember which way up it is. Getting it wrong flips the map vertically, which is
obvious on a world map and easy to miss on a single tile.

A tile is valid when `z >= 0` and both `x` and `y` lie in `[0, 2^z)`. Anything
else raises `INVALID_TILE`. `x` is **not** wrapped: a viewer that draws world
copies asks for the wrapped tile explicitly with `wrapTileX`, because silently
wrapping would turn a genuine off-by-one into a tile that quietly loads the wrong
side of the world.

## Quadkeys

A quadkey names a tile by the path taken down the pyramid: one digit per zoom
level, each in `0..3`, giving the quadrant. Digit `i` is formed from bit
`z - 1 - i` of `x` and `y`:

    digit = (xBit) + 2 * (yBit)

so `0` is north-west, `1` north-east, `2` south-west, `3` south-east. The
quadkey's length is the zoom level, which makes zoom 0's quadkey the empty
string. That empty string is a real quadkey and not a missing value, and the
parser accepts it.

Quadkeys sort in the same order as a depth-first walk of the pyramid, so a prefix
comparison answers "is this tile inside that one" without any arithmetic. That
property is why they are worth having.

## Resolution and scale

Ground resolution at the equator, in metres per pixel:

    resolution(z) = 2 * WEB_MERCATOR_EXTENT_M / (tileSize * 2^z)

At any other latitude the ground covered per pixel shrinks by `cos(phi)`, because
Web Mercator stretches the parallel by its reciprocal.

The OGC scale denominator is the resolution divided by the standard pixel size of
0.00028 m. A scale of 1:50000 means one such pixel covers 50000 of them on the
ground.

`zoomForResolution` inverts the first equation and does **not** round. A caller
wanting an integer level rounds it itself, and which way to round depends on
whether it would rather over-fetch or under-fetch; the engine does not guess.

## Coverage

`tilesForBounds` lists every tile at a zoom that intersects a bounding box.

A box crossing the antimeridian covers two runs of `x`, not one, and the ranges
have to be walked separately. Computing `xMin` and `xMax` and looping between
them covers the whole world the wrong way round instead of the sliver that was
asked for — the classic version of this bug fetches 2^z tiles per row and looks
merely slow rather than wrong.

The count of tiles a box needs is worth having on its own, because the viewer
uses it to refuse a request before making it rather than after.

## Neighbours and ancestry

- `tileParent` drops a zoom level; zoom 0 has no parent.
- `tileChildren` returns the four tiles one level down, in quadkey digit order.
- `tileNeighbour` steps one tile in a compass direction, wrapping in `x` and
  refusing in `y` — the world wraps east to west but not north to south.

## What this build does not do yet

Nothing in this document.
