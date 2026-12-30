import type { ClassifiedBikeFrame, Wheelset } from '../types/catalog'
import type { TargetSearch } from '../types/compare'
import { resolveDraft } from './physics/draft'
import { comboPhysicsKey } from './physics/simulatedOrdering'
import { RouteSimulationStallError, simulateRoute } from './physics/simulator'
import { simulateSplits } from './physics/splits'
import { isWheelsetCompatible, matchesSearch } from './scoring'

/**
 * The search for the setup fastest on a Target effort: every eligible pairing,
 * including wheels that win nothing over the whole Ride. It runs in the
 * browser's workers, because a long Ride takes minutes of processor time.
 */

export interface TargetCandidate {
  /** `frameId:wheelKey`, the wheel key empty for built-in wheels. */
  id: string
  frame: ClassifiedBikeFrame
  wheelset?: Wheelset
}

/**
 * One candidate per distinct physics - colourways and re-skins time the same -
 * with the whole-Ride winner first, so it is kept unless strictly beaten.
 */
export function targetCandidates({ frames, wheelsets, search, incumbent }: TargetSearch): TargetCandidate[] {
  const all = frames.flatMap((frame): TargetCandidate[] => frame.hasFixedWheels
    ? [{ id: `${frame.id}:`, frame }]
    : wheelsets.filter(w => isWheelsetCompatible(frame, w)).map(wheelset => ({ id: `${frame.id}:${wheelset.key}`, frame, wheelset })))
    .filter(({ frame, wheelset }) => matchesSearch(search, frame.name, wheelset?.name))
  all.sort((a, b) => Number(b.id === incumbent) - Number(a.id === incumbent))
  const distinct = new Map<string, TargetCandidate>()
  for (const candidate of all) {
    const key = comboPhysicsKey(candidate)
    if (!distinct.has(key)) distinct.set(key, candidate)
  }
  return [...distinct.values()]
}

/** Seconds a candidate takes over the Target effort; `Infinity` where the rider cannot get there. */
export function targetTimer({ geometry, rider, draft, fromM, toM }: TargetSearch): (candidate: TargetCandidate) => number {
  const rideDraft = resolveDraft(draft, geometry, rider)
  return ({ frame, wheelset }) => {
    try {
      const [from, to] = simulateSplits(simulateRoute, geometry, rider, { frame, wheelset, draft: rideDraft }, [fromM, toM], toM).elapsedSec
      return to! - from!
    } catch (err) {
      if (!(err instanceof RouteSimulationStallError)) throw err
      return Infinity
    }
  }
}

/** Index of the quickest time, the earliest on a tie. */
export function quickestIndex(seconds: ArrayLike<number>): number {
  let best = 0
  for (let i = 1; i < seconds.length; i++) if (seconds[i]! < seconds[best]!) best = i
  return best
}
