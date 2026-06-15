# Error contract

Every refusal from the engine is a `GeoError` carrying a `code` from the list
below. Callers switch on the code; the message is for people reading a log and
its wording is not part of the contract. A code, once shipped, is never reused
for a different condition — a new condition gets a new code.

The engine never returns a sentinel value to mean failure. `NaN`, `null` and
`-1` are all legitimate results somewhere in this codebase, so overloading them
would make a genuine answer indistinguishable from a refusal.

## Codes

| code                   | raised when                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| `INVALID_LATITUDE`     | a latitude is not finite, or lies outside `[-90, 90]`                                                      |
| `INVALID_LONGITUDE`    | a longitude is not finite                                                                                  |
| `INVALID_ZOOM`         | a zoom level is not finite, is negative, or exceeds the scheme's maximum                                   |
| `INVALID_TILE`         | a tile's `x` or `y` lies outside the grid its `z` defines                                                  |
| `INVALID_BOUNDS`       | a bounding box has `north` below `south`, or a non-finite edge                                             |
| `INVALID_RESOLUTION`   | a resolution or scale denominator is not finite and positive                                               |
| `EMPTY_GEOMETRY`       | an operation needs at least one position and was given none                                                |
| `DEGENERATE_GEOMETRY`  | a ring has fewer than three distinct positions, or a segment has zero length where a direction is required |
| `UNSUPPORTED_GEOMETRY` | a geometry type is well formed but this operation does not accept it                                       |
| `UNKNOWN_PROJECTION`   | a projection was requested by a name the registry does not hold                                            |
| `PROJECTION_DOMAIN`    | a coordinate lies outside the projection's valid domain                                                    |
| `NON_CONVERGENT`       | an iterative solution did not converge within its iteration budget                                         |
| `MALFORMED_INPUT`      | encoded input does not parse: a truncated polyline, a malformed WKT string                                 |
| `UNKNOWN_DATUM`        | a datum was requested by a name the registry does not hold                                                 |
| `NOT_IMPLEMENTED`      | the operation is specified in these documents but this build does not perform it                           |

## Longitude is folded, latitude is not

A longitude outside `[-180, 180)` is meaningful: it names a real meridian, just
by a different number, so the engine folds it and carries on. `INVALID_LONGITUDE`
is reserved for values that are not finite.

A latitude outside `[-90, 90]` names nothing. Folding it would silently move the
point to a different place on the globe, so functions that take a latitude reject
it. Where clamping is the right behaviour — a viewport dragged past the pole —
the caller clamps explicitly first.

## `NOT_IMPLEMENTED` is a promise, not a failure

A `NOT_IMPLEMENTED` code marks behaviour these documents specify and this build
does not yet perform. It is listed under "What this build does not do yet" in the
document that specifies it. Treat it as a gap in the implementation rather than
as a rejection of the input: the input was fine.
