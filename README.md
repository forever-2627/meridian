# interactive-map

A browser map viewer built on a geospatial engine with no runtime dependencies.

The engine under `src/engine` is plain TypeScript: it does not import React, it
does not touch the DOM, and it does not reach the network. Everything the viewer
draws is derived from it — where a coordinate lands on screen, which tiles cover
the visible area, which labels survive collision, what a route costs. The React
layer in `src/ui` is a thin shell that owns a camera and paints what the engine
returns.

That split is deliberate. Map behaviour is arithmetic, and arithmetic is far
easier to pin down with tests than a canvas is. Each engine package states its
contract in `docs/` and is verified against values generated independently of
the implementation.

## Layout

| path         | what lives there                                                                          |
| ------------ | ----------------------------------------------------------------------------------------- |
| `src/engine` | the geospatial engine: geodesy, projections, tiling, indexing, geometry, styling, routing |
| `src/ui`     | React components — the canvas surface, controls, overlays                                 |
| `src/app`    | wiring: the camera store, the layer registry, the entry point                             |
| `docs`       | the format and equation contracts each package implements                                 |
| `testdata`   | fixtures, and the generators that produce them under `tools/`                             |

## Getting started

```
npm install
npm run dev
```

`npm test` runs the unit suite; `npm run fixtures:verify` re-checks that every
shipped fixture still satisfies the property it was generated to demonstrate.

## Conventions

Angles are degrees at every public boundary and radians only inside a function
body. Coordinates are ordered longitude before latitude, matching GeoJSON.
Distances are metres, areas square metres, and bearings degrees clockwise from
true north in `[0, 360)`. A function that cannot produce a meaningful answer
throws rather than returning a sentinel; the exceptions are listed in
`docs/errors.md`.

## License

MIT. See [LICENSE](LICENSE).
