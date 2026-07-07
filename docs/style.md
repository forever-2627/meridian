# Styling

A style says how a feature should look, as data rather than as code. Two pieces
do the work: expressions, which compute a value from a feature, and layers, which
say which features a rule applies to and what it sets.

## Expressions

An expression is a JSON array whose first element names an operator, and whose
remaining elements are its arguments. Anything that is not an array is a literal,
so `4`, `"red"` and `true` are all expressions returning themselves. An array
that should be a literal is written `["literal", [1, 2, 3]]`.

Every expression is evaluated against a context: the feature's properties, the
zoom the map is at, and the geometry type. Nothing else is in scope. An
expression cannot read another feature, cannot read the clock and cannot keep
state between evaluations, which is what makes a style reproducible from the data
it is applied to.

### Operators

Lookup: `["get", name]` reads a property, giving `null` when it is absent.
`["has", name]` reports whether it is there at all, which is a different question
from whether its value is falsey. `["zoom"]` and `["geometry-type"]` read the
context.

Arithmetic: `["+", …]`, `["-", …]`, `["*", …]`, `["/", …]`, `["%", …]`, `["min",
…]`, `["max", …]`, `["abs", x]`, `["round", x]`, `["floor", x]`, `["ceil", x]`.
Every one of them takes numbers and gives a number.

Comparison: `["==", a, b]`, `["!=", a, b]`, `["<", a, b]`, `["<=", a, b]`, `[">",
a, b]`, `[">=", a, b]`. Comparison is by value and never converts: `["==", 1,
"1"]` is false, and an ordering comparison between values of different types is
an error rather than a guess.

Logic: `["all", …]`, `["any", …]`, `["!", x]`. `all` and `any` stop at the first
argument that settles the answer, so an expression that would error can be
guarded by one placed before it.

Choice: `["case", test, value, …, fallback]` takes the value of the first test
that holds, and `["match", input, label, value, …, fallback]` compares the input
against each label, where a label may be an array meaning any of these. Both
require the fallback, because a style that silently produces nothing for an
unexpected value is harder to find than one that produces the wrong colour.

Strings: `["concat", …]` joins, `["upcase", s]` and `["downcase", s]`, and
`["to-string", x]`.

### Interpolation

`["interpolate", type, input, stop, value, …]` returns a value between the stops
either side of the input, where `type` is `["linear"]` or `["exponential", base]`.
Below the first stop it gives the first value, above the last it gives the last;
it does not extrapolate. Stops must be given in increasing order, and an
out-of-order stop is an error rather than a sort, because a stop list that has to
be sorted to make sense is usually a typo rather than an ordering preference.

Numbers interpolate arithmetically and colours channel by channel. Anything else
cannot be interpolated and is an error.

An exponential interpolation with base `b` between stops `d` apart puts the
fraction at `(b^(t·d) − 1) / (b^d − 1)`, where `t` is the position between those
two stops from 0 to 1. The gap between the stops is in the formula, not only the
position within it, which is what makes a curve over stops at 0 and 10 the same
shape as the same curve over stops at 0 and 20 rather than a steeper one. A base
of 1 is linear, and is taken directly rather than through the formula, which
divides by zero there.

`["step", input, first, stop, value, …]` is the same shape without the blending:
it gives the value of the last stop at or below the input, and `first` below all
of them.

## Layers

A layer names a source, a geometry type it applies to, an optional filter
expression, and a set of properties. A feature is styled by the first layer whose
filter holds for it, in the order the layers are given.

Every property may be a constant or an expression, and is resolved against the
feature and the zoom at the moment it is asked for. A property that is absent
takes the documented default for its name rather than being left undefined, so
every resolved style is complete.

## Colours

Colours are written `#rgb`, `#rrggbb`, `#rrggbbaa`, or `rgb(r, g, b)` and
`rgba(r, g, b, a)`. They are held as four channels from 0 to 1 and are compared
and interpolated in that form. Alpha defaults to fully opaque.

Interpolation is channel by channel on the values as written, which is not how a
human eye reads a gradient — a blend halfway between two saturated colours comes
out darker than either. It is what every style specification in this family does,
and matching them matters more here than being right about perception.

## Errors

`MALFORMED_INPUT` for an expression that is not well formed: an unknown operator,
the wrong number of arguments, a stop list out of order, a missing fallback.
`UNSUPPORTED_GEOMETRY` is not used here. An operator applied to the wrong type of
value is `MALFORMED_INPUT` too, reported when the expression runs rather than
when it is parsed, since the type of a property is not known until then.
