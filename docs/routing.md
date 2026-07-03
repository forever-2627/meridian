# Routing

A route is the cheapest walk through a directed graph whose nodes are junctions
and whose edges are stretches of road. Everything in this package is about that
graph; nothing in it knows what a road looks like.

## The graph

A node is an id and a position. An edge is a pair of node ids, a cost, and a
polyline giving the shape between them. Edges are **directed**: a two-way street
is two edges, and building it as one edge with a flag is what makes a one-way
system unrepresentable later.

    node: { id, position }
    edge: { id, from, to, cost, shape }

`cost` is whatever the caller is minimising — metres, seconds, a penalty-weighted
blend — and the engine never interprets it beyond requiring it to be finite and
not negative. A negative edge would break the assumption every algorithm here
rests on: that a path never gets cheaper by being extended.

The shape is the geometry between the endpoints and takes no part in the search.
It exists so a found route can be drawn, and so the length of a route can be
measured in the plane rather than reconstructed from costs that may not be
lengths at all.

`buildGraph` refuses an edge naming a node that does not exist. A dangling edge
is otherwise found only when a search happens to reach it, which turns a data
error into an intermittent one.

## Shortest paths

`shortestPath` is Dijkstra's algorithm from one node to one node, over a queue
ordered by the cost so far. It returns the sequence of edges, the total cost, and
the nodes visited along the way, or `null` when no walk exists.

Settling a node means its cost is final, and it is settled once — that is the
property the non-negative cost requirement buys, and it is why a node reached a
second time by a dearer path can be discarded without a comparison.

`shortestPathAStar` is the same search with an admissible estimate added to the
priority. The estimate is a function of two nodes and the caller supplies it; the
package ships `straightLineEstimate`, which is the plane distance times the
smallest cost per metre any edge in the graph charges. No walk covers a distance
for less than the cheapest rate available anywhere, so that product never exceeds
the true remaining cost, which is what makes it admissible — and an estimate that
ever does exceed it makes A* return a path that is merely good. Zero-length edges
take no part in the rate: they charge an infinite cost per metre, and the graph's
cheapest rate would otherwise be theirs.

Both return the same route on the same graph. A* settles fewer nodes when the
estimate is informative and the same number when it is zero, and the tests assert
exactly that rather than asserting a time.

## Many destinations at once

`shortestPathTree` runs the same search without a target and returns the cost to
every reachable node together with the edge each was reached by. One walk of the
graph answers every destination, and re-running the search per destination is the
mistake it exists to prevent.

`isochrone` cuts that tree at a budget: every node reachable within a cost, and
for the edge that crosses the boundary, the fraction of it that lies inside. The
fraction is by cost, not by length — a road that is slow for its length crosses
the boundary earlier along its shape than a fast one, and interpolating by length
draws the boundary in the wrong place on exactly the roads that make a boundary
interesting.

## Cost of a search

The work a search does is counted, not timed. Every route carries the number of
nodes it settled and the number of priority comparisons its queue made, and the
budget is stated in those two numbers so that it can be asserted rather than
benchmarked.

For a search that settles `n` nodes the queue may make at most `4n·log2(n+1)`
comparisons, and a point-to-point search may settle at most a quarter of the
nodes the targetless search settles on the same graph.

Neither number is met by this build. The queue finds its minimum by scanning, so
its comparisons grow with the square of `n`; and on a graph whose costs are not
proportional to distance — which is every graph with a speed limit on it — the
straight-line estimate is too weak to keep a point-to-point search from settling
most of what a targetless one does. Both are recorded on every route so the
distance from the budget is visible.

## Turn restrictions

A restriction forbids a particular pairing of edges at a node: arriving on edge
`a` and leaving on edge `b` is not allowed, whatever the costs say. No-left-turn
and no-U-turn are both this shape.

A restriction is a property of a _pair_ of edges, so it cannot be expressed as a
cost on either one. The search therefore keeps the edge it arrived by as part of
the state it settles: the same node reached by two different edges is two states,
because what is legal from it differs. That is a real cost — the state space is
the number of edges rather than the number of nodes — and it is the reason a
graph with no restrictions is searched over nodes instead.

A U-turn is banned by default, since an edge's reverse is almost never a legal
continuation and leaving it legal makes every dead end a shortcut.

## Errors

`MALFORMED_INPUT` for a negative or non-finite cost, a duplicate id, or an
estimate that is not a function. `UNKNOWN_PROJECTION` is not used here.
`EMPTY_GEOMETRY` for an edge whose shape has fewer than two points.

## What this build does not do yet

The comparison and settled-node budgets above are published and not met; see
that section for what falls short and why a faster queue on its own does not
reach either number.

`shortestPathRestricted` and `isochrone` are specified above and are not
implemented; both raise `NOT_IMPLEMENTED`. What is missing is the search over
edge states rather than node states, the restriction table that search consults,
and the cost-fraction interpolation along the boundary edge. The graph, the
plain and heuristic searches, and the shortest-path tree are all built and
tested.
