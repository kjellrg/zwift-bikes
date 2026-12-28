import type { RouteWithMeta } from '../types/catalog'

/**
 * Restricts the lap selector to a sane range - Zwift races only rarely go
 * beyond this, and the underlying `estimateFinishTimeSec` model is a rough
 * average-grade approximation that isn't worth extrapolating further.
 */
export const MAX_LAPS = 15

/**
 * Ceiling on the total distance a lap count may produce: lead-in + laps x
 * lap distance stays within this (one lap is always allowed, so every
 * single-lap route - PRL Full at 173 km is the longest - stays rideable).
 *
 * As much cost control as product sense: recommend-endpoint CPU is linear in
 * total simulated distance, and before this cap `laps=15` on the longest
 * lappable route (Four Horsemen, ~90 km/lap) meant integrating ~1,347 km per
 * candidate combo - ~20s of Workers CPU for one request. Nothing real lives
 * up there: the longest curated event ride is ~40 km.
 */
export const MAX_TOTAL_DISTANCE_KM = 200

/**
 * The route as a race rides it: given `repeatLaps`, a copy of a point-to-point
 * route that may be lapped that many times (a race's `repeatsRoute`), and
 * otherwise the route itself. Everything that times or totals a Ride clamps
 * its laps against the route it is handed, so this is how the allowance
 * travels. The catalog's own record is never changed.
 */
export function routeAsRidden(route: RouteWithMeta, repeatLaps: number | undefined): RouteWithMeta {
  return repeatLaps === undefined ? route : { ...route, repeatLaps }
}

/**
 * The largest lap count `clampLaps` will honour on `route`: `MAX_LAPS`, or for
 * a point-to-point route 1 (`repeatLaps` where a race repeats it, see
 * `routeAsRidden`), further reduced so the total ride fits
 * `MAX_TOTAL_DISTANCE_KM`. Exported for the route page's lap picker and the
 * MCP tool text, so what is offered and what is honoured come from one
 * function and can't drift.
 */
export function maxLapsForRoute(route: RouteWithMeta): number {
  const most = route.lap ? MAX_LAPS : route.repeatLaps ?? 1
  if (!route.distance) return most
  const byDistance = Math.floor((MAX_TOTAL_DISTANCE_KM - (route.leadInDistance ?? 0)) / route.distance)
  return Math.min(most, Math.max(1, byDistance))
}

/**
 * Clamps a requested lap count to `1..maxLapsForRoute(route)`, which is exactly
 * 1 for a route that isn't lap-based (`route.lap === false`) unless it is the
 * copy a race repeats (`routeAsRidden`).
 */
export function clampLaps(route: RouteWithMeta, laps: number | undefined): number {
  if (!laps || !Number.isFinite(laps)) return 1
  return Math.min(maxLapsForRoute(route), Math.max(1, Math.round(laps)))
}

export interface RouteTotals {
  /** The actual (clamped) lap count these totals were computed for. */
  laps: number
  /** Total ride distance in km: the one-time lead-in plus `laps` x the lap distance. */
  distanceKm: number
  /** Total elevation gain in m: the one-time lead-in plus `laps` x the lap elevation. */
  elevationM: number
  /** Lead-in distance in km, ridden once regardless of lap count (0 if the route has none). */
  leadInDistanceKm: number
  /** Lead-in elevation gain in m, ridden once regardless of lap count (0 if the route has none). */
  leadInElevationM: number
}

/**
 * Total distance/elevation for riding `laps` laps of `route`, including the
 * one-time lead-in (ridden once before the first lap, not repeated on
 * subsequent laps - see `Route.leadInDistance`/`leadInElevation` from
 * `zwift-data`). A rider who left the lead-in out rides none of it
 * (`includeLeadIn` false), which is what a caller holding the route as the
 * catalog has it, rather than a Ride's own, says so with.
 */
export function computeRouteTotals(route: RouteWithMeta, laps: number, includeLeadIn = true): RouteTotals {
  const effectiveLaps = clampLaps(route, laps)
  const leadInDistanceKm = includeLeadIn ? route.leadInDistance ?? 0 : 0
  const leadInElevationM = includeLeadIn ? route.leadInElevation ?? 0 : 0
  return {
    laps: effectiveLaps,
    distanceKm: leadInDistanceKm + route.distance * effectiveLaps,
    elevationM: leadInElevationM + route.elevation * effectiveLaps,
    leadInDistanceKm,
    leadInElevationM
  }
}

/**
 * The same route with its lead-in taken out: no distance, no climbing, no
 * measured shape or surfaces, and none of the climbs or sprints that sit
 * only on it. What is left is the laps, and the first lap starts at the line
 * exactly as it does after the lead-in - nothing is added in its place.
 * Everything that times or draws a Ride reads its route, so a Ride that
 * leaves the lead-in out is simply a Ride on this route.
 */
export function routeWithoutLeadIn(route: RouteWithMeta): RouteWithMeta {
  return {
    ...route,
    leadInDistance: 0,
    leadInElevation: 0,
    surface: { ...route.surface, leadInSegments: undefined },
    terrain: {
      ...route.terrain,
      leadInElevationProfile: undefined,
      climbs: route.terrain.climbs.filter(climb => climb.perLap),
      sprints: route.terrain.sprints.filter(sprint => sprint.perLap)
    }
  }
}
