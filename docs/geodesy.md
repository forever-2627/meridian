# Geodesy

Distance, bearing and destination on the globe. Two models are offered and the
caller chooses: a sphere, which is fast and accurate to roughly 0.3%, and an
ellipsoid, which is slower and accurate to sub-millimetre.

Angles cross the boundary in degrees. Distances are metres. Bearings are degrees
clockwise from true north, folded into `[0, 360)`.

## Positions

A position is `{ lon, lat }`. Longitude comes first everywhere in this codebase,
including in array form `[lon, lat]`, matching GeoJSON. Latitude is checked on
entry and a value outside `[-90, 90]` raises `INVALID_LATITUDE`; longitude is
folded into `[-180, 180)` and only a non-finite value is refused.

## Ellipsoids

An ellipsoid is named by its semi-major axis `a` and inverse flattening `1/f`;
every other parameter is derived rather than stored, so no registry entry can
carry two values that disagree.

| name         | a (m)       | 1/f           |
| ------------ | ----------- | ------------- |
| `WGS84`      | 6378137     | 298.257223563 |
| `GRS80`      | 6378137     | 298.257222101 |
| `AIRY1830`   | 6377563.396 | 299.3249646   |
| `BESSEL1841` | 6377397.155 | 299.1528128   |
| `CLARKE1866` | 6378206.4   | 294.9786982   |
| `INTL1924`   | 6378388     | 297           |

Derived: `f = 1/(1/f)`, `b = a(1 - f)`, `e² = f(2 - f)`, `e'² = e²/(1 - e²)`.

`WGS84` is the default wherever a function takes an optional ellipsoid.

## Spherical model

On a sphere of radius `R` = 6371007.181 m (the authalic radius of GRS 80):

- **Distance** is the haversine formula. Using the half-angle form rather than
  the spherical law of cosines matters for short distances, where `cos d/R`
  rounds to 1 and the cosine form loses every significant digit.

      a = sin²(Δφ/2) + cos φ₁ · cos φ₂ · sin²(Δλ/2)
      d = 2R · atan2(√a, √(1-a))

- **Initial bearing** from 1 to 2:

      θ = atan2( sin Δλ · cos φ₂,
                 cos φ₁ · sin φ₂ − sin φ₁ · cos φ₂ · cos Δλ )

  The bearing of a great circle changes along its length, so the bearing back
  from 2 to 1 is not the initial bearing plus 180 except on a meridian or the
  equator. `finalBearing(1, 2)` is defined as `initialBearing(2, 1) + 180`.

- **Destination** from a point, a bearing and a distance, and **midpoint**, are
  the standard great-circle formulae. The midpoint of two antipodal points is
  not defined — every great circle through one passes through the other — and
  raises `DEGENERATE_GEOMETRY`.

- **Cross-track distance** is the signed distance from a point to the great
  circle through two others, positive to the left of the path. **Along-track
  distance** is how far along that path the perpendicular foot lies.

## Ellipsoidal model

Vincenty's formulae, iterated to a tolerance of 1e-12 radians with a budget of
200 iterations.

- **Inverse** — distance and both bearings between two positions.
- **Direct** — the destination from a position, a bearing and a distance.

Vincenty's inverse does not converge for points that are very nearly antipodal:
the iteration oscillates rather than settling. When the budget is spent the
engine raises `NON_CONVERGENT` rather than returning the last iterate, because
the last iterate is not an approximation of the answer — it is one of two values
the oscillation is bouncing between.

## Rhumb lines

A rhumb line crosses every meridian at the same angle. It is longer than the
great circle but its bearing is constant, which is why it is what a compass
course follows.

Distance uses the inverse Gudermannian:

    Δψ = ln( tan(π/4 + φ₂/2) / tan(π/4 + φ₁/2) )
    q  = |Δψ| > 1e-11 ? Δφ/Δψ : cos φ₁
    d  = R · √(Δφ² + q²Δλ²)

The `q` fallback is not an optimisation. On an east-west course `Δφ` and `Δψ` are
both zero and their ratio is `0/0`; the limit of that ratio as the course
flattens is `cos φ`, which is what the fallback substitutes.

Δλ is taken the short way round: a course from 179°E to 179°W is 2° of longitude
eastward, not 358° westward.

## Bounds

A bounding box is `{ west, south, east, north }` in degrees. A box may cross the
antimeridian, in which case `west > east`; every operation on bounds handles that
case explicitly rather than assuming `west <= east`. A box with `north < south`
is not a box that crosses a pole — there is no such thing — and raises
`INVALID_BOUNDS`.

## Accuracy

Spherical distance is within **0.6%** of the ellipsoidal answer at any
separation. The bound is measured over generated position pairs rather than
asserted: two hundred thousand geodesics of every length and orientation, with
the largest disagreement observed at 0.561%.

Short lines are not more accurate than long ones. The intuition that they should
be is wrong, and it is worth saying why: the discrepancy between the two models
is governed by _where_ the line is and _which way it runs_, not by how long it
is. A short east-west line at high latitude sits on a parallel whose radius the
sphere gets wrong by the full flattening, and it accumulates that error over its
whole length with nothing to average it against. A long line crossing many
latitudes spends part of its length where the sphere reads high and part where it
reads low, and the two partly cancel. The worst case in the measurement above is
a line of 552 km, not one of 20 000.

Use the sphere when 0.6% is good enough and the ellipsoid when it is not. The
ellipsoid is roughly twenty times slower and is the only one of the two that can
refuse to answer.
