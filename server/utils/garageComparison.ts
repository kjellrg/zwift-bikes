import type { GarageComparison, GarageSide, GarageComparisonSetup, GarageComparisonSplit } from '../../shared/types/garageComparison'
import type { ClassifiedBikeFrame, ComboScore, RouteWithMeta, Wheelset } from '../../shared/types/catalog'
import { getFrameById } from '../../shared/utils/catalog'
import { classifyBikeFrame } from '../../shared/utils/classifyBikeFrame'
import { RouteSimulationStallError } from '../../shared/utils/physics/simulator'
import { rankCombos } from '../../shared/utils/scoring'
import { orderByEstimate } from './estimateOrder'
import { timedField } from './timedField'
import type { RideClock, TimedRow } from './timedField'

export interface GarageComparisonInput {
  route: RouteWithMeta
  /** Every frame the Ride and the equipment filters allow, at the rider's stages, whoever owns it. */
  frames: ClassifiedBikeFrame[]
  /**
   * The baseline's frames where they are not `frames`: under "My garage only"
   * every one of them at the top Upgrade stage.
   */
  baselineFrames?: ClassifiedBikeFrame[]
  /** The frames the Timed field is fitted over, where they are more than `frames`. */
  fitFrames?: ClassifiedBikeFrame[]
  wheelsets: Wheelset[]
  assignedFrameId?: number
  ownedStages: Readonly<Record<string, number>>
  ownedWheelKeys: ReadonlySet<string>
  estimate: (combo: ComboScore) => number
  /** Absent under the legacy model, where the estimate is the time. */
  clock?: RideClock
}

type Fastest = (keep: (combo: ComboScore) => boolean) => TimedRow | undefined

/**
 * The fastest setup of any part of `frames` on every wheel: by a Timed field,
 * or by the estimate where nothing is simulated.
 */
function fastestOf(input: GarageComparisonInput, frames: ClassifiedBikeFrame[], fitFrames = frames): Fastest {
  const { route, wheelsets, estimate, clock } = input
  const ranked = (entries: ClassifiedBikeFrame[]) =>
    rankCombos(route, entries, wheelsets, entries.length * Math.max(1, wheelsets.length))
  if (!clock) {
    const pool = orderByEstimate(ranked(frames), estimate)
    return (keep) => {
      const combo = pool.find(keep)
      return combo && { combo, seconds: combo.finishTimeSec }
    }
  }
  const field = timedField(clock, ranked(fitFrames), { everySetup: true })
  const ids = new Set(frames.map(frame => frame.id))
  return keep => field.only(combo => ids.has(combo.frame.id) && keep(combo)).fastest()
}

// A Colourway is the same bike under another name.
const isSameFrame = (a: ClassifiedBikeFrame, b: ClassifiedBikeFrame) => a.id === b.id
  || Boolean(a.otherPaints?.includes(b.name) || b.otherPaints?.includes(a.name))

const wheelKeyOf = ({ frame, wheelset }: ComboScore) => (frame.hasFixedWheels ? undefined : wheelset!.key)

/** The same frame and wheels, at whatever Upgrade stage. */
const isSameEquipment = (a: ComboScore, b: ComboScore) => isSameFrame(a.frame, b.frame) && wheelKeyOf(a) === wheelKeyOf(b)

const isSameStage = (a: ClassifiedBikeFrame, b: ClassifiedBikeFrame) => !a.upgradeCurve || a.level === b.level

/**
 * The split of a positive gap (see `GarageComparisonSplit`). `fastest` reaches
 * every wheel on the Garage's frame.
 */
function splitGap(input: GarageComparisonInput, fastest: Fastest, best: TimedRow, owned: TimedRow): GarageComparisonSplit {
  const { frame } = owned.combo
  // On the same bike the best's wheels and stage are the ones to reach, and
  // reaching both is the best itself: there is no frame to change.
  const sameFrame = isSameFrame(frame, best.combo.frame)
  // A best setup with no stages gives nothing to upgrade towards.
  const stage = Math.max(frame.level, best.combo.frame.upgradeCurve ? best.combo.frame.level : 0)
  const upgrades = Boolean(frame.upgradeCurve) && stage > frame.level
  const time = (combo: ComboScore): TimedRow => ({ combo, seconds: input.clock?.timingOf(combo).finishSec ?? input.estimate(combo) })

  const split: GarageComparisonSplit = { parts: [] }
  let reached = owned
  const step = (part: GarageComparisonSplit['parts'][number]['part'], next: TimedRow) => {
    split.parts.push({ part, sec: reached.seconds - next.seconds })
    reached = next
  }
  // A change that is no faster is not one to make, so it stays where it was.
  const faster = (next: TimedRow) => (next.seconds < reached.seconds ? next : reached)

  if (!frame.hasFixedWheels) {
    if (!sameFrame) {
      step('wheels', faster(fastest(combo => combo.frame.id === frame.id)!))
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
  const { frames, baselineFrames, fitFrames, assignedFrameId, ownedStages, ownedWheelKeys } = input
  const isOwned = (frame: ClassifiedBikeFrame) => frame.id.toString() in ownedStages

  const toSetup = ({ combo, seconds }: TimedRow): GarageComparisonSetup => {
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
  const garageFrameIds = new Set(garageFrames.map(frame => frame.id))
  // One field for both sides where their stages are the same.
  const baseline = fastestOf(input, baselineFrames ?? frames, baselineFrames ? undefined : fitFrames)
  const ofGarage = baselineFrames ? fastestOf(input, garageFrames) : baseline
  const fromGarage: Fastest = keep => ofGarage(combo => garageFrameIds.has(combo.frame.id) && keep(combo))
  // The Garage's first: the baseline's best counts every setup already timed,
  // so where the Garage is part of the baseline its gap cannot come out negative.
  const owned = fromGarage(({ frame, wheelset }) => frame.hasFixedWheels || ownedWheelKeys.has(wheelset!.key))
  const best = baseline(() => true)

  let garage: GarageSide
  if (owned) {
    // A top stage can be the slower one, so under "My garage only" the Garage
    // can beat the baseline; anywhere else a negative gap would be a fault.
    const behindSec = owned.seconds - best!.seconds
    // The best's own equipment a stage short and no slower is the best held
    // too: a top stage can be the slower one.
    const sameAsBest = isSameEquipment(owned.combo, best!.combo)
      && (isSameStage(owned.combo.frame, best!.combo.frame) || behindSec <= 0)
    const gapSec = sameAsBest ? Math.max(0, behindSec) : behindSec
    let split: GarageComparisonSplit | undefined
    if (!sameAsBest && gapSec > 0) {
      try {
        split = splitGap(input, fromGarage, best!, owned)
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
