# The physics pipeline, module by module

This is the technical companion to [physics-model.md](physics-model.md). That
document explains *what* the model does and why its numbers can be trusted;
this one explains *how a request actually flows through the code* — which
module runs, in what order, and what each one is allowed to decide.

Read this before changing anything in `shared/utils/physics/`, `finishTime.ts`,
`scoring.ts`, or the Ride ranking module (`server/utils/rankRide.ts`) and the
callers that rank through it. Most of the historical bugs in this
app were not physics errors — they were ordering errors: a step that ran before
the step whose output it depended on. A change that is meant to keep every
answer the same gets proved rather than argued: `npm run parity:recommend`
runs the real handlers on your tree and on the baseline commit and diffs every
response (see [scripts/recommend-parity/](../scripts/recommend-parity/README.md)).

## 1. Request lifecycle

The ranking pipeline itself is one module, `server/utils/recommendPipeline.ts`,
shown below. It is run by the Ride ranking module, `server/utils/rankRide.ts`
(`rankRide`), which takes a resolved Ride, the rider and the ranking options,
and answers with the Ranking and its prose, a stall, or paused - owning the
edge cache (keyed on the normalised input), the recommend kill switch and the
response type on the way. Every caller holding a recommend query - the two
endpoints, the MCP recommend tools, the markdown documents - ranks through its
`rankRideForQuery`, which makes the Ride from the course and the query. The
two thin endpoints are its HTTP adapter (`server/utils/recommendHttp.ts` holds
the half they share): each resolves the course from its slug, then parses the
query, and hands both over. The course comes first, as it did before the
module existed: a URL naming no route or segment is not found whatever its
query says, so an unknown slug with a bad parameter is a 404, not a 400.
`server/api/recommend/[slug].get.ts` ranks whole routes, and
`server/api/recommend/segments/[slug].get.ts` individual climb/sprint
segments, whose Ride differs only in how its geometry is built and how one
combo is timed on it (section 6).

```mermaid
%%{ init: { "flowchart": { "nodeSpacing": 30, "rankSpacing": 40 } } }%%
flowchart TD
    CLIENT["Route page · useFetch<br/>profile, garage, filters"]

    subgraph S1["1 · Candidate pool"]
        direction TB
        ROUTE["catalog.ts + routeTerrain.ts<br/>route, climb ratio, surface"]
        EQUIP["classifyBikeFrame.ts<br/>classifyWheel.ts<br/>scores + confidence"]
        FILTER["Filter: variants, category,<br/>ownership, verifiedOnly, excludeTT"]
        ROUTE --> EQUIP --> FILTER
    end

    subgraph S2["2 · Rank the full pool"]
        direction TB
        SCORE["scoring.ts · rankCombos<br/>every compatible pair<br/>by the 0-100 score"]
        EST["finishTime.ts<br/>estimateFinishTimeSec<br/>re-sorts the WHOLE pool"]
        SCORE -- "legacy or compare" --> EST
    end

    subgraph S3["3 · Without simulation"]
        direction TB
        SEARCH["scoring.ts · searchCombos<br/>reorders, drops nothing"]
        CAP["scoring.ts<br/>capWheelsetsPerFrame<br/>wheel rows/frame,<br/>3 by default"]
    end

    subgraph S4["4 · Timed field · dynamic"]
        direction TB
        GEO["routeGeometry.ts<br/>geometryForRouteLaps<br/>lead-in + N laps"]
        SEEDS["timedField.ts<br/>simulate 9 spread setups<br/>per Crr group"]
        FIT["timedFieldFit.ts<br/>quadratic in CdA and mass<br/>predicts the rest"]
        RUN["simulator.ts · simulateRoute<br/>only what can reach the page"]
        GEO --> SEEDS --> FIT --> RUN
    end

    subgraph S5["5 · Assemble the page"]
        direction TB
        SLICE["rows offset .. offset+limit<br/>estimateSurfaceTimePenaltySec"]
        RESP0["notes: solo, wheels, climb,<br/>hidden bike, Close count"]
        SLICE --> RESP0
    end

    CLIENT --> ROUTE
    FILTER --> SCORE
    SCORE -- "dynamic" --> GEO
    EST -- "search active" --> SEARCH
    EST -- "no search" --> CAP
    SCORE -- "no rider profile" --> CAP
    SEARCH --> SLICE
    CAP --> SLICE
    RUN --> SLICE
    RESP0 --> RESP(["JSON · combos + pagination"])
```

The first page also answers `closeCount` (see **Close count** in
`CONTEXT.md`): how many frames finish within `CLOSE_COUNT_WITHIN_SEC` of the
page's fastest. It is counted after every other note and moves no row and no
time. It is counted to the end rather than over a part of the field, but frames
predicted clear of the edge are not simulated, so it can rarely be off by a
frame or two. The Garage comparison, asked for separately, runs after it.

Stage 4 only runs when the rider profile is complete and the `physics` mode is
`dynamic` (the default). `legacy` and `compare` go through stages 2 and 3
instead, and without a profile the 0-100 score is the only signal there is.

Stage 1's filters are all "may this combo be shown", never "is it any good" —
which is why `excludeTT` lives there rather than being expressed through
`category`. Zwift disables TT frames outright for ZRL points and scratch races,
so an event page for one of those has to rank only what a rider can legally
start on; `category` can't say that, because it selects exactly one category
and such a race still allows road *and* gravel frames. Being a stage 1 filter
also means it shrinks the pool before `rankCombos` sees it, which is safe in a
way that trimming later would not be — an excluded frame is ineligible, not
merely uninteresting.

Both recommend endpoints take it. A segment is ridden under a race format as
readily as a whole route is — a scoring sprint opened from a race page carries
that race's format in `?rules=` — and the bar is the same bar (see **Race
format** in `CONTEXT.md`). The format → rules derivation itself lives only in
`ttBikesAllowed` / `draftingAllowed` / `formatDraftMode`; `excludeTT` and
`draftMode` are just its results on the wire.

A route Ride may leave its lead-in out (`includeLeadIn=false`, see **Lead-in**
in `CONTEXT.md`). That is decided before any stage runs: `rideForRoute` rides
the route as `routeWithoutLeadIn` makes it - no lead-in distance, climbing,
measured shape or surfaces, and none of the climbs or sprints that sit only on
it - so the estimate, the simulator and the pacing plan all see a route that
simply has none, and nothing downstream branches on the choice. The lap count is
clamped against the whole route first, so the cap does not move with it.

A route Ride may also carry `race=<seasonSlug>/<raceSlug>`, on the route
endpoint only. It matters for one thing: a race that rides a point-to-point
route more than once (`repeatsRoute`, see [events-data.md](events-data.md)).
`routeForRace` looks the race up in the calendar and hands the pipeline a copy
of the route that may be lapped that often (`routeAsRidden`); without it `laps`
is clamped to 1 there. A race that isn't on the calendar, or doesn't ride the
route, is a 400.

Three ordering rules are load-bearing in that diagram, and each one exists
because breaking it shipped a real bug:

- **`rankCombos` scores the entire pool, never a slice.** It truncates only its
  return value, so there is no reason to pre-filter it. Anything that reduces
  the pool before it — including pagination — deletes candidates from existence.
- **The per-frame cap never cuts the pool, and never applies while
  searching.** It is cosmetic decluttering. Without a Timed field
  `capWheelsetsPerFrame` runs last, on the ordered pool. In a Timed field
  (`rowsPerFrame`) the fit is over every setup, and each frame is then cut to
  its best-predicted wheels before its rows are ordered. Running a cap before
  the ranking once hid 78 of 79 road wheels, because on a cobbled route they all
  tie exactly and only the first survived.
- **The order is the simulator's, on every page.** The page displays simulated
  times, so a row's place comes from them too. A prediction only says what is
  worth simulating and is never shown.

## 2. Module map

| Module | Owns | Called by |
|---|---|---|
| [rankRide.ts](../server/utils/rankRide.ts) | The Ride ranking module: the Ride made from a resolved course (`recommendRide.ts`), the edge cache, the recommend kill switch, the response type and its prose; runs `recommendPipeline.ts` | `rankRideForQuery`, called by both recommend endpoints (via `recommendHttp.ts`), the MCP recommend tools and the markdown documents |
| [catalog.ts](../shared/utils/catalog.ts) | Route/frame lookup over `zwift-data`, cached; applies `routeEventLeadIns.ts` so every consumer sees one ridden distance | `recommendPipeline.ts`, `rankRide.ts`, and whatever resolves a course for it (the route endpoint, the MCP tools, the markdown documents) |
| [routeEventLeadIns.ts](../shared/data/routeEventLeadIns.ts) | Event lead-in corrections for the few routes where Zwift's own published figure is wrong (see race-drafting.md §5) | `catalog.ts` |
| [routeTerrain.ts](../shared/utils/routeTerrain.ts) | Climb ratio, terrain weights, surface composition + its confidence level | `catalog.ts` |
| [classifyBikeFrame.ts](../shared/utils/classifyBikeFrame.ts) | Category/style, 0-100 scores, `confidence`, solved CdA/mass/Crr delta, per-scheme garage-level staging | `catalog.ts` |
| [classifyWheel.ts](../shared/utils/classifyWheel.ts) | Wheel scores, `crrClass` (road/gravel/mountain), `confidence` | `wheelsets.ts` |
| [wheelsets.ts](../shared/utils/wheelsets.ts) | Pairs front+rear into the wheelsets riders actually equip | `recommendPipeline.ts` |
| [scoring.ts](../shared/utils/scoring.ts) | The 0-100 heuristic score, frame/wheel compatibility, search, display capping | `recommendPipeline.ts` |
| [finishTime.ts](../shared/utils/finishTime.ts) | The cheap closed-form estimate + the isolated surface penalty | `recommendPipeline.ts` |
| [physics/forces.ts](../shared/utils/physics/forces.ts) | `calculateForces`, `powerForSpeed`, `speedForPower`, the physical constants | Simulator, equipment solver, `finishTime.ts` |
| [physics/equipment.ts](../shared/utils/physics/equipment.ts) | CdA and bike mass for a combo; rider frontal area; the gap-seconds inversion | Simulator, `finishTime.ts`, classifiers |
| [physics/routeGeometry.ts](../shared/utils/physics/routeGeometry.ts) | Turning a route + lap count into simulator geometry | `recommendRide.ts`'s Ride builders, run by `rankRide.ts` |
| [physics/simulator.ts](../shared/utils/physics/simulator.ts) | The integration loop | Everything that needs a real time |
| [timedField.ts](../server/utils/timedField.ts) | The Timed field: which setups to simulate, the finish order, paging, the limit | `recommendPipeline.ts`, `garageComparison.ts`, `setupComparison.ts` |
| [timedFieldFit.ts](../server/utils/timedFieldFit.ts) | The fit that predicts a setup's time from its CdA and mass | `timedField.ts` |
| [physics/simulatedOrdering.ts](../shared/utils/physics/simulatedOrdering.ts) | The physics key and the disc/regular wheel kind | `recommendPipeline.ts`, `targetSearch.ts` |
| [physics/routeSurfaceSpeedProfile.ts](../shared/utils/physics/routeSurfaceSpeedProfile.ts) | Speed-vs-distance chart data, from one instrumented simulation run | Route page chart |
| [physics/validate.ts](../shared/utils/physics/validate.ts) | Sanity checks against known-good cases | Dev/verification only |

## 3. Inside `simulateRoute`

One call is one bike finishing one geometry. Everything below repeats every
step of simulated time: 0.1 s (`DEFAULT_DT_SEC`) up to 60 km, growing
linearly with distance beyond that to a 0.3 s cap (`MAX_DT_SEC`) so the step
count stays roughly constant on long routes. Both are benchmarked choices, not
round numbers — see the constants' comments.

```mermaid
%%{ init: { "flowchart": { "nodeSpacing": 30, "rankSpacing": 40 } } }%%
flowchart TD
    START["equipmentPhysics<br/>→ CdA + bike mass<br/>riderScaledCdaM2<br/>→ scaled to this rider"]
    LOOP{"Distance left<br/>to cover?"}
    LOOKUP["gradeSegmentAt + surfaceAt<br/>two binary searches"]
    F1["calculateForces at v"]
    F2["calculateForces again<br/>at the midpoint v<br/>RK2 · Euler overshoots ~5.8 s"]
    ADV["Advance at the midpoint v<br/>partial dt on the last step"]
    STEADY{"Steady state, no grade,<br/>surface or power<br/>boundary still ahead?"}
    COAST["Skip ahead ·<br/>remaining distance / v"]
    DONE(["elapsedSec, distanceM,<br/>averageSpeedMps"])

    START --> LOOP
    LOOP -- yes --> LOOKUP --> F1 --> F2 --> ADV --> STEADY
    STEADY -- "no · next step (0.1-0.3 s)" --> LOOP
    STEADY -- yes --> COAST --> DONE
    LOOP -- "no · finished" --> DONE
```

Each `calculateForces` call resolves the same tug-of-war the conceptual doc
describes — the driving force from the rider's power, minus gravity, rolling
resistance and aerodynamic drag — and returns the resulting acceleration.

Grade and surface are looked up **independently** — real surface transitions
do not line up with grade changes, so they are two separate binary searches
over two separate arrays.

**The alignment convention** (normative — every code comment about measured
positions defers here): all measured per-route data is **lap-relative and in
official kilometres**. `route.surface.segments` and
`route.terrain.elevationProfile` cover exactly one lap, starting at the lap's
own start and ending exactly on the official lap distance; climb/sprint
placements with `perLap: true` are lap-relative too, and inside the lap. The lead-in is separate data: the few
routes where a GPS trace has covered it carry `leadInSegments` /
`leadInElevationProfile` (relative to the ride start), and ride-relative
placement positions exist only on the routes `placementsAreRideRelative`
detects, and on lead-in passes (`perLap: false`) kept by hand in
`shared/data/routeLeadInPlacements.ts`. Lap-relativity is enforced at generation time by
`scripts/route-surfaces/normalize.mjs` (issue #126 — before normalization,
consumers guessed the alignment and guessed differently, shifting elevation
shapes, surfaces and segment slices by up to the lead-in length). The official
kilometres are enforced at load time by `shared/utils/traceScale.ts`, which
stretches both arrays onto the official distance with one shared factor as
`estimateSurface`/`computeTerrain` read them (issue #171 — before that, only
the elevation profile was rescaled and the surface segments were clipped, so
on the 24 routes whose community Strava trace disagrees with the official
distance by more than 1% the two described different roads, and on the 163
routes with a short trace the ride ended on a stretch carrying no surface
segment at all).

**Placements arrive in official kilometres too**, at the same door (issue
#319). zwift-data's `segmentsOnRoute` positions - and the track-matched ones
`segmentPlacements.ts` adds beside them - are measured along the route's real
geometry rather than against its published distance, and on 36 of the 37
routes where the two can be told apart the last placement lands on the
community trace's length, not the official one. `computeTerrain` multiplies
every lap placement by the factor the lap's measured surfaces are rescaled by
(`placementsInOfficialKm`), so a placement meets the measured arrays where the
road does; both ends move by one factor, so it selects the same stretch it
did in trace km. What still overhangs the lap after that (under a metre, on
two routes) is clamped to it, and `scripts/validate-placements.mjs` proves in
`npm run validate` that every placement lies within its lap or lead-in.
Lead-in placements (`perLap: false`) are not rescaled: they are measured on
the lead-in, which the lap's factor does not describe. A placement's
`lengthKm` and grade are the segment's own measurements, not positions, and
do not move. No reader carries a trace factor any more: the simulator's
known-climb geometry, the lap expansion behind the Course hero's bands and
the Climb times, and the segment slices in `routeSegments.ts` (whose own
sliced arrays are then rescaled onto the segment's own length, so they obey
the same rule a route's do) all read the placements as they are.

A route without `leadInSegments` rides its lead-in on tarmac (every start pen
is paved) rather than the lap's own surface mix, unless the lap is a single
surface end to end (Paris: all cobbles, pens included) - see
`unmeasuredLeadInSurface`, which `estimateFinishTimeSec`'s `leadInCrr` also
calls so the estimate and the simulator agree.

**Routes with a mix but no positions**: a route with no Strava segment at all
carries hand-curated percentages instead (one left, Handful of Gravel Run;
Peaky Pavé was the other until zwift-data 2.1 gave it a trace). They are ridden as
one block per surface, sized to its share and laid out biggest first
(`surfaceSegmentsFromComposition`, issue #172). The amount of each surface is
right and its position is not, which is the honest reading of what a curated
percentage knows. Before this they were ridden as 100% of their most prevalent
surface, so Peaky Pave's 30% of cobbles existed for `estimateFinishTimeSec`
and not for the simulator.

The steady-state skip only fires once every boundary that could change the
equilibrium is behind the step's **start** position: the final grade segment
must reach the finish, and the last interior surface join and the last power
override must both be passed (issue #124 — before the surface guard, a
2-point segment geometry extrapolated one surface's speed across every join
after steady state, costing the Alpe segment's 1.5 km of dirt nothing). The
final surface segment's own end is deliberately not a boundary: it is the
finish line, not a join, so nothing after it can change the equilibrium. (It
used to fall short of the finish, and treating that trailing gap as a join
would have disabled the skip on essentially every route; since #171 the
segments end exactly on the route distance and the gap is gone.)

Not shown, because it is optional instrumentation rather than part of the
physics: when `boundariesM` is passed, each step also records the elapsed time
at any requested distance it crossed, interpolated within the step. That is how
the route page's speed-vs-distance chart gets its data from a single run.

## 4. Where CdA and bike mass come from

`equipmentPhysics` is the single junction where equipment stops being a rating
and becomes physics. Both the estimate and the simulator call it, which is what
guarantees they never disagree about what a combo *is* — only about how the
route is traversed.

```mermaid
%%{ init: { "flowchart": { "nodeSpacing": 40, "rankSpacing": 50 } } }%%
flowchart TD
    IN["equipmentPhysics<br/>frame + wheelset"]
    HAS{"Real gap-seconds<br/>for BOTH legs?"}

    subgraph MEASURED["Measured path"]
        direction TB
        BASE["Pick the baseline:<br/>standard, or the TT one<br/>solved from the sheet's<br/>reference-bike speeds"]
        SOLVE["solveEquipmentDelta<br/>nested bisection<br/>flat + climb gap →<br/>CdA delta, mass delta<br/>(Crr delta held fixed)"]
        ADD["baseline + frame delta<br/>+ wheel delta<br/>+ TT/disc residual"]
    end

    subgraph FALLBACK["Estimated path"]
        direction TB
        AVG["Average the 0-100<br/>aero/climb scores"]
        LINEAR["bikeMassFromScore +<br/>equipmentCdaFromScore<br/>flat linear sensitivity"]
    end

    OUT["cdaM2, bikeMassKg,<br/>crrDelta"]
    SCALE["riderScaledCdaM2<br/>Faria et al. 2005<br/>frontal area from h + w"]

    IN --> HAS
    HAS -- yes --> BASE --> SOLVE --> ADD --> OUT
    HAS -- no --> AVG --> LINEAR --> OUT
    OUT --> SCALE
```

The solve runs at ZwiftInsider's own bot-test protocol — a 75 kg / 183 cm rider
at a steady 300 W, on the two courses they test every frame and wheel on
(Tempus Fugit for the flat gap, Alpe du Zwift for the climb gap).

### Validated at a second power

Two unknowns fitted to two equations always close, so the 300 W round trip in
`equipment.test.ts` proves only that the solver is self-consistent, not that it
put the right share of a frame's advantage into CdA rather than mass. The sheet
also tests every bike at 150 W, and every wheel on the Zwift TT frame, and
those rows are held out of the solve entirely: they live beside the 300 W
fields as `at150W` (frames and wheels) and `onTtFrame` (wheels), imported by
`scripts/zwiftinsider/import-validation-gaps.mjs`, and nothing at runtime reads
them. The golden tests forward-simulate the 300 W-solved deltas at 150 W and on
the TT baseline and compare.

At import (2026-09-03) the 212 frame rows sat at a median residual of 0.5 s/h
flat and 0.9 s/h climb, the wheels at 0.7 / 1.1, and the 64 wheel-on-TT rows at
0.3 / 1.1 — so the CdA/mass split holds, and applying a wheel's road-solved delta
on the TT baseline (plus the disc residual) holds for the whole roster, not just
the reference disc it was calibrated on. What sits outside the bar is pinned in
the test with its reason: the three road-table frames the bot rode on gravel or
MTB wheels (Allied Able, Canyon Inflite, Canyon Lux — their tarmac penalty is
rolling resistance, which a CdA-and-mass solve can only launder into the wrong
levers, and it shows at 150 W as +95 to +125 s/h), the Cadex Max 50's 300 W road
row (which disagrees with both its other rows), and three Zwift novelty wheels
that the disc regex credits the TT-frame disc bonus but the sheet shows get none.

The measured path requires *both* legs of the combo — mixing an absolute solved
delta on one side with a score-derived value on the other is a unit mismatch.
Frames with fixed wheels are the exception: their measured data already covers
the whole frame+wheel unit, so they never take a wheel-side delta at all.

### Upgrade stages feed the solve

Only Stage 0 and Stage 5 are bot-tested per frame, so an in-between garage
level comes from `frameUpgradeSchemes.ts`, which stores ZwiftInsider's
published per-stage curve for each of the 9 upgrade schemes (Distance /
Duration / Elevation × Entry / Mid / High, with Halo sharing High). The curve
only decides *where between the two measured endpoints* a level sits, so Stage
0 and Stage 5 still reproduce the measured numbers exactly.

This matters because the real curves are steep and uneven, not linear. An
entry-level frame has all its performance by Stage 3 (Stages 4 and 5 are Drops
and XP bonuses). A Duration/High-End TT frame gets over half its flat aero
benefit at Stage 5 alone, and nothing at all on the flat at Stage 4.

Stage 3 is a "Drivetrain" upgrade in every scheme, and it is *not* a drivetrain
efficiency change despite the name — an efficiency multiplier would save the
same wattage at any speed, whereas the charts show it saving ~2.6 W on the flat
and ~1.0 W on the climb. That 2.6:1 ratio tracks the flat/climb speed ratio,
which is the signature of a rolling-resistance change, so it is modelled as a
fixed `crrDelta` of −0.0003 rather than being folded into CdA or mass. It is
held fixed during the solve, not solved for: there are only two measurements,
so a third free unknown would be underdetermined. (The 150 W rows would make a
third lever determinable, but they are deliberately kept as the check rather
than fed into the fit.)

Keeping it separate changes nothing on the two bot-test courses — the solve
still reproduces both endpoints — but it stops a grade-independent effect from
being laundered into two grade-dependent ones, which is what made it transfer
incorrectly to routes with different gradients and surfaces.

For the per-scheme curves themselves, worked examples, and the diagnostic
scripts that verify this data, see
[bike-upgrade-levels.md](bike-upgrade-levels.md) and
[scripts/upgrade-levels/](../scripts/upgrade-levels/).

## 5. Where the data comes from, and when

Only the right-hand column runs per request. Everything on the left is
generated or curated ahead of time and committed.

```mermaid
%%{ init: { "flowchart": { "nodeSpacing": 30, "rankSpacing": 40 } } }%%
flowchart TD
    ZM(["zwiftmap worldConfigs"])
    STRAVA(["Strava GPS + altitude streams"])
    ZI(["ZwiftInsider bot tests"])
    ZIUP(["ZwiftInsider upgrade charts<br/>+ per-frame scheme table"])
    ZICRR(["ZwiftInsider Crr table<br/>official Zwift values"])
    ZD(["zwift-data · npm dependency"])
    GD(["Zwift game dictionary"])

    POLY["extract-surface-polygons.mjs"]
    COMPUTE["compute-route-surfaces.mjs"]

    GEN["routeSurfaces.generated.json<br/>composition + elevationProfile"]
    POLYJSON["zwiftmapSurfacePolygons.json"]
    SPEED["frameSpeedData.ts<br/>wheelSpeedData.ts"]
    UPGRADE["frameUpgradeSchemes.ts<br/>per-stage curves + drivetrain Crr"]
    CRR["surfaceCrr.ts"]
    LEADIN["routeEventLeadIns.ts<br/>corrected event lead-ins"]

    TERRAIN{{"routeTerrain.ts<br/>climb ratio + surface"}}
    CLASSIFY{{"Classifiers<br/>scores + confidence"}}
    PHYS{{"Physics<br/>estimate, then simulation"}}

    ZM --> POLY --> POLYJSON --> COMPUTE
    STRAVA --> COMPUTE --> GEN
    ZI -- "by hand" --> SPEED
    ZIUP -- "by hand" --> UPGRADE
    ZICRR -- "by hand" --> CRR
    GD -. "generates, weeks behind" .-> ZD

    GEN --> TERRAIN
    ZD --> TERRAIN
    ZD --> LEADIN
    LEADIN --> TERRAIN
    ZD --> CLASSIFY
    SPEED --> CLASSIFY
    UPGRADE --> CLASSIFY
    CRR --> PHYS
    TERRAIN --> PHYS
    CLASSIFY --> PHYS
```

Rounded nodes are external sources, rectangles are code and committed data
files, and the three hexagons are the only things that run per request.

`compute-route-surfaces.mjs` is paced under Strava's rate limit and takes
roughly 45–50 minutes over ~300 routes; it is resumable, and re-running it is
the only way a newly added route gets its real elevation profile and
metre-by-metre surface data. Until then that route falls back to synthetic
geometry, and `routeTerrain.ts` marks it `unverified` rather than asserting it
is fully paved.

### Checking the catalog against the game dictionary

zwift-data is generated from Zwift's
[game dictionary](https://www.zwift.com/zwift-web-pages/gamedictionary), but it
is released in bursts weeks to months apart, so the dictionary is where a
rename, a new frame, a real name for a placeholder or a corrected lead-in shows
up first. Nothing in the build reads the dictionary (the dotted edge above);
`npm run dictionary:check` compares it with the catalog on demand:

```
npm run dictionary:check                       # the live dictionary
npm run dictionary:check -- --dictionary=path  # an offline copy
npm run dictionary:check -- --schemes          # plus the full upgrade-scheme comparison
```

It reports:

- **Frames and wheels:** a rename of anything the catalog keys data by, from
  zwift-data or the supplements alike. It also reports a changed `isTT` or
  `imageName`, an id the dictionary dropped, a record the catalog lacks, a
  Provisional-id frame that now has a record, and a wheel still shown under a
  placeholder name.
- **Duplicate names:** two dictionary records sharing a name, which would share
  one row in every name-keyed table.
- **Routes:** every route, not only upcoming races. It reports renames,
  distance and the event, free-ride and meetup lead-ins more than 10 m apart,
  a changed event-only flag, and routes either side lacks. Climb portals,
  which the dictionary publishes as route records, are left out. Each
  `EVENT_LEAD_IN_OVERRIDES` entry is listed against the dictionary's figure.
- **Upgrade schemes:** see
  [bike-upgrade-levels.md](./bike-upgrade-levels.md#which-scheme-a-frame-is-on).
  These are reported for a decision and never affect the exit code. The
  exception is an `lvId` the check's table doesn't know: that is an upstream
  change, and it fails the run until the table maps it.

Differences known and accepted, such as the Gravel Mountain routes zwift-data
has no world for, sit in `ACCEPTED_GAPS` in `scripts/dictionary/checkDictionary.mjs`,
each with a reason. A run exits 1 only when something not on that list has
changed, and it lists any accepted gap that no longer occurs so the entry can be
deleted. Run it after a Zwift game update, before a zwift-data upgrade, and
whenever the supplements are touched. The `zwift-data-drift` agent runs it as
part of its audit.

## 6. The segment endpoint's one difference

`server/api/recommend/segments/[slug].get.ts` runs the identical pipeline -
literally the same module - but a segment is entered at speed rather than from
a standing start. The Ride ranking module (`rankRide.ts`) builds both kinds of
Ride with the builders in `shared/utils/recommendRide.ts` (`rideForRoute`,
`rideForSegment`). The ride owns lazy, memoised `planGeometry()`
for the pipeline and the ranking pages; `prepare(simulate, rider)` only
prepares per-combo timing. Legacy mode uses the same measured geometry for
pacing plans, even though it retains the old finish-time model.

The segment ride simulates twice per combo, passing the warm-up's exit speed
into the timed segment:

```mermaid
%%{ init: { "flowchart": { "nodeSpacing": 30, "rankSpacing": 40 } } }%%
flowchart TD
    G["geometryForSegment<br/>measured profile slice, or a 2-point line at the segment's grade"]
    S1["simulateRoute<br/>segment at initialSpeedMps"]
    WO["geometryForWarmup<br/>2 km"]
    S2["simulateRoute<br/>warmup only"]
    T(["The segment's own time"])

    G --> S1 --> T
    WO --> S2
    S2 -- "finalSpeedMps" --> S1
```

The flat warm-up uses the rider's base power and the same draft scaling, but
no climb overrides. Its steady-state shortcut uses a tighter acceleration
tolerance so the exit speed has converged. The timed run uses the ride's
unshifted geometry and pacing plan at the normal integration timestep.
This avoids the numerical drift of subtracting independently approximated
times. See [the #199 verification](shared-ride-verification.md) for the
approved departure from the original subtraction design and before/after data.

## 7. Two models, one force calculation

| | `estimateFinishTimeSec` | `simulateRoute` |
|---|---|---|
| Method | Bisection for steady-state speed, one average grade | Time-stepped RK2 integration, 0.1 s (up to 0.3 s past 60 km) |
| Terrain | Route's average climb ratio, applied uniformly | Real gradient and surface at each position |
| Acceleration | None — assumes one constant speed | Modelled explicitly, every step |
| Cost | Cheap enough to run on everything | Scales with route duration — see section 8 |
| Runs on | The full ~11k pool, outside `dynamic` mode | What the Timed field asks for, once per distinct physics |
| Shown to riders | Never in `dynamic` mode | Always |

Both call the same `calculateForces`. The disagreement between them is not a
constant offset: applying one average grade charges a rider for climbing every
metre of a rolling loop and never hands the descent back, so the estimate
systematically overweights bike mass. That is why `dynamic` mode does not order
by it at all.

The `physics` query parameter exposes both for debugging: `legacy` shows the
estimate's times, `compare` returns both and keeps the estimate's ordering so
the divergence is visible, and `dynamic` (the default) is the real thing.

## 8. The Timed field, and what it costs

Almost all request time is stage 4, and its unit is one simulation.
`server/utils/timedField.ts` gives the setups of one Ride in finish order
without simulating them all.

- **One clock.** Setups with the same CdA, mass, `crrDelta` and Crr class have
  one time, simulated once and shared by rows, notes and comparisons.
- **Predict.** Within one rolling-resistance group a time is a smooth function
  of CdA and mass. Nine setups spread over the group are simulated, a quadratic
  is fitted through them (`timedFieldFit.ts`), and it predicts the rest.
- **Then simulate.** Only what can reach the answer: the wheels of a frame
  predicted within 0.1% of its n-th best, and the entries predicted near a page
  boundary.
- **Paging.** Each page is a request of its own. The order is a fixed
  permutation of the predicted order, sorted by time in overlapping blocks of
  two pages, so no row repeats or is skipped. What a page costs is bounded and
  does not grow with the offset, but a later page can simulate more than the
  first (all categories: about 70 setups against 57; standard, page 2: 93
  against 88). A search lists frame-name matches first, then wheel matches.
- **Wheels per frame.** Up to 3 (`MAX_WHEELSETS_PER_FRAME`), a frame's rows
  share its contending wheels, and the r-th row takes r simulations. Asked for
  more, each of a frame's best-predicted setups is a row of its own, so the cap
  goes by prediction and a page stays within the limit.
- **The pool.** Every page of a ranking fits over the same pool, hidden frames
  included, because the prediction depends on it.
- **Stalls.** A setup the rider cannot finish is left out. Only a field with
  nothing that finishes fails (the 422).
- **Limit.** A Ranking request simulates at most `RECOMMEND_MAX_SIMULATIONS`
  setups (`recommendLimits.ts`), notes included. Rows come first; at the limit
  the Close count says "at least". The Garage comparison and a request for more
  than one page's rows (the standings) have no limit. A segment spends two
  integrations per setup, its warm-up and the segment.

## 9. TTT draft mode

`draftMode=ttt` (with `tttRiders` 2–8 and optional `tttClimbWkg`) threads a
Team Time Trial through the whole pipeline without touching any equipment
physics. On the server those three query fields fold into one `Draft`
(`draftOf`), and the pipeline resolves it once against the ride's own
geometry into a `RideDraft` (`resolveDraft`, both in
`shared/utils/physics/draft.ts`): the TTT pacing plan on that geometry, the
simulator's power scale, the closed-form estimate's twin, and the same ride
`solo`. Every timing in the request is handed that one object, so a fourth
draft mode is a new arm in the resolver and nowhere else.

The rider's entered power still means **their own average over a full
rotation** — the same thing it means in solo mode — and the paceline rides at
the speed that combined effort produces. No CdA changes anywhere, and the
solvers in `equipment.ts` (which invert ZwiftInsider's no-draft bot protocol)
stay draft-free by construction.

An earlier iteration treated the entered watts as the *front rider's* power.
That is defensible physics — Zwift gives the front no draft — but useless as a
tool, because it makes TTT and solo produce identical times by definition. Real
TTT calculators (ZwiftInsider's own, Target Watts) take each rider's
sustainable effort and *derive* the pull watts, which is what this now does.

Everything lives in `shared/utils/physics/draft.ts`, and the full reasoning
and validation evidence is in [ttt-drafting.md](ttt-drafting.md):

- **Per-position power savings** come from ZwiftInsider's **Pack Dynamics 4.1**
  single-file TTT test on TT bikes: 22% / 28.7% / 34% behind the front for
  wheels 2–4, with positions 5–8 assumed to plateau at 34%. Their published
  equal-pulls figure (300 W front → "each rider would average 237 W")
  reproduces exactly from those numbers, which is the cross-check that they
  were read correctly.
- **Team size still matters past the 4th wheel**, despite the plateau: a
  4-rider team spends 1/4 of its time on the front, an 8-rider team 1/8, so
  the rotation average drops from 0.788 to 0.724 of the front rider's power —
  about 9% of sustained effort.
- **`tttPowerScaleAtSpeed`** is the multiplier that makes this real:
  `1 / averagePowerFactor(speed)`. The simulator applies it at both midpoint
  velocities each step (`SimulateRouteOptions.powerScaleAtSpeed`), so the
  benefit fades as the group slows on a climb and grows on a descent with no
  per-grade bookkeeping. It is a feedback loop but a stable one — the scale
  saturates while drag keeps growing with v³.
- **Savings scale with speed** (`draftSavingsSpeedScale`): a clamped power-law
  fit to ZwiftInsider's measured 25% (flat), ~10% (moderate climb), 2–3%
  (steep climb) and up-to-46% (descent) single-rider numbers.
- **`tttPowerPlan`** detects long climbs and paces them at `tttClimbWkg ×
  weight` via `powerSegmentsW`. A stretch qualifies on **speed, not grade**:
  the question is "when does the team stop rotating", and the same grade is a
  different event for different riders (at 3%, a 2.5 W/kg rider has already
  lost the rotation while a 4.0 W/kg rider still holds 42% of the flat draft),
  so a grade threshold split them wrongly. A block now counts once the
  estimated solo speed at normal power drops to where the draft is worth a
  quarter of its flat value (`draftSavingsSpeedScale` = 0.25, ~21.1 km/h -
  `CLIMB_BLOCK_MAX_SPEED_MPS`) for at least 2.5 estimated minutes
  (`CLIMB_BLOCK_MIN_DURATION_SEC`, down from 210 s, which missed climbs teams
  visibly ride individually), with short sub-threshold gaps merged. The plan is
  part of the `RideDraft`, resolved **once per request** and shared by every
  combo — a per-combo plan would poison the ride clock's physics-keyed
  dedupe cache. The cheap estimate mirrors the same physics through the draft's
  `estimate` twin: `tttGroupSpeedMps` is a 4-iteration fixed point (draft
  depends on speed, speed depends on draft), plus the same two-phase climb
  split, so the estimate keeps tracking the simulator. With `draftMode=solo` neither
  model changes at all.
- **The "saves X vs solo" comparison** simulates one extra ride (top combo,
  first page only) under the draft's own `solo`: the same rider, same power,
  same pacing plan, with only the draft removed. The only difference between
  the two rides is the draft, so the gap is exactly what the paceline is worth.
  The speed chart and the TTT plan tab resolve the draft as the ranking does,
  with the same resolver on the Ride's own full `planGeometry` (issue #319): the chart then
  simulates a route's first lap with its lead-in, cut out of that geometry,
  under the full Ride's plan, and a segment whole, entered off the same
  warm-up `timeCombo` uses (its dashed solo line off a solo warm-up). Neither
  resolves a draft on geometry of its own, so neither can be computed under
  different rules from the ranking.

## 10. Race draft mode

`draftMode=race` models a mass-start bunch, and it did extend the module above
rather than duplicate it: same `draftSavingsSpeedScale`, same
scale-as-power-multiplier plumbing at both midpoint velocities each step, same
`equipment.ts`-stays-draft-free rule. Only the rotation model is replaced — by a
single number.

- **One constant, no inputs.** `RACE_DRAFT_SAVING = 31%` is the flat-speed power
  saving of a typical mid-pack racer, field-calibrated against real ZwiftPower
  race fields — seven constant-setting races out of twenty collected (1654
  riders; pooled bunch median 31.4%, n = 473 bunch finishers). There is no rider count, no position, no category and no
  grade term, because a racer does not occupy a position in a mass start — they
  occupy a distribution of positions, and the constant is the time-weighted
  expectation over it. Full evidence in
  [race-drafting.md](race-drafting.md).
- **`racePowerScaleAtSpeed`** is the whole transform:
  `1 / (1 − saving × draftSavingsSpeedScale(v))`. Its exactness is load-bearing —
  the constant was bisected per rider under precisely this expression against
  `simulateRoute`, so changing the curve or the application point invalidates the
  31% rather than improving it. `saving` is a defaulted parameter, which is where
  a future per-category or effort-preset value plugs in.
- **No power plan.** `tttPowerPlan` stays TTT-only: the speed curve already makes
  the benefit fade on a climb, and "the bunch settles into its own climbing pace"
  is a model the data does not support.
- **The cheap estimate** solves `raceGroupSpeedMps`, the same 4-iteration fixed
  point as TTT's, so the estimate keeps tracking the simulated times. `estimateFinishTimeSec`'s draft argument is the `EstimateDraft` union
  (`{ mode: 'ttt', … } | { mode: 'race' }`), built by `resolveDraft` as the
  twin of the simulator's scale, so a fourth mode is a new arm in the resolver
  rather than a new parameter at every call site. A race draft's `solo` is a
  plain solo — there is no pacing plan to keep. With `draftMode=solo` both
  models are bit-identical to before race mode existed.
- **What it is worth**, reference rider (75 kg, 3.0 W/kg): ~11% faster than solo
  on the flat, ~10% rolling, ~3% on Alpe du Zwift — monotone in climbing with no
  grade term, and much smaller than the 31% power saving because speed goes as
  roughly the cube root of power. Reproduce with
  `node scripts/race-draft/validate-race-draft.mjs`.
