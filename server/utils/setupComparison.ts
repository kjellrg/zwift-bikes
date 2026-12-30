import type { CompareFrameOption, CompareOptions, CompareResponse, CompareSetup, CompareSide, EquipmentSource } from '../../shared/types/compare'
import type { ClassifiedBikeFrame, ComboScore, RouteWithMeta, Wheelset } from '../../shared/types/catalog'
import { measuredEdges } from '../../shared/utils/courseElevation'
import { keySections } from '../../shared/utils/courseKeySections'
import { estimateFinishTimeSec } from '../../shared/utils/finishTime'
import { resolveDraft, simulateRoute, wheelKind } from '../../shared/utils/physics'
import { orderBySimulatedTime, SIMULATED_ORDER_MARGIN } from '../../shared/utils/physics/simulatedOrdering'
import { RouteSimulationStallError } from '../../shared/utils/physics/simulator'
import { RECOMMEND_MAX_LIMIT } from '../../shared/utils/recommendLimits'
import { rideForRoute } from '../../shared/utils/recommendRide'
import { isWheelsetCompatible, matchesSearch, rankCombos, searchCombos } from '../../shared/utils/scoring'
import { effortWindow, splitBoundaries, splitGaps } from '../../shared/utils/setupGap'
import { targetEfforts } from '../../shared/utils/targetEfforts'
import type { CompareRouteQuery } from './apiQuerySchemas'
import { fastestSetup } from './briefingComparison'
import { eligiblePool } from './eligibility'
import { orderByEstimate } from './estimateOrder'
import { rankingRequestFromQuery } from './rankRide'

const CHART_POINTS = 150
const ZOOM_POINTS = 60

interface Pair {
  frame: ClassifiedBikeFrame
  wheelset?: Wheelset
}

const setupId = ({ frame, wheelset }: Pair) => `${frame.id}:${frame.hasFixedWheels ? '' : wheelset!.key}`

/**
 * Answers one Setup comparison (see `CONTEXT.md`), under the Ranking's own
 * eligibility, Draft and timing. A rider who cannot finish makes the
 * simulator throw, as the Ranking does.
 */
export function compareSetups(route: RouteWithMeta, query: CompareRouteQuery, simulate: typeof simulateRoute = simulateRoute): CompareResponse {
  const ride = rideForRoute(route, query.laps, query.excludeTT, query.includeLeadIn)
  const { options, rider } = rankingRequestFromQuery(query)
  const { search } = options
  const { frames, ownedFrames, wheelsets, isHiddenHalo, filterFramesByOwnership, filterWheelsetsByOwnership } = eligiblePool(options, ride, search)
  const { weightKg, heightCm, powerW } = rider!
  const hasPairing = (frame: ClassifiedBikeFrame) => frame.hasFixedWheels
    ? matchesSearch(search, frame.name)
    : wheelsets.some(w => isWheelsetCompatible(frame, w) && matchesSearch(search, frame.name, w.name))

  const source = (frame: ClassifiedBikeFrame): EquipmentSource =>
    frame.id === options.frameId ? 'supplied' : frame.id.toString() in options.garage.frames ? 'owned' : 'unowned'

  // A pinned setup may name a Colourway the collapse folded away.
  const pinnable = ownedFrames.filter(f => !isHiddenHalo(f) && (!options.category || f.category === options.category))
  const resolve = (id: string): Pair | undefined => {
    const colon = id.indexOf(':')
    const frameId = Number(id.slice(0, colon))
    const wheelKey = id.slice(colon + 1)
    const frame = pinnable.find(f => f.id === frameId)
    if (colon < 0 || !frame) return undefined
    if (frame.hasFixedWheels) return wheelKey || !matchesSearch(search, frame.name) ? undefined : { frame }
    const wheelset = wheelsets.find(w => w.key === wheelKey)
    return wheelset && isWheelsetCompatible(frame, wheelset) && matchesSearch(search, frame.name, wheelset.name) ? { frame, wheelset } : undefined
  }
  // A link naming one setup is still a manual comparison, short of the other.
  const pinned = query.a !== undefined || query.b !== undefined
    ? { a: query.a === undefined ? undefined : resolve(query.a), b: query.b === undefined ? undefined : resolve(query.b) }
    : undefined

  const listed = [...new Set([...frames.filter(hasPairing), ...(pinned ? [pinned.a, pinned.b].flatMap(p => p?.frame ?? []) : [])])]
  const offered: CompareOptions = {
    frames: listed.map((frame): CompareFrameOption => ({
      frameId: frame.id,
      frameName: frame.name,
      category: frame.category,
      upgradeStage: frame.upgradeCurve ? frame.level : undefined,
      fixedWheels: Boolean(frame.hasFixedWheels),
      source: source(frame)
    })).sort((a, b) => a.frameName.localeCompare(b.frameName)),
    wheels: wheelsets.filter(w => listed.some(frame => matchesSearch(search, frame.name, w.name))).map(wheelset => ({
      key: wheelset.key,
      name: wheelset.name,
      crrClass: wheelset.crrClass,
      kind: wheelKind(wheelset),
      owned: options.garage.wheels.has(wheelset.key)
    })).sort((a, b) => a.name.localeCompare(b.name)),
    search,
    garageFallback: {
      frames: options.garage.ownedOnly && !filterFramesByOwnership,
      wheels: options.garage.ownedOnly && !filterWheelsetsByOwnership
    }
  }

  const target = targetEfforts(ride).find(t => t.id === query.target)
  if (!target || target.unavailable) return { status: 'problem', problem: 'target-unavailable', options: offered }

  const pool = rankCombos(ride.route, frames, wheelsets, frames.length * Math.max(1, wheelsets.length))
    .filter(({ frame, wheelset }) => matchesSearch(search, frame.name, wheelset?.name))
  if (pool.length < 2) return { status: 'problem', problem: 'too-few', options: offered }

  const invalid = pinned ? (['a', 'b'] as CompareSide[]).filter(side => !pinned[side]) : []
  if (invalid.length) return { status: 'problem', problem: 'invalid-setup', sides: invalid, options: offered }

  const { timeSplits } = ride.prepare(simulate, rider)
  const draft = resolveDraft(options.draft, ride.planGeometry(), rider!)
  const time = (pair: Pair, boundariesM: number[], stopAtM?: number) =>
    timeSplits!({ frame: pair.frame, wheelset: pair.wheelset, draft }, boundariesM, stopAtM)

  let a: Pair
  let b: Pair
  if (pinned) {
    a = pinned.a!
    b = pinned.b!
  } else {
    const estimate = (combo: ComboScore) => estimateFinishTimeSec(ride.route, combo.frame, combo.wheelset, weightKg, heightCm, powerW, ride.laps, draft.estimate)
    const estimated = orderByEstimate(pool, estimate)
    const finishSec = (combo: ComboScore) => time(combo, []).finishSec
    // A searched Ranking keeps every match, so its rank 1 is found without the one-wheel-per-frame cap.
    a = search
      ? orderBySimulatedTime(searchCombos(estimated, search), RECOMMEND_MAX_LIMIT + SIMULATED_ORDER_MARGIN, finishSec).ordered[0]!
      : fastestSetup(estimated, finishSec)!.combo
    const fastest = query.fastest === undefined ? undefined : resolve(query.fastest)
    if (!fastest || !frames.includes(fastest.frame)) {
      return {
        status: 'search',
        options: offered,
        search: {
          geometry: ride.planGeometry(),
          rider: rider!,
          draft: options.draft,
          search,
          fromM: target.fromM,
          toM: target.toM,
          frames: frames.filter(hasPairing),
          wheelsets,
          incumbent: setupId(a)
        }
      }
    }
    b = fastest
  }

  const totalM = ride.totals.distanceKm * 1000
  const highlighted = keySections(ride, measuredEdges(ride.route, ride.laps), totalM).flatMap(section => section.passes)
  const boundaries = splitBoundaries(totalM, [target, ...highlighted])
  const sampled = Array.from({ length: CHART_POINTS }, (_, i) => totalM * i / CHART_POINTS)
  // The chart zoomed on the effort needs finer points than the whole Ride's.
  const shown = effortWindow(target, totalM)
  const zoomed = Array.from({ length: ZOOM_POINTS + 1 }, (_, i) => shown.fromM + (shown.toM - shown.fromM) * i / ZOOM_POINTS)
  const positions = splitBoundaries(totalM, [...boundaries, ...sampled, ...zoomed].map(atM => ({ fromM: atM, toM: atM })))
  // `positions` merges points within a centimetre, so a boundary is looked up as its nearest.
  const indexOf = (atM: number) => positions.reduce((best, p, i) => (Math.abs(p - atM) < Math.abs(positions[best]! - atM) ? i : best), 0)

  const run = (pair: Pair, side: CompareSide) => {
    try {
      return time(pair, positions)
    } catch (err) {
      if (!(err instanceof RouteSimulationStallError)) throw err
      return side
    }
  }
  const timedA = run(a, 'a')
  const timedB = run(b, 'b')
  if (typeof timedA === 'string' || typeof timedB === 'string') {
    return { status: 'problem', problem: 'not-timeable', sides: [timedA, timedB].filter(t => typeof t === 'string'), options: offered }
  }

  const describe = (pair: Pair, timing: { finishSec: number, elapsedSec: number[] }): CompareSetup => ({
    id: setupId(pair),
    frameId: pair.frame.id,
    frameName: pair.frame.name,
    wheelsetName: pair.frame.hasFixedWheels ? undefined : pair.wheelset!.name,
    upgradeStage: pair.frame.upgradeCurve ? pair.frame.level : undefined,
    frameSource: source(pair.frame),
    wheelSource: pair.frame.hasFixedWheels ? 'built-in' : options.garage.wheels.has(pair.wheelset!.key) ? 'owned' : 'unowned',
    finishSec: timing.finishSec,
    targetSec: timing.elapsedSec[indexOf(target.toM)]! - timing.elapsedSec[indexOf(target.fromM)]!
  })
  const setupA = describe(a, timedA)
  const setupB = describe(b, timedB)
  const at = (elapsed: number[]) => boundaries.map(atM => elapsed[indexOf(atM)]!)

  return {
    status: 'ok',
    mode: pinned ? 'manual' : 'suggested',
    options: offered,
    a: setupA,
    b: setupB,
    targetGapSec: setupB.targetSec - setupA.targetSec,
    finishGapSec: setupB.finishSec - setupA.finishSec,
    rows: splitGaps(boundaries, at(timedA.elapsedSec), at(timedB.elapsedSec)),
    points: positions.map((atM, i) => ({ atM, gapSec: timedB.elapsedSec[i]! - timedA.elapsedSec[i]! }))
  }
}
