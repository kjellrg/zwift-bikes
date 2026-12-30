import type { ClassifiedBikeFrame, Wheelset } from '../../shared/types/catalog'
import type { RecommendRide } from '../../shared/types/recommendRide'
import { getFrames } from '../../shared/utils/catalog'
import { classifyBikeFrame, collapseColourways, PURCHASABLE_HALO_FRAMES } from '../../shared/utils/classifyBikeFrame'
import { getWheelsets } from '../../shared/utils/wheelsets'
import type { RankingOptions } from './rankRide'

export interface EligiblePool {
  /** Every legal frame, owned or not - what the Briefing comparison draws from. */
  eligibleFrames: ClassifiedBikeFrame[]
  eligibleWheelsets: Wheelset[]
  /** After the Garage, before the Colourway collapse. */
  ownedFrames: ClassifiedBikeFrame[]
  /** Also after the Colourway collapse; still includes the Halo and category a disclosure compares against. */
  allFrames: ClassifiedBikeFrame[]
  wheelsets: Wheelset[]
  ownedFrameNames: ReadonlySet<string>
  isHiddenHalo: (frame: { name: string }) => boolean
  /** What may be ranked: after the Halo and category filters. */
  frames: ClassifiedBikeFrame[]
  filterFramesByOwnership: boolean
  filterWheelsetsByOwnership: boolean
}

/**
 * The one statement of which equipment a Ride may be ranked on, shared by the
 * Ranking and the Setup comparison. `search` is the Directed search, which
 * lifts the Halo filter and the Colourway collapse; the comparison never has one.
 */
export function eligiblePool(
  options: RankingOptions,
  ride: Pick<RecommendRide, 'excludeTT'>,
  search?: string
): EligiblePool {
  const { frameId, category, verifiedOnly, includeHalo, wheelsForFrame, unownedUpgradeStage } = options
  const { ownedOnly, frames: ownedStages, wheels: ownedWheelKeys } = options.garage

  // "Only show my garage items" only makes sense once the rider has actually
  // added something of that kind - with no bikes (or no wheels) in the
  // garage yet, fall back to showing all of them instead of filtering down
  // to zero results.
  const filterFramesByOwnership = ownedOnly && Object.keys(ownedStages).length > 0
  const filterWheelsetsByOwnership = ownedOnly && ownedWheelKeys.size > 0

  // The rider's garage, by frame name - a Halo frame they added earns a row.
  const ownedFrameNames = new Set(getFrames().filter(f => f.id.toString() in ownedStages).map(f => f.name))

  // True when `frame` is a purchasable Halo bike the ranked pool should not
  // show. Bypassed while searching - a directed search must always be able to
  // find any real, valid combo, and `searchCombos` only sees combos ranked
  // from `frames`, so the bypass has to happen here, pre-rank. Also bypassed
  // by ownership: a rider who put a Halo bike in their garage wants it
  // ranked.
  const isHiddenHalo = (frame: { name: string }) => !includeHalo && !search
    && PURCHASABLE_HALO_FRAMES.has(frame.name) && !ownedFrameNames.has(frame.name)

  // Built WITHOUT the category and Halo filters, which are applied separately
  // below. Every other filter - the Assigned bike, ownership, verified, the
  // Colourway collapse - belongs to both the ranked results and the
  // `fastestOverall` comparison, so the two can only ever differ by those two
  // display filters.
  //
  // `excludeTT` must run in this first filter, before anything selects from
  // the pool - that same pool also feeds the `fastestOverall` disclosure,
  // which would otherwise advertise a TT bike that's illegal in the race.
  // `includeHalo` is the opposite: a DISPLAY preference, not a legality
  // filter - it must not shrink `allFrames`, because a hidden Halo winner
  // still has to surface in `fastestOverall`.
  let eligibleFrames = getFrames().filter(frame => frameId === undefined || frame.id === frameId).map((frame) => {
    const stage = ownedStages[frame.id.toString()] ?? unownedUpgradeStage
    return stage === 0 ? frame : classifyBikeFrame(frame, stage)
  })
  let eligibleWheelsets = getWheelsets()
  if (verifiedOnly) {
    eligibleFrames = eligibleFrames.filter(f => f.confidence === 'measured')
    eligibleWheelsets = eligibleWheelsets.filter(w => w.confidence === 'measured')
  }
  if (ride.excludeTT) eligibleFrames = eligibleFrames.filter(f => f.category !== 'tt')
  const ownedFrames = filterFramesByOwnership ? eligibleFrames.filter(f => f.id.toString() in ownedStages) : eligibleFrames
  const wheelsets = filterWheelsetsByOwnership ? eligibleWheelsets.filter(w => ownedWheelKeys.has(w.key)) : eligibleWheelsets
  // Never list the same bike twice: a bike's Colourways become one frame,
  // led by the name the rider owns, here - after the Garage and the stages,
  // before anything selects from the pool - so the wheel cap, the simulated
  // window, pagination and the Climb trade only ever see one frame per bike.
  // Lifted while searching, for the same reason `isHiddenHalo` above is:
  // tidiness is not a reason to answer "nothing matches" to someone who typed
  // a real bike's name. And for Wheel alternatives, whose pool is the one
  // frame a row opened - a searched row may be any of the names.
  const allFrames = !search && wheelsForFrame === undefined ? collapseColourways(ownedFrames, ownedStages) : ownedFrames
  const rankable = allFrames.filter(f => !isHiddenHalo(f))
  const frames = category ? rankable.filter(f => f.category === category) : rankable

  return {
    eligibleFrames, eligibleWheelsets, ownedFrames, allFrames, wheelsets, ownedFrameNames, isHiddenHalo, frames,
    filterFramesByOwnership, filterWheelsetsByOwnership
  }
}
