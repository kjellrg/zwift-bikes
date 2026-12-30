import type { BriefingComparison, BriefingGarage, BriefingSetup } from '../../shared/types/briefing'
import type { ClassifiedBikeFrame, ComboScore, RouteWithMeta, Wheelset } from '../../shared/types/catalog'
import { confirmWheelPicks, orderBySimulatedTime, SIMULATED_ORDER_MARGIN } from '../../shared/utils/physics'
import { RECOMMEND_MAX_LIMIT } from '../../shared/utils/recommendLimits'
import { capWheelsetsPerFrame, rankCombos } from '../../shared/utils/scoring'

export interface BriefingComparisonInput {
  route: RouteWithMeta
  /** Every frame the Ride and the equipment filters allow, at the rider's stages, whoever owns it. */
  frames: ClassifiedBikeFrame[]
  wheelsets: Wheelset[]
  assignedFrameId?: number
  ownedStages: Readonly<Record<string, number>>
  ownedWheelKeys: ReadonlySet<string>
  estimate: (combo: ComboScore) => number
  /** Absent under the legacy model, where the estimate is the time. */
  simulate?: (combo: ComboScore) => number
}

interface Timed {
  combo: ComboScore
  seconds: number
}

/**
 * The fastest setup of a pool, found the way the Ranking finds its rank 1 with
 * one row per frame - same window, same wheel confirmation - so the two agree,
 * and every integration they share is run once.
 */
function fastestSetup(input: BriefingComparisonInput, frames: ClassifiedBikeFrame[], wheelsets: Wheelset[]): Timed | undefined {
  const { route, estimate, simulate } = input
  // At least one slot per frame: built-in wheels need no wheelset, so an empty
  // list of owned ones must not limit the ranking to nothing.
  const combos = rankCombos(route, frames, wheelsets, frames.length * Math.max(1, wheelsets.length))
    .map(combo => ({ ...combo, finishTimeSec: estimate(combo) }))
    .sort((a, b) => a.finishTimeSec - b.finishTimeSec)
  if (!combos.length) return undefined
  if (!simulate) return { combo: combos[0]!, seconds: combos[0]!.finishTimeSec }

  const valueOf = (combo: ComboScore) => combo.finishTimeSec!
  const { ordered, simulatedSec } = orderBySimulatedTime(
    capWheelsetsPerFrame(combos, valueOf, 1),
    RECOMMEND_MAX_LIMIT + SIMULATED_ORDER_MARGIN,
    simulate
  )
  return confirmWheelPicks({
    page: ordered.slice(0, RECOMMEND_MAX_LIMIT),
    pool: combos,
    currentSec: row => simulatedSec.get(row)!,
    valueOf,
    simulate,
    alreadySimulated: simulatedSec
  })
    .map(pick => ({ combo: pick.row, seconds: pick.seconds }))
    .reduce((best, pick) => (pick.seconds < best.seconds ? pick : best))
}

export function compareWithGarage(input: BriefingComparisonInput): BriefingComparison {
  const { frames, wheelsets, assignedFrameId, ownedStages, ownedWheelKeys } = input
  const isOwned = (frame: ClassifiedBikeFrame) => frame.id.toString() in ownedStages

  const toSetup = ({ combo, seconds }: Timed): BriefingSetup => {
    const { frame, wheelset } = combo
    return {
      frameId: frame.id,
      frameName: frame.name,
      wheelsetName: frame.hasFixedWheels ? undefined : wheelset?.name,
      upgradeStage: frame.upgradeCurve ? frame.level : undefined,
      finishTimeSec: seconds,
      frameSource: frame.id === assignedFrameId ? 'supplied' : isOwned(frame) ? 'owned' : 'unowned',
      wheelSource: frame.hasFixedWheels ? 'built-in' : ownedWheelKeys.has(wheelset!.key) ? 'owned' : 'unowned'
    }
  }

  const garageFrames = assignedFrameId === undefined ? frames.filter(isOwned) : frames
  const overall = fastestSetup(input, frames, wheelsets)
  const owned = fastestSetup(input, garageFrames, wheelsets.filter(w => ownedWheelKeys.has(w.key)))
  // The Garage is a subset of the pool, so on a tie - or a setup the window
  // above missed - the Garage's setup is the baseline too.
  const best = owned && (!overall || owned.seconds <= overall.seconds) ? owned : overall

  let garage: BriefingGarage
  if (owned) {
    garage = { status: 'available', setup: toSetup(owned), gapSec: owned.seconds - best!.seconds, sameAsBest: owned === best }
  } else {
    const noFrames = assignedFrameId === undefined && Object.keys(ownedStages).length === 0
    const noWheels = ownedWheelKeys.size === 0
    const missing: ('frame' | 'wheels')[] = []
    if (noFrames) missing.push('frame')
    // Wheels are only missing where an eligible frame is waiting for them.
    if (noWheels && (noFrames || garageFrames.some(f => !f.hasFixedWheels))) missing.push('wheels')
    garage = Object.keys(ownedStages).length === 0 && noWheels
      ? { status: 'empty' }
      : missing.length ? { status: 'missing-parts', missing } : { status: 'no-eligible' }
  }

  return { best: best ? toSetup(best) : null, garage }
}
