# Tile sources

Where a tile comes from, what is kept in memory, and what to ask for next. None
of this fetches anything: it decides what a fetch should be and in what order,
and hands that to whatever does the fetching. Keeping the decision separate from
the transport is what makes the ordering and the eviction testable at all.

## Addressing

A source is a template with a zoom range and a tile size. The template carries
placeholders, of which `{z}`, `{x}` and `{y}` name the tile, `{quadkey}` names it
the other way, `{s}` chooses a host and `{r}` marks a dense-display variant. A
template must address a tile — the three coordinates, or a quadkey — because one
that does neither expands to the same string everywhere, and the failure that
follows is a map showing one image over the whole world rather than an error.

Rows count from the north, as they do throughout this code. Schemes that count
from the south set `flipY`. The two agree exactly along the equator at an even
zoom, which is how a vertically mirrored map passes a quick check and is wrong
everywhere else.

The host for `{s}` is chosen from the tile's own coordinates, not from a counter.
A counter spreads load equally well and sends the same tile to a different host
on each pan, which defeats every cache in front of it: the same image is fetched
once per host before anything is reused.

## Holding tiles

The cache is least-recently-used with two limits and a pinned set.

Two limits, a count and a weight, because either alone fails. Bounded only by
weight it holds an unbounded number of recorded failures, which weigh nothing;
bounded only by count it holds an unbounded number of bytes when the tiles are
large.

Reading a tile moves it to the recent end. Reading without doing so leaves the
recency order recording only when things arrived, which is insertion order under
another name.

Pinning is what makes the cache usable for a map. The tiles currently on screen
are pinned, so a burst of arrivals cannot evict the tile that is about to be
drawn — and a fast pan is exactly such a burst. When everything held is pinned
and the budget is exceeded, the cache goes over budget rather than evicting: a
hole in the map is worse than an accounting limit, so the budget is a target for
memory use and not a promise about it.

An arriving entry is spared from the eviction pass it triggers. Without that, a
cache whose every other entry is pinned evicts each arrival the instant it lands,
so a tile fetched for the very next frame is discarded before anything can pin
it and the fetch runs again on that frame. It is the most recently used entry in
any case, which is the last thing an ordering by recency should drop; the entry
behind it goes on the next arrival.

An entry heavier than the whole budget is refused rather than admitted after
emptying the cache for it. Admitting one would evict everything and then be
evicted by the next arrival, so the cache would spend its life empty.

## Asking for tiles

A frame's plan is the tiles on screen, split into those already held and those to
request, with the requests ordered by how far each tile's centre is from the
centre of the display.

The ordering is not cosmetic. A burst of a hundred requests fills whatever queue
lies underneath, and what is requested last arrives last; reading order fills the
top-left corner while the reader is looking at the middle.

The zoom fetched at is the display's, clamped to the source's range. A source
that stops at zoom 14 goes on being useful above it, its deepest tiles simply
drawn larger, which is what lets a map zoom past the end of its own imagery.

## Retrying

Exponential backoff with full jitter, capped, over a fixed number of attempts.

Full jitter, not a fraction of the interval, because the failure being defended
against is a hundred tiles failing together and then retrying together.
Half-jitter leaves half the wait in lockstep and the herd arrives as a slightly
wider herd.

Capped, because an uncapped doubling reaches a wait of a day inside twenty
attempts, by which time the map has been closed and reopened several times.

A missing tile is not retried: pyramids are sparse at their edges, and a source
with no tile there will go on having none, so retrying turns every coastline into
a burst of requests that can only fail. A refusal is not retried either — the
credentials will not improve unattended. What is retried is a server that is
briefly unwell and a request that was throttled.

## Substitution

While a tile is being fetched, something is drawn in its place.

An ancestor is preferred: it is a single tile, it always covers the whole area,
and it can be scaled up and cropped with no seams. It is blurry, and blurry is
better than empty.

Failing that, held descendants are used. Four children cover a tile exactly, and
so do sixteen grandchildren, but a partial set covers only part of it — so a
substitution built from descendants has to report whether it is complete, since
an incomplete one still needs the ancestor underneath it to fill the gaps.

The search descends the pyramid for held descendants, stops where a subtree is
fully covered, and falls back to the shallowest held ancestor for whatever is
left over.

## Errors

`MALFORMED_INPUT` for a template with an unknown placeholder or one that does not
address a tile, a source without an id, a cache budget or capacity that is not
positive, a weight that could never fit, a backoff whose ceiling is below its
base, and a random source that does not return a fraction below one.
`INVALID_ZOOM` for a source whose zoom range is inverted, and for asking a source
for a zoom it does not serve.

## What this build does not do yet

Substitution is specified above and is not performed. `substituteFor` raises
`NOT_IMPLEMENTED`. What is missing is the search: the descent for held
descendants, the rule for stopping where a subtree is covered, the fallback to
the shallowest held ancestor, and the completeness report the caller needs in
order to know whether anything has to be drawn underneath. The pieces either side
of it are built and tested — the ancestors a source could serve, the nearest held
one, a tile's children and whether all four are held. Addressing, the cache, the
plan and the retry schedule are built and tested as well.
