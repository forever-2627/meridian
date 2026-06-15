# Projections

A projection maps a position on the globe to a point on a plane and back. Every
projection in this codebase implements the same interface, so the viewer can
switch between them without knowing which one it holds.

```ts
interface Projection {
  readonly name: string;
  readonly ellipsoid: Ellipsoid;
  readonly domain: Bounds; // where forward() is defined
  forward(point: LatLng): PlanePoint;
  inverse(point: PlanePoint): LatLng;
}
```

`PlanePoint` is `{ x, y }` in metres on the projection plane, x eastward and y
northward. Screen coordinates are a separate concern and belong to the viewport;
nothing in this package knows which way up a screen is.

## Round-tripping

`inverse(forward(p))` must return `p` to within 1e-7 degrees — about a
centimetre — for every position inside the projection's `domain`. This is the
property the tests check for all four projections rather than a table of
transcribed coordinate pairs, and it is the reason each projection ships its own
domain rather than a shared one.

A position outside the domain raises `PROJECTION_DOMAIN`. The domain is a real
constraint and not a convenience: a transverse Mercator zone is unusable a
quarter of the world away, and returning a number there would be worse than
refusing.

## Distortion

Every projection distorts. Which quantity it preserves is the whole reason to
pick one, so each reports its distortion at a position:

```ts
interface Distortion {
  readonly scaleMeridian: number; // h, along the meridian
  readonly scaleParallel: number; // k, along the parallel
  readonly areaScale: number; // h * k * sin(theta)
  readonly maxAngularDistortion: number; // omega, degrees
}
```

A conformal projection has `h == k` and `omega == 0` everywhere. An equal-area
projection has `areaScale == 1` everywhere. No projection has both, and a test
asserting one of these properties for the wrong projection is asserting
something impossible.

## Web Mercator

The projection every tiled basemap uses. It is _not_ the ellipsoidal Mercator:
it applies the spherical formulae to ellipsoidal latitudes, which is
mathematically incoherent — the result is conformal nowhere — but it is what the
tile schemes are defined against, and matching them matters more here than
purity.

    x = R * lambda
    y = R * ln(tan(pi/4 + phi/2))

with `R` the WGS 84 semi-major axis, 6378137 m. The implementation writes `y` as
`R * asinh(tan phi)`, which is the same function and is better conditioned near
the equator: `tan(pi/4)` is not exactly representable, so the logarithm form
returns a fraction of a nanometre instead of zero there.

Longitude is projected as given rather than folded, so the plane continues past
`±R*pi` and repeats. A viewer drawing world copies either side of the
antimeridian needs that continuation; a caller wanting a single world folds the
position first. Latitude is limited to
±85.0511287798066°, the value at which `y` equals `x` at 180° and the plane
becomes square. Outside that the formula is still defined but no tile scheme
covers it, so the domain stops there.

Scale is `1/cos(phi)` in both directions: at 60° everything is twice its true
size, and at 85° roughly eleven times. Area scale is the square of that.

## Transverse Mercator

Conformal, and accurate in a narrow band of longitude either side of its central
meridian. Krüger's series to sixth order in the third flattening, which holds
sub-millimetre accuracy out to about 4° either side and degrades gracefully
beyond.

Parameters: central meridian `lon0`, latitude of origin `lat0`, scale factor at
the central meridian `k0`, and false easting and northing.

UTM is this projection with fixed parameters: `k0 = 0.9996`, false easting
500000 m, false northing 0 in the northern hemisphere and 10000000 m in the
southern, and a central meridian at the centre of each 6° zone. Zone number is
`floor((lon + 180) / 6) + 1`, giving zones 1 to 60.

Two exceptions to that zone rule are real and are implemented: zone 32 widens to
cover south-west Norway, and zones 31 to 37 shift around Svalbard. A library that
ignores them puts points in the wrong zone for those regions, which is a
correctness bug and not a rounding difference.

## Lambert conformal conic

Conformal, with two standard parallels where scale is exactly 1. Used for
mid-latitude regions wider than they are tall — most national grids outside the
tropics.

    n = ln(cos(phi1) / cos(phi2)) / ln(tan(pi/4 + phi2/2) / tan(pi/4 + phi1/2))
    F = cos(phi1) * tan(pi/4 + phi1/2)^n / n
    rho = R * F / tan(pi/4 + phi/2)^n

When the two standard parallels coincide the formula for `n` is 0/0 and the limit
`n = sin(phi1)` is used, which is the tangent-cone case.

The projection is undefined at the pole opposite the cone's apex; the domain
excludes it.

## Albers equal area conic

Equal-area, with two standard parallels. Used for thematic maps where area has to
be comparable across the sheet.

    n = (sin(phi1) + sin(phi2)) / 2
    C = cos(phi1)^2 + 2 n sin(phi1)
    rho = R sqrt(C - 2 n sin(phi)) / n

Area scale is 1 everywhere, exactly, and the tests assert that rather than
assuming it: a polygon's projected area must equal its area on the sphere to
within a part in a million.

When the standard parallels are equal and opposite, `n` is zero and the cone
degenerates to a cylinder. That configuration is refused rather than divided by.

## What this build does not do yet

Nothing in this document. Every projection listed here is implemented; the
registry resolves all of them by name.
