import type { PhysicsRider, RouteGeometry } from '../../types/physics'
import type { ClassifiedBikeFrame, Wheelset } from '../../types/catalog'
import type { RideDraft } from './draft'
import { defaultDtSec, type simulateRoute } from './simulator'

/**
 * Rides one setup over `geometry` from the Start and reads the elapsed time at
 * each of `splitsM`. With `stopAtM` the integration ends there, at the same
 * step as the full run.
 */
export function simulateSplits(
  simulate: typeof simulateRoute,
  geometry: RouteGeometry,
  rider: PhysicsRider,
  { frame, wheelset, draft }: { frame: ClassifiedBikeFrame, wheelset?: Wheelset, draft: RideDraft },
  splitsM: number[],
  stopAtM?: number
): { finishSec: number, elapsedSec: number[] } {
  const result = simulate({
    rider, frame, wheelset,
    geometry: stopAtM === undefined ? geometry : { ...geometry, totalDistanceM: stopAtM },
    dtSec: defaultDtSec(geometry.totalDistanceM),
    // Short of the Finish, extrapolating a settled speed would part from the full run.
    steadyStateToleranceMps2: stopAtM === undefined ? undefined : 0,
    boundariesM: splitsM,
    powerSegmentsW: draft.plan?.powerSegmentsW,
    powerScaleAtSpeed: draft.powerScaleAtSpeed
  })
  const crossed = new Map(result.boundaryCrossings!.map(crossing => [crossing.distanceM, crossing.elapsedSec]))
  // The last boundary can sit a float's width past the distance ridden.
  return { finishSec: result.elapsedSec, elapsedSec: splitsM.map(atM => atM <= 0 ? 0 : crossed.get(atM) ?? result.elapsedSec) }
}
