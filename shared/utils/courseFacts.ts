import type { RecommendRide } from '../types/recommendRide'
import { measuredEdges } from './courseElevation'
import { finishFacts, type FinishFacts } from './courseFinish'
import { keySections, type KeySection } from './courseKeySections'

export interface CourseFacts {
  totalM: number
  finish: FinishFacts
  /** The named climb the whole Ride lies inside, as a climb segment's own does. Names its climbing, for display alone. */
  enclosingClimb?: string
  /** At most three, numbered in ride order. */
  keySections: KeySection[]
}

/**
 * What a ranking page says about the course of a Ride - its Key sections and
 * finish - in that Ride's own coordinates. Pure and client-safe; nothing about the rider.
 */
export function courseFacts(ride: RecommendRide): CourseFacts {
  const totalM = ride.totals.distanceKm * 1000
  const edges = measuredEdges(ride.route, ride.laps)
  return { totalM, finish: finishFacts(edges, totalM), keySections: keySections(ride, edges, totalM) }
}
