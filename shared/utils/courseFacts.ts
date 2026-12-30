import type { RecommendRide } from '../types/recommendRide'
import { measuredEdges } from './courseElevation'
import { finishFacts, type FinishFacts } from './courseFinish'
import { keySections, type KeySection } from './courseKeySections'

export interface CourseFacts {
  totalM: number
  finish: FinishFacts
  /** At most three, numbered in ride order. */
  keySections: KeySection[]
}

/**
 * What a Briefing says about the course of a route or race Ride, in that
 * Ride's own coordinates. Pure and client-safe; nothing about the rider.
 */
export function courseFacts(ride: RecommendRide): CourseFacts {
  const totalM = ride.totals.distanceKm * 1000
  const edges = measuredEdges(ride.route, ride.laps)
  return { totalM, finish: finishFacts(edges, totalM), keySections: keySections(ride, edges, totalM) }
}
