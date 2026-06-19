# Coordinate encoding

`src/engine/encoding` turns geometry into compact text and back. Two codecs
live here, and they are unrelated to each other beyond both being about size.

## The polyline codec

A lossy, order-preserving encoding of a list of positions as printable ASCII.
It is the format a route service returns a shape in, and it is worth its
awkwardness: a thousand-point line that costs about eighteen kilobytes as JSON
costs about five as a polyline string.

### Encoding a single number

Fix a `precision`, the number of decimal places kept. The default is five,
which quantises latitude to about a metre; six is offered for data that
deserves it, and the two are not interchangeable — a string encoded at six and
decoded at five comes back scaled by ten, silently and plausibly. The codec
therefore carries the precision in the call rather than assuming it, and
`decodePolyline` requires the caller to state the same one used to encode.

Each coordinate is written as a difference from the one before it, the first
being a difference from zero. The difference is scaled and rounded:

```
value = round(coordinate * 10^precision) - round(previous * 10^precision)
```

Rounding each coordinate before subtracting, rather than rounding the
difference, is what keeps the errors from accumulating: every decoded
coordinate is within half a unit of the original, however long the line.

The scaled integer is then written:

1. Take `value << 1`, and invert every bit if `value` was negative. This is
   zigzag: it maps small magnitudes of either sign onto small non-negative
   numbers, so a line that wanders slowly encodes short.
2. Split into five-bit groups, least significant first.
3. Every group but the last is OR'd with `0x20` to mark that another follows.
4. Add 63 to each group and emit it as a character.

Adding 63 lands the whole alphabet in printable ASCII from `?` to `~`, which is
why the result survives being pasted into a URL, a CSV or a log line.

Latitude is written before longitude for each position, which is the order the
format has always used and the opposite of the `x, y` order the plane geometry
uses. `encodePolyline` takes `LatLng` values for that reason: the conversion is
one place rather than every call site.

### Decoding

Read groups until one arrives without the continuation bit, reassemble the
integer, undo the zigzag, add the running total, and divide by the scale. Any
of four things makes a string invalid, and each raises `MALFORMED_INPUT`:

- a character outside the range `?` to `~` after the 63 is subtracted,
- a string that ends mid-number, with the continuation bit still set,
- an odd number of values, leaving a latitude with no longitude,
- a decoded latitude outside `[-90, 90]` or longitude outside `[-180, 180]`.

The last of those is a range check the format itself does not require, and it
is here because a polyline string is almost always something a caller received
rather than something it made. A string that decodes to a latitude of 4,000 is
a string encoded at a different precision, and failing at that point names the
problem far better than a map that draws nothing.

An empty string decodes to an empty list, which is not an error.

One wrinkle at the antimeridian is worth stating, because it looks like a bug
and is not. Positions are built through the same constructor the rest of the
engine uses, which folds longitude into the half-open range `[-180, 180)`. A
longitude of 179.999999 rounds to exactly 180 at five decimal places, and 180
folds to -180 — so a line encoded hard against the antimeridian can come back
on the other side of it. It is the same place. It is a different number, and a
caller comparing decoded longitudes against the ones it encoded has to allow
for it.

## Base64 for binary payloads

`encodeBase64` and `decodeBase64` are the standard alphabet with `=` padding,
implemented here rather than taken from the platform because the engine must
run wherever it is put — a worker, a test runner, a server — and the platforms
disagree about which of `atob`, `Buffer` and `btoa` exist.

`decodeBase64` rejects a string whose length is not a multiple of four, one
containing a character outside the alphabet, and one whose padding is anywhere
but at the end. It accepts both the standard alphabet and the URL-safe variant
that spells the last two characters `-` and `_`, because both turn up and the
two are never ambiguous.

## What this build does not do yet

Nothing in this document.
