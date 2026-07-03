# Feature formats

Two interchange formats for the same geometry: GeoJSON, which carries attributes
and is what a service returns, and well-known text, which carries geometry alone
and is what a database column holds. Both are read into the same set of geometry
values, so nothing downstream can tell which a feature arrived as.

## Geometry values

Seven types, matching GeoJSON's own set: `Point`, `LineString`, `Polygon`,
`MultiPoint`, `MultiLineString`, `MultiPolygon` and `GeometryCollection`. A
geometry is a tagged value — `{ type, coordinates }`, or `{ type, geometries }`
for a collection — and is frozen once built, because a geometry handed to an
index and then mutated corrupts the index rather than the geometry.

Positions are `[longitude, latitude]` in that order, in degrees, and an optional
third number is elevation in metres. Longitude first is GeoJSON's rule and the
opposite of the order most people say out loud; the parser does not guess, and a
latitude outside ±90 is refused rather than swapped, because a swap that is
sometimes right is worse than a refusal that is always honest.

A ring is a closed sequence: the last position equals the first. A ring of fewer
than four positions is refused. Polygon rings are ordered exterior first, then
holes, and the exterior is counter-clockwise while holes are clockwise — that is
the right-hand rule, and `normaliseWinding` rewrites a geometry to satisfy it
rather than refusing one that does not.

## Reading GeoJSON

`parseGeoJSON` accepts a `Feature`, a `FeatureCollection` or a bare geometry, and
always returns a list of features: a bare geometry becomes one feature with no
properties, and a collection becomes its members. A feature's `id` may be a
string or a number and is kept as given; `properties` may be null and becomes an
empty object.

What is checked, in this order: the value is an object; `type` is a string the
format defines; the members that type requires are present; every position is a
pair or a triple of finite numbers; every latitude is within ±90; every ring is
closed and long enough. The order matters because the later checks assume the
earlier ones passed, and reporting "ring is not closed" for a value that is not
even an array sends the reader to the wrong place.

Unknown members are kept. A service that adds a field should not break a client
that does not read it, and dropping unknown members silently makes a round trip
lossy in a way nobody notices until the data comes back short.

`bbox` is not trusted. When present it is checked against the geometry and a
disagreement is an error rather than a correction, because a wrong bounding box
in the input usually means the coordinates were edited and the box was not, and
quietly recomputing it hides that.

## Reading well-known text

`parseWKT` reads the uppercase forms — `POINT (30 10)`,
`LINESTRING (30 10, 10 30)`, `POLYGON ((35 10, 45 45, 15 40, 35 10))` and the
`MULTI` and `GEOMETRYCOLLECTION` forms — case-insensitively, with any run of
whitespace where the grammar allows one. The `Z`, `M` and `ZM` suffixes are
recognised: `Z` gives a third ordinate, `M` a measure that is read and discarded,
and `ZM` both. `EMPTY` is a valid body for every type and produces a geometry
with no coordinates.

The ordinates are separated by whitespace and the positions by commas, which is
the trap in the format: `POINT (30, 10)` is not a point with two ordinates, it is
a syntax error, and the parser says so with the offset rather than reading 30 and
guessing.

Every error carries the character offset it was found at. A format read from a
database column is usually long and machine-written, and "expected a comma" is
not a useful thing to say about eleven kilobytes of it without a position.

## Writing

`writeWKT` and `writeGeoJSON` both take a precision: the number of decimal places
each ordinate is rounded to, defaulting to seven, which is about a centimetre of
longitude at the equator and more than any consumer of degrees needs. Rounding is
half away from zero at the stated place, and a value that rounds to an integer is
written without a decimal point.

Rounding happens once, on writing. Rounding a geometry and then rounding the
result again at the same precision must not move it — that is the property the
tests assert, and it is what makes a round trip through storage stable rather
than slowly drifting each time a feature is read and written back.

Well-known text declares its dimension in the header rather than in the
positions, so a geometry carrying elevation is written `POINT Z (30 10 5)` and
one without is written `POINT (30 10)`. The suffix belongs to every type,
`GEOMETRYCOLLECTION` included, and a collection carries the suffix its members
require. A geometry whose positions do not all carry the same number of
ordinates cannot be written, since there is no one header that describes it, and
that is refused rather than written as whichever the first position happened to
be.

Writing does not re-order rings and does not fix winding. A writer that quietly
corrected its input would make `normaliseWinding` unobservable and would mean a
geometry could not be written out exactly as held.

## Errors

`MALFORMED_INPUT` for anything the grammar rejects, with `offset` on a text
parse. `INVALID_LATITUDE` for a latitude outside ±90 and `INVALID_LONGITUDE` for
a longitude that is not finite — longitude itself is not bounded here, since a
line crossing the antimeridian is often written with a longitude past 180 and
folding it during a parse would break the line into pieces. `UNSUPPORTED_GEOMETRY`
for a type name the format defines but this build does not read.
`DEGENERATE_GEOMETRY` for a ring that is not closed or is too short.
`EMPTY_GEOMETRY` is not used for a parse: an empty geometry is a legal value in
both formats, not a failure.
