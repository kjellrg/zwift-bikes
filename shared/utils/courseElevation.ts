import type { RouteElevationPoint, RouteWithMeta } from '../types/catalog'
import { isMeasuredProfile } from './courseCoverage'

/**
 * A Ride's measured elevation, and only that: unlike `planGeometry`, nothing
 * here is synthesised from named climbs or totals. A client-safe leaf.
 */

/** Float noise allowed at joins and thresholds. */
export const EPSILON = 1e-6

/** The road between two neighbouring elevation samples, in Ride metres. */
export interface ElevationEdge {
  fromM: number
  toM: number
  fromElevationM: number
  toElevationM: number
}

/**
 * The measured edges of a Ride, in order: the lead-in once, then each lap.
 * A stretch without a profile has no edges. Elevation is continuous across
 * touching edges and arbitrary across a hole.
 */
export function measuredEdges(route: RouteWithMeta, laps: number): ElevationEdge[] {
  const leadInM = (route.leadInDistance ?? 0) * 1000
  const lapM = route.distance * 1000
  const edges: ElevationEdge[] = []
  const append = (startM: number, lengthM: number, profile: RouteElevationPoint[] | undefined) => {
    // A trace running past its stretch could not be scaled onto it (`traceScale.ts`), so its positions mean nothing.
    if (!profile || !isMeasuredProfile(profile) || profile[profile.length - 1]!.distanceM > lengthM + 1) return
    const previous = edges[edges.length - 1]
    const joins = previous && Math.abs(previous.toM - (startM + profile[0]!.distanceM)) < EPSILON
    const offsetM = joins ? previous.toElevationM - profile[0]!.elevationM : 0
    for (let i = 1; i < profile.length; i++) {
      const from = profile[i - 1]!
      const to = profile[i]!
      if (to.distanceM <= from.distanceM) continue
      edges.push({
        fromM: startM + from.distanceM,
        toM: startM + (lengthM - to.distanceM <= 1 ? lengthM : to.distanceM),
        fromElevationM: offsetM + from.elevationM,
        toElevationM: offsetM + to.elevationM
      })
    }
  }
  if (leadInM > 0) append(0, leadInM, route.terrain.leadInElevationProfile)
  for (let lap = 0; lap < laps; lap++) append(leadInM + lap * lapM, lapM, route.terrain.elevationProfile)
  return edges
}

export function elevationAt(edge: ElevationEdge, atM: number): number {
  return edge.fromElevationM + (edge.toElevationM - edge.fromElevationM) * (atM - edge.fromM) / (edge.toM - edge.fromM)
}

/** The edges overlapping `fromM`..`toM`, by binary search: detection asks this thousands of times a Ride. */
export function edgesBetween(edges: ElevationEdge[], fromM: number, toM: number): ElevationEdge[] {
  let low = 0
  let high = edges.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (edges[middle]!.toM > fromM + EPSILON) high = middle
    else low = middle + 1
  }
  let end = low
  while (end < edges.length && edges[end]!.fromM < toM - EPSILON) end++
  return edges.slice(low, end)
}

export type Unresolved = 'not-measured' | 'coarse-samples'

/**
 * The signed average grade, in percent, from `fromM` to `toM`, or why the
 * measured samples cannot say: both ends and everything between must be
 * measured, with no gap between samples wider than the window itself.
 *
 * Calibration: a chord's average says nothing about the road inside it, even
 * though profiles are simplified to 1.5 m of vertical error
 * (`computeElevationProfile`). On the 315 measured catalog laps (December 2026),
 * a limit of one window gives a finish grade over 1 km on 256, 500 m on 170,
 * 300 m on 80 and 100 m on 9. Half a window would give 123, 35, 15 and none,
 * so it is too strict.
 */
export function windowGrade(edges: ElevationEdge[], fromM: number, toM: number): { gradePercent: number } | { unavailable: Unresolved } {
  const inside = edgesBetween(edges, fromM, toM)
  const first = inside[0]
  const last = inside[inside.length - 1]
  const holed = inside.some((edge, i) => i > 0 && edge.fromM - inside[i - 1]!.toM > EPSILON)
  if (!first || !last || holed || first.fromM > fromM + EPSILON || last.toM < toM - EPSILON) return { unavailable: 'not-measured' }
  if (inside.some(edge => edge.toM - edge.fromM > toM - fromM + EPSILON)) return { unavailable: 'coarse-samples' }
  return { gradePercent: (elevationAt(last, toM) - elevationAt(first, fromM)) / (toM - fromM) * 100 }
}
