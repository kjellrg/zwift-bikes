import type { GarageComparison, GarageComparisonGarage, GarageComparisonSetup, GarageComparisonSplit } from '../../shared/types/garageComparison'
import type { ClassifiedBikeFrame, ComboScore, RouteWithMeta, Wheelset } from '../../shared/types/catalog'
import { getFrameById } from '../../shared/utils/catalog'
import { classifyBikeFrame } from '../../shared/utils/classifyBikeFrame'
import { confirmWheelPicks, orderBySimulatedTime, SIMULATED_ORDER_MARGIN } from '../../shared/utils/physics'
import { RouteSimulationStallError } from '../../shared/utils/physics/simulator'
import { RECOMMEND_MAX_LIMIT } from '../../shared/utils/recommendLimits'
import { capWheelsetsPerFrame, rankCombos } from '../../shared/utils/scoring'
import { orderByEstimate } from './estimateOrder'

export interface GarageComparisonInput {
  route: RouteWithMeta
  /** Every frame the Ride and the equipment filters allow, at the rider's stages, whoever owns it. */
  frames: ClassifiedBikeFrame[]
  /**
   * The baseline's frames where they are not `frames`: under "My garage only"
   * every one of them at the top Upgrade stage.
   */
  baselineFrames?: ClassifiedBikeFrame[]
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
 * The fastest setup of an estimate-ordered pool, found the way the Ranking
 * finds its rank 1 with one row per frame - same window, same wheel
 * confirmation - so the two agree, and every integration they share is run
 * once.
 */
export function fastestSetup(combos: ComboScore[], simulate: GarageComparisonInput['simulate']): Timed | undefined {
  if (!combos.length) return undefined
  if (!simulate) return { combo: combos[0]!, seconds: combos[0]!.finishTimeSec! }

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

// A Colourway is the same bike under another name.
const isSameFrame = (a: ClassifiedBikeFrame, b: ClassifiedBikeFrame) => a.id === b.id
  || Boolean(a.otherPaints?.includes(b.name) || b.otherPaints?.includes(a.name))

const wheelKeyOf = ({ frame, wheelset }: ComboScore) => (frame.hasFixedWheels ? undefined : wheelset!.key)

/** The same frame and wheels, at whatever Upgrade stage. */
const isSameEquipment = (a: ComboScore, b: ComboScore) => isSameFrame(a.frame, b.frame) && wheelKeyOf(a) === wheelKeyOf(b)

const isSameStage = (a: ClassifiedBikeFrame, b: ClassifiedBikeFrame) => !a.upgradeCurve || a.level === b.level

/**
 * The split of a positive gap (see `GarageComparisonSplit`). `pool` is an
 * estimate-ordered pool holding every wheel on the Garage's frame.
 */
function splitGap(input: GarageComparisonInput, pool: ComboScore[], best: Timed, owned: Timed): GarageComparisonSplit {
  const { frame } = owned.combo
  // On the same bike the best's wheels and stage are the ones to reach, and
  // reaching both is the best itself: there is no frame to change.
  const sameFrame = isSameFrame(frame, best.combo.frame)
  // A best setup with no stages gives nothing to upgrade towards.
  const stage = Math.max(frame.level, best.combo.frame.upgradeCurve ? best.combo.frame.level : 0)
  const upgrades = Boolean(frame.upgradeCurve) && stage > frame.level
  const time = (combo: ComboScore): Timed => ({ combo, seconds: (input.simulate ?? input.estimate)(combo) })

  const split: GarageComparisonSplit = { parts: [] }
  let reached = owned
  const step = (part: GarageComparisonSplit['parts'][number]['part'], next: Timed) => {
    split.parts.push({ part, sec: reached.seconds - next.seconds })
    reached = next
  }
  // A change that is no faster is not one to make, so it stays where it was.
  const faster = (next: Timed) => (next.seconds < reached.seconds ? next : reached)

  if (!frame.hasFixedWheels) {
    if (!sameFrame) {
      step('wheels', faster(fastestSetup(pool.filter(combo => combo.frame.id === frame.id), input.simulate)!))
    } else if (wheelKeyOf(owned.combo) !== wheelKeyOf(best.combo)) {
      step('wheels', faster(upgrades ? time({ ...best.combo, frame }) : best))
    }
  }

  if (upgrades) {
    // From the catalog's stage-0 entry: a classified frame is never reclassified.
    const next = sameFrame ? best : time({ ...reached.combo, frame: classifyBikeFrame(getFrameById(frame.id)!, stage) })
    // A stage can be slower than the one before it, on a flat course above all.
    if (next.seconds < reached.seconds) {
      step('upgrades', next)
      split.upgradeStage = stage
    }
  }

  if (!sameFrame) step('frame', best)
  // The same bike with its upgrade left out falls short of the best: all that
  // closes the gap is the wheels.
  else if (reached.combo !== best.combo) return { parts: [{ part: 'wheels', sec: owned.seconds - best.seconds }] }
  return split
}

export function compareWithGarage(input: GarageComparisonInput): GarageComparison {
  const { route, frames, baselineFrames, wheelsets, assignedFrameId, ownedStages, ownedWheelKeys, estimate, simulate } = input
  const isOwned = (frame: ClassifiedBikeFrame) => frame.id.toString() in ownedStages

  const toSetup = ({ combo, seconds }: Timed): GarageComparisonSetup => {
    const { frame, wheelset } = combo
    return {
      frameId: frame.id,
      frameName: frame.name,
      wheelsetName: frame.hasFixedWheels ? undefined : wheelset?.name,
      wheelKey: wheelKeyOf(combo),
      upgradeStage: frame.upgradeCurve ? frame.level : undefined,
      finishTimeSec: seconds,
      frameSource: frame.id === assignedFrameId ? 'supplied' : isOwned(frame) ? 'owned' : 'unowned',
      wheelSource: frame.hasFixedWheels ? 'built-in' : ownedWheelKeys.has(wheelset!.key) ? 'owned' : 'unowned'
    }
  }

  const garageFrames = assignedFrameId === undefined ? frames.filter(isOwned) : frames
  const ordered = (entries: ClassifiedBikeFrame[]) =>
    orderByEstimate(rankCombos(route, entries, wheelsets, entries.length * Math.max(1, wheelsets.length)), estimate)
  const pool = ordered(baselineFrames ?? frames)
  const garageFrameIds = new Set(garageFrames.map(frame => frame.id))
  const best = fastestSetup(pool, simulate)
  // A subset of the baseline's pool where their stages are the same, so
  // nothing is ranked or estimated twice.
  const garagePool = baselineFrames ? ordered(garageFrames) : pool.filter(({ frame }) => garageFrameIds.has(frame.id))
  const owned = fastestSetup(garagePool.filter(({ frame, wheelset }) =>
    frame.hasFixedWheels || ownedWheelKeys.has(wheelset!.key)), simulate)

  let garage: GarageComparisonGarage
  if (owned) {
    // The baseline stands on its own: a Garage setup its window missed shows
    // as a negative gap, which marks the result as inconsistent.
    const behindSec = owned.seconds - best!.seconds
    // The best's own equipment a stage short and no slower is the best held
    // too: a top stage can be the slower one.
    const sameAsBest = isSameEquipment(owned.combo, best!.combo)
      && (isSameStage(owned.combo.frame, best!.combo.frame) || behindSec <= 0)
    const gapSec = sameAsBest ? Math.max(0, behindSec) : behindSec
    let split: GarageComparisonSplit | undefined
    if (!sameAsBest && gapSec > 0) {
      try {
        split = splitGap(input, garagePool, best!, owned)
      } catch (err) {
        // A stall in one of the split's own timings costs only the split.
        if (!(err instanceof RouteSimulationStallError)) throw err
      }
    }
    garage = { status: 'available', setup: toSetup(owned), gapSec, sameAsBest, split }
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
