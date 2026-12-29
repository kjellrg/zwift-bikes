/**
 * Passes over a named segment in a route's lead-in that the catalog does not
 * place: by route slug, in km from the RIDE start (the start pen). Read by
 * `getRouteClimbs` and `getRouteSprints` as ridden once (`perLap: false`),
 * beside the route's `segmentsOnRoute`.
 *
 * They are kept apart from `segmentsOnRoute` because that array has one frame
 * per route (`placementsAreRideRelative`), and on these routes it is
 * lap-relative.
 *
 * An entry is deleted when `zwift-data` places the route's lead-in passes
 * itself, and re-measured if the route's lead-in changes.
 *
 * - `better-lap-than-never`: measured on the GPS track of Strava segment
 *   42494102 (lead-in + lap), which zwift-data 2.1 gave the route. 2.3 moved
 *   it to the lap-only 42494114, whose placements cannot reach the lead-in.
 */
export interface LeadInPlacement {
  /** The segment's `zwift-data` slug. */
  segment: string
  from: number
  to: number
}

export const ROUTE_LEAD_IN_PLACEMENTS: Readonly<Record<string, readonly LeadInPlacement[]>> = {
  'better-lap-than-never': [
    { segment: 'jarvis-sprint-rev', from: 3.824, to: 4.025 },
    { segment: 'jarvis-kom-rev', from: 4.263, to: 5.553 },
    { segment: 'sunset-sprint-rev', from: 21.685, to: 21.936 },
    { segment: 'mayan-mountainside-kom', from: 28.789, to: 30.774 },
    { segment: 'itza-kom', from: 31.379, to: 35.131 }
  ]
}

export function getLeadInPlacements(routeSlug: string): readonly LeadInPlacement[] {
  return ROUTE_LEAD_IN_PLACEMENTS[routeSlug] ?? []
}
