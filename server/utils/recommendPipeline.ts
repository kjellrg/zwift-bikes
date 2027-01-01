import type { H3Event } from 'h3'
import type { GarageComparison } from '../../shared/types/garageComparison'
import type { BikeCategory, ComboScore } from '../../shared/types/catalog'
import type { ComboTiming, RecommendRide, SimulateComboOptions } from '../../shared/types/recommendRide'
import { capWheelsetsPerFrame, countWheelOptionsByFrame, rankCombos, searchCombos } from '../../shared/utils/scoring'
import { getFrameById } from '../../shared/utils/catalog'
import { classifyBikeFrame, collapseColourways, PURCHASABLE_HALO_FRAMES } from '../../shared/utils/classifyBikeFrame'
import { MAX_UPGRADE_STAGE } from '../../shared/utils/upgradeStage'
import { estimateFinishTimeSec, estimateSurfaceTimePenaltySec } from '../../shared/utils/finishTime'
import { comboPhysicsKey, confirmWheelPicks, equipmentPhysics, fastestWheelOfEachKind, FASTEST_OVERALL_ORDER_MARGIN, orderBySimulatedTime, RACE_DRAFT_SAVING, resolveDraft, simulateRoute, SIMULATED_ORDER_MARGIN, tttFrontPullPowerW, tttLastWheelPowerW, WHEEL_OPTIONS_ORDER_MARGIN, wheelKind } from '../../shared/utils/physics'
import type { RideDraft } from '../../shared/utils/physics'
import { RouteSimulationStallError } from '../../shared/utils/physics/simulator'
import type { CloseCount, ClimbTrade, WheelChoice } from '../../shared/types/rideNotes'
import { compareWithGarage } from './garageComparison'
import { eligiblePool } from './eligibility'
import { orderByEstimate } from './estimateOrder'
import { CLIMB_TRADE_GARAGE_SIMS, pickClimbTrade } from './climbTrade'
import type { PhysicsMode, RankingRequest } from './rankRide'
import { addTimingMeta, markPhase } from './timing'
import { upgradeFinishTimesSec } from './upgradeFinishTimes'

export type { RecommendRide, RidePhysics, SimulateComboOptions } from '../../shared/types/recommendRide'

/**
 * The one implementation of the recommend orchestration (issue #77), run by
 * the Ride ranking module `server/utils/rankRide.ts` for every caller - the
 * route and segment recommend endpoints are its HTTP adapter (issue #288).
 *
 * Ownership/verified/Halo filtering, ranking, the estimate re-rank,
 * search-vs-cap, the simulated-time re-ordering, pagination, the page's own
 * finish times, the wheel-pick confirmation, the upgrade curve, the
 * TTT/race solo disclosures and `fastestOverall` are all the same work
 * whether the ride is a whole route or one segment, and the ordering
 * between them is subtle enough that two copies drifted every time an
 * MCP-era change landed. What genuinely differs is described by
 * `RecommendRide` in shared/types/recommendRide.ts: which `RouteWithMeta` is ranked against, how the
 * ride's geometry is built, and how one combo is timed on it.
 */

/** How close to the fastest a frame finishes to be counted in the Close count. */
export const CLOSE_COUNT_WITHIN_SEC = 2
/**
 * How far past that limit a row below the page may be and still have its wheel
 * confirmed before it is counted out: its wheel is only the estimate's pick.
 *
 * This and `CLOSE_COUNT_TAIL` were measured 2027-01-01 against paging to the
 * end of 670 rankings (every route on the default filters; every segment on
 * those and on all categories with unverified and Halo equipment; 75 kg,
 * 175 cm, 225 W, sprints also at 600 W). Confirming nothing left 20 counts
 * given as exact that were short, by up to 5; half a second leaves 3, by 1 to 3
 * (Harrogate Circuit, 9 for 12), for 7% more simulations on a route. Two
 * seconds leaves none for 26% more, which a first page is not worth: a short
 * count is still true of the frames it counts.
 */
const CLOSE_COUNT_CONFIRM_SEC = 0.5
/**
 * How many rows at the end of the simulated window, in the estimate's order,
 * are looked at to tell whether frames past it may be within the limit too.
 * In the same measurement 9 and 22 left exact counts one or two short
 * (Breakaway Brae, unverified equipment) that 23 did not.
 */
const CLOSE_COUNT_TAIL = 23

/** The "a bike your filters are hiding is faster" disclosure. */
export interface FastestOverall {
  frameId: number
  frameName: string
  category: BikeCategory
  reason: 'category' | 'halo'
  wheelsetName?: string
  finishTimeSec: number
  /**
   * How much quicker than the page's rank 1, absent when there is no rank 1
   * to measure against - a ranking the same filters emptied, which is the
   * page that needs the disclosure most (issue #221).
   */
  deltaSec?: number
}

/** The "riding as a TTT saves X vs solo" disclosure. */
export interface TttDisclosure {
  riders: number
  riderPowerW: number
  frontPullPowerW: number
  lastWheelPowerW: number
  climbWkg?: number
  soloFinishTimeSec?: number
  tttSavedSec?: number
}

/** The "sitting in the bunch saves X vs solo" disclosure. */
export interface RaceDisclosure {
  savingPct: number
  riderPowerW: number
  soloFinishTimeSec?: number
  raceSavedSec?: number
}

export interface RecommendPipelineResult {
  /** The page, fully timed, sorted and annotated. */
  combos: ComboScore[]
  fastestOverall?: FastestOverall
  /** First page of an unsearched, simulated ranking whose rank 1 can change wheels. */
  wheelChoice?: WheelChoice
  /** Race drafting on a Ride with named climbs only - see `pickClimbTrade`. */
  climbTrade?: ClimbTrade
  /** First page of a request that asked for it, with a rider. */
  garageComparison?: GarageComparison
  /** First page of an unsearched, simulated ranking with one row per frame. */
  closeCount?: CloseCount
  pagination: { offset: number, limit: number, returned: number, hasMore: boolean }
  /**
   * `undefined` without a rider profile. Each endpoint spreads this and adds
   * the wording only it can write - a route's `geometry` provenance, and the
   * `summary`/`note` sentences that describe how its own ride was modeled.
   */
  physics?: {
    mode: PhysicsMode
    ttt?: TttDisclosure
    race?: RaceDisclosure
    rider: { weightKg: number, heightCm: number, powerW: number }
  }
}

/**
 * `event` is only where the phase timings and the timing meta go - absent
 * when the ranking answers no request of its own (see `markPhase`).
 */
export async function runRecommendPipeline(
  event: H3Event | undefined,
  request: RankingRequest,
  ride: RecommendRide
): Promise<RecommendPipelineResult> {
  const { route, laps } = ride

  // One ride integration is the unit of work these endpoints' latency is
  // made of, so the count goes out with the timing (see server/utils/timing.ts):
  // the `simulate` phase says how long, this says how many, and the two
  // together say whether a slow response was a long route or a deep candidate
  // pool. It moves with `SIMULATED_ORDER_MARGIN` and the disclosure blocks
  // below, not with the page size, which is exactly the thing that is easy to
  // change without noticing. Note a ride is free to spend more than one
  // integration per combo - the segment endpoint spends two - which is why
  // the counter wraps the simulator rather than counting `timeCombo` calls.
  let simCount = 0
  const countedSimulate: typeof simulateRoute = (options) => {
    simCount++
    return simulateRoute(options)
  }

  const { options } = request
  const {
    frameId, search: listSearch, category, includeHalo,
    maxWheelsetsPerFrame, wheelsForFrame, physics: physicsMode
  } = options
  const { offset, limit } = options.page
  const { frames: ownedStages, wheels: ownedWheelKeys } = options.garage
  // The Draft the rider chose (see `CONTEXT.md`), before it meets the ride.
  const setting = options.draft
  // A drill-down ignores the list's `search`: the rider is asking what else
  // fits THIS bike, and a term that matched the frame's own name would
  // otherwise cut the wheel list down to the wheels that happen to share it.
  const search = wheelsForFrame === undefined ? listSearch : undefined
  // The rider arrives complete or not at all (the query schema refuses a
  // partial profile). The zero fallbacks are never read: every consumer below
  // is gated on `hasRiderProfile`, exactly as the old code's NaN values were.
  const hasRiderProfile = request.rider !== undefined
  const weightKg = request.rider?.weightKg ?? 0
  const heightCm = request.rider?.heightCm ?? 0
  const powerW = request.rider?.powerW ?? 0

  const {
    eligibleFrames, eligibleWheelsets, allFrames, wheelsets, ownedFrameNames, isHiddenHalo, frames
  } = eligiblePool(options, ride, search)
  // The wheel-options drill-down: same request, same filters, same rider -
  // only the frame pool narrows, to the one frame whose card was opened.
  // Answering it here rather than from a second endpoint is what keeps the
  // times in the list and the time on the card coming out of one pipeline;
  // two pipelines over the same numbers is exactly how a drawer ends up
  // disagreeing with the row that opened it.
  const pool = wheelsForFrame === undefined ? frames : frames.filter(f => f.id === wheelsForFrame)
  // Includes this instance's lazy catalog init on a cold start - frame
  // classification and the route surface data both load on first touch.
  await markPhase(event, 'pool')

  // `rankCombos` scores every frame x wheelset pair internally regardless of
  // the `limit` passed in - it only truncates the *returned* array at the
  // end - so there's no computational reason to restrict it up front. Always
  // fetch the full candidate pool so both the search filter below and the
  // ranking step that follows see every candidate, not an arbitrary slice.
  const rankedCombos = rankCombos(route, pool, wheelsets, pool.length * wheelsets.length)
  await markPhase(event, 'rank')

  // Once we know the rider's weight/power, `estimateFinishTimeSec` (cheap -
  // a ~40-iteration bisection, no per-meter simulation) is a far more
  // faithful ranking signal than `rankCombos`'s abstract 0-100 `score`.
  // `score` deliberately zeroes out aero/climb credit in proportion to a
  // route's off-road percentage, modeling the real Zwift fact that rolling
  // resistance on cobbles/gravel is purely a wheel-Crr-class effect (see
  // `scoring.ts`'s `OFFROAD_FRAME_WEIGHT` comment). But `estimateFinishTimeSec`
  // correctly keeps rewarding a low-CdA/light combo's aero and climb
  // advantage on those same routes, since aero drag and gravity don't stop
  // applying just because the surface is rough - Crr is an ADDITIONAL
  // resistance term, not a replacement for them. That mismatch let a combo
  // that's genuinely faster (by the same physics `estimateFinishTimeSec`
  // itself uses) rank outside `score`'s idea of "the best candidates" and
  // never get a finish time computed at all - hiding it from both the
  // results list and `search`, e.g. an aero/climb-strong road frame losing
  // to a merely score-tied one on a heavily cobbled route. Re-ranking the
  // FULL pool by the cheap estimate up front - before search/pagination -
  // fixes that at the source instead of only patching what a page happens
  // to already contain.
  const rider = { weightKg, heightCm, powerW }
  // The ride builds its own geometry, and hands back the one function that
  // knows how to time a combo on it - one integration for a route, a warmed
  // start after its warm-up for a segment.
  const { timeCombo } = ride.prepare(countedSimulate, hasRiderProfile && physicsMode !== 'legacy' ? rider : undefined)
  // Everything timed on this ride is timed under one draft, resolved ONCE on
  // the ride's own geometry and shared by every combo - a per-combo draft
  // would poison `orderBySimulatedTime`'s physics-keyed dedupe cache (see
  // `resolveDraft`). Resolved whenever there is a rider, legacy mode included:
  // the estimate's two-phase climb split reads the plan there without running
  // the simulator, and `prepare` gets no rider in legacy mode, which is why
  // the draft is the pipeline's to resolve rather than the ride's.
  const draft = hasRiderProfile ? resolveDraft(setting, ride.planGeometry(), rider) : undefined
  // `timeCombo` exists only when `prepare` was given the rider, so a draft
  // always accompanies it. Folding the two lets every timing below say only which
  // draft it rides under - the request's, or that draft's own `solo`.
  //
  // Every timing under the request's own draft keeps its Climb times, by
  // physics key - the same key `orderBySimulatedTime` dedupes by, so a
  // setup with the same physics that it never simulated still finds them - and the Climb trade
  // below reads them out of the very simulations that timed the rows rather
  // than timing anything again.
  const timings = new Map<string, ComboTiming>()
  const timeSec = timeCombo && draft
    ? (combo: Pick<SimulateComboOptions, 'frame' | 'wheelset'>, under: RideDraft = draft) => {
        const timing = timeCombo({ frame: combo.frame, wheelset: combo.wheelset, draft: under })
        if (under === draft) timings.set(comboPhysicsKey(combo), timing)
        return timing.finishSec
      }
    : undefined
  const isTimed = (combo: Pick<SimulateComboOptions, 'frame' | 'wheelset'>) => timings.has(comboPhysicsKey(combo))
  // A combo's timing under the request's draft, timed now only if nothing
  // with its physics was timed yet.
  const timingOf = (combo: Pick<SimulateComboOptions, 'frame' | 'wheelset'>): ComboTiming => {
    const known = timings.get(comboPhysicsKey(combo))
    if (known) return known
    timeSec!(combo)
    return timings.get(comboPhysicsKey(combo))!
  }
  await markPhase(event, 'geometry')

  const estimateSec = (combo: ComboScore) => estimateFinishTimeSec(route, combo.frame, combo.wheelset, weightKg, heightCm, powerW, laps, draft?.estimate)
  let orderedCombos = rankedCombos
  if (hasRiderProfile) orderedCombos = orderByEstimate(rankedCombos, estimateSec)
  await markPhase(event, 'estimate')

  // `capWheelsetsPerFrame` must never run before `search` gets to look at
  // the full pool - see its doc comment - so it's skipped entirely while
  // searching, in favor of showing every real match, ordered frame-name
  // matches first (see `searchCombos`).
  const rankValue = (combo: ComboScore): number => (hasRiderProfile ? combo.finishTimeSec! : combo.score)
  // How deep the simulator re-orders the pool below. The pool behind a
  // frame's Wheel alternatives is one frame against every wheel that fits
  // it, so it reaches the simulator very nearly in order - see the two
  // margins.
  const simulatedWindow = offset + limit + (wheelsForFrame === undefined ? SIMULATED_ORDER_MARGIN : WHEEL_OPTIONS_ORDER_MARGIN)
  let filteredRankedCombos = search
    ? searchCombos(orderedCombos, search)
    // For Wheel alternatives the per-frame cap becomes the simulated window -
    // never the page, which would leave the window nothing past the page to
    // find (#261). It is still `capWheelsetsPerFrame` that runs, because
    // collapsing wheelsets that produce an identical time - colourways of one
    // physical wheel - is exactly as right in the wheel list as it is in the
    // ranking.
    : capWheelsetsPerFrame(orderedCombos, rankValue, wheelsForFrame === undefined ? maxWheelsetsPerFrame : simulatedWindow)
  await markPhase(event, 'filter')

  // The cheap estimate got the pool into roughly the right order, but it is
  // NOT the signal these endpoints display: in `dynamic` mode every time a
  // rider sees comes from the simulator, and the two models disagree about
  // more than a constant offset (see `orderBySimulatedTime`). Paginating the
  // estimate's order while displaying simulated times let a combo the
  // simulator ranks 2nd sit on page two, turning up under "Show more matches"
  // faster than bikes listed above it. So the window a rider can actually
  // reach is re-ordered by real simulated time before it is paginated - and
  // the page's own simulations come out of that same pass. `compare` mode
  // keeps the estimate's ordering, since showing where the two models differ
  // is its whole purpose.
  const simulatedSec = new Map<typeof orderedCombos[number], number>()
  // Read before the window is re-ordered - see `CLOSE_COUNT_TAIL`.
  const windowTail = filteredRankedCombos.slice(Math.max(0, simulatedWindow - CLOSE_COUNT_TAIL), simulatedWindow)
  if (timeSec && physicsMode === 'dynamic') {
    const ordering = orderBySimulatedTime(filteredRankedCombos, simulatedWindow, combo => timeSec(combo))
    filteredRankedCombos = ordering.ordered
    for (const [combo, seconds] of ordering.simulatedSec) simulatedSec.set(combo, seconds)
  }
  await markPhase(event, 'simulate')

  const pageCombos = filteredRankedCombos.slice(offset, offset + limit)

  // Wheel alternatives always include the frame's fastest disc and fastest
  // regular wheels (see `CONTEXT.md`), found the way the Wheel close call
  // finds them, so any wheel that sentence names is on the row it opens. A
  // kind missing from the first page takes the place of the slowest row that
  // is not itself a kind's fastest; the fastest row - the one the Equipment
  // drawer draws its curve for - is never the one given up.
  if (timeSec && physicsMode === 'dynamic' && wheelsForFrame !== undefined && offset === 0 && pageCombos.length > 1) {
    const fastestOfKind = [...fastestWheelOfEachKind({
      pool: orderedCombos,
      frameId: wheelsForFrame,
      valueOf: rankValue,
      simulate: combo => timeSec(combo),
      alreadySimulated: simulatedSec
    }).values()]
    const isKindFastest = (combo: ComboScore) => fastestOfKind.some(fastest => fastest.combo === combo)
    for (const { combo, seconds } of fastestOfKind) {
      if (pageCombos.includes(combo)) continue
      const replaceable = pageCombos.findLastIndex(row => !isKindFastest(row))
      if (replaceable < 1) continue
      simulatedSec.set(combo, seconds)
      pageCombos[replaceable] = combo
    }
  }

  if (hasRiderProfile) {
    for (const combo of pageCombos) {
      // Already computed in the full-pool ranking pass above - reuse it
      // instead of recalculating the same closed-form estimate twice.
      const legacyFinishTimeSec = combo.finishTimeSec!
      combo.surfaceTimePenaltySec = estimateSurfaceTimePenaltySec(route, combo.frame, combo.wheelset, weightKg, heightCm, powerW, laps)
      if (physicsMode === 'legacy' || !timeSec) {
        combo.finishTimeSec = legacyFinishTimeSec
      } else {
        combo.finishTimeSec = simulatedSec.get(combo) ?? timeSec(combo)
        if (physicsMode === 'compare') (combo as typeof combo & { legacyFinishTimeSec?: number }).legacyFinishTimeSec = legacyFinishTimeSec
      }
    }
  }

  // The wheel representing a frame on a one-row-per-frame page was chosen by
  // `capWheelsetsPerFrame` from the ESTIMATE's order, before anything was
  // simulated - and the estimate names the frame's fastest wheel only about
  // 70% of the time (see `WHEEL_PICK_CONFIRM_DEPTH` for the measurement). So
  // the rows that are actually displayed get that choice checked against the
  // simulator, which is the model these endpoints' times come from: without it
  // a card can name a slower wheel than the `wheelsForFrame` list it opens
  // ranks first, and the page contradicts itself.
  //
  // Confined to `maxWheelsetsPerFrame=1` because that is the only shape where
  // a frame HAS a single representative - at a wider cap the swap could
  // collide with a sibling row of the same frame. Skipped while searching too:
  // a search lists individual wheel matches, so swapping a row's wheel could
  // silently replace the very match that was typed.
  if (hasRiderProfile && timeSec && physicsMode === 'dynamic' && !search
    && wheelsForFrame === undefined && maxWheelsetsPerFrame === 1) {
    const picks = confirmWheelPicks({
      page: pageCombos,
      pool: orderedCombos,
      currentSec: row => row.finishTimeSec!,
      valueOf: rankValue,
      simulate: candidate => timeSec(candidate),
      alreadySimulated: simulatedSec
    })
    for (const [index, pick] of picks.entries()) {
      if (pick.row === pageCombos[index]) continue
      pick.row.finishTimeSec = pick.seconds
      pick.row.surfaceTimePenaltySec = estimateSurfaceTimePenaltySec(route, pick.row.frame, pick.row.wheelset, weightKg, heightCm, powerW, laps)
      pageCombos[index] = pick.row
    }
  }

  if (hasRiderProfile) {
    if (physicsMode === 'compare') pageCombos.sort((a, b) => ((a as typeof a & { legacyFinishTimeSec?: number }).legacyFinishTimeSec ?? Infinity) - ((b as typeof b & { legacyFinishTimeSec?: number }).legacyFinishTimeSec ?? Infinity))
    else pageCombos.sort((a, b) => (a.finishTimeSec ?? Infinity) - (b.finishTimeSec ?? Infinity))
  }
  // How many wheels each listed frame could still offer, counted over the FULL
  // ranked pool rather than this page - it is the wheels that did not make the
  // page that the card's disclosure exists to reach. Counted on the same value
  // the cap dedupes by, so it counts real answers rather than colourways; the
  // drill-down then returns the best `limit` of them, and the card says so
  // rather than promising 62 rows and showing six. Omitted from a drill-down's
  // own response: those rows are the answer, not another question.
  if (wheelsForFrame === undefined) {
    const wheelOptionsByFrame = countWheelOptionsByFrame(orderedCombos, rankValue)
    for (const combo of pageCombos) combo.wheelOptions = wheelOptionsByFrame.get(combo.frame.id) ?? 1
  }
  await markPhase(event, 'page')

  // "What upgrading does on THIS ride": five more integrations of the same
  // ride (the sixth stage is the time already computed above), for the one
  // combo the bike drawer is about to show. Confined to the drill-down
  // because that is the request the drawer makes and the frame it makes it
  // for - doing it per listed combo would be nine times this cost for eight
  // curves nobody opened. Same rider, laps, draft and wheels as everything
  // else in this response, so the curve and the time it is drawn beside come
  // out of one pipeline.
  if (hasRiderProfile && timeSec && physicsMode === 'dynamic' && wheelsForFrame !== undefined && offset === 0) {
    const drawerCombo = pageCombos[0]
    if (drawerCombo) {
      drawerCombo.upgradeFinishTimesSec = upgradeFinishTimesSec(drawerCombo, staged => timeSec({ frame: staged, wheelset: drawerCombo.wheelset }))
    }
  }

  // "Riding as a TTT saves X vs solo": ONE extra timing per request (top
  // combo, first page, dynamic mode only) of the same ride under the draft's
  // own `solo` - the same rider at the same power and the same pacing plan,
  // with nothing but the draft removed - so the gap is exactly what the
  // paceline is worth. `draft` stands in for `hasRiderProfile` here: it is
  // resolved exactly when there is a rider.
  let ttt: TttDisclosure | undefined
  if (draft && setting.mode === 'ttt') {
    const topCombo = pageCombos[0]
    let soloFinishTimeSec: number | undefined
    let tttSavedSec: number | undefined
    if (timeSec && physicsMode === 'dynamic' && offset === 0 && wheelsForFrame === undefined && topCombo && typeof topCombo.finishTimeSec === 'number') {
      soloFinishTimeSec = timeSec(topCombo, draft.solo)
      tttSavedSec = soloFinishTimeSec - topCombo.finishTimeSec
    }
    ttt = {
      riders: setting.riders,
      riderPowerW: Math.round(rider.powerW),
      frontPullPowerW: Math.round(tttFrontPullPowerW(rider.powerW, setting.riders)),
      lastWheelPowerW: Math.round(tttLastWheelPowerW(rider.powerW, setting.riders)),
      climbWkg: setting.climbWkg,
      soloFinishTimeSec,
      tttSavedSec
    }
  }
  // "Sitting in the bunch saves X vs solo": the same one-extra-timing trick
  // as the TTT block above. Race mode has no pacing plan, so its `solo` is a
  // plain solo and the two rides differ by nothing but the draft.
  let race: RaceDisclosure | undefined
  if (draft && setting.mode === 'race') {
    const topCombo = pageCombos[0]
    let soloFinishTimeSec: number | undefined
    let raceSavedSec: number | undefined
    if (timeSec && physicsMode === 'dynamic' && offset === 0 && wheelsForFrame === undefined && topCombo && typeof topCombo.finishTimeSec === 'number') {
      soloFinishTimeSec = timeSec(topCombo, draft.solo)
      raceSavedSec = soloFinishTimeSec - topCombo.finishTimeSec
    }
    race = {
      savingPct: Math.round(RACE_DRAFT_SAVING * 100),
      riderPowerW: Math.round(rider.powerW),
      soloFinishTimeSec,
      raceSavedSec
    }
  }
  // What the Recommendation's rank 1 is weighed against, for the two lines
  // that tell a racer what the Ranking assumes away (issues #258, #261).
  // First page of an unsearched, simulated ranking only - the one render
  // that shows either line.
  const rank1 = pageCombos[0]
  const answersRank1 = Boolean(timeSec && physicsMode === 'dynamic' && offset === 0 && !search && wheelsForFrame === undefined
    && rank1 && typeof rank1.finishTimeSec === 'number')

  // The Wheel close call: rank 1's own wheels against the fastest of the
  // other kind on its frame, found the way the frame's Wheel alternatives
  // find it (0 to 2 more integrations). Left out when the other wheels are
  // quicker - rank 1's pick was confirmed only as deep as
  // `WHEEL_PICK_CONFIRM_DEPTH`, and a sentence calling a faster wheel the
  // slower one would contradict the row it sits beside.
  let wheelChoice: WheelChoice | undefined
  let otherKindOnRank1: ComboScore | undefined
  if (answersRank1 && rank1!.wheelset && !rank1!.frame.hasFixedWheels) {
    const own = rank1!.wheelset
    const ownKind = wheelKind(own)
    const other = fastestWheelOfEachKind({
      pool: orderedCombos,
      frameId: rank1!.frame.id,
      valueOf: rankValue,
      simulate: combo => timingOf(combo).finishSec,
      alreadySimulated: simulatedSec
    }).get(ownKind === 'disc' ? 'regular' : 'disc')
    if (other?.combo.wheelset) {
      const gapSec = other.seconds - rank1!.finishTimeSec!
      const massDeltaKg = equipmentPhysics(rank1!.frame, own).bikeMassKg - equipmentPhysics(rank1!.frame, other.combo.wheelset).bikeMassKg
      // Only the lighter kind can be what gets rank 1's own frame over a climb sooner.
      if (massDeltaKg > 0) otherKindOnRank1 = other.combo
      if (gapSec >= 0) {
        wheelChoice = {
          own: { wheelsetName: own.name, kind: ownKind },
          other: { wheelsetName: other.combo.wheelset.name, kind: wheelKind(other.combo.wheelset) },
          gapSec,
          massDeltaKg
        }
      }
    }
  }

  // The Climb trade, under race drafting only: solo and Race of Truth have no
  // bunch to lose, and TTT paces its climbs with the TTT plan. Every setup is
  // measured against rank 1. The candidates are the rider's Garage frames
  // when it holds any - the dilemma is real between bikes a rider owns - and
  // otherwise the first page's rows, plus, either way, rank 1's own frame on
  // the other kind of wheel when that kind is the lighter one. A Garage frame the ranking never simulated is
  // timed once, for at most `CLIMB_TRADE_GARAGE_SIMS` of them.
  let climbTrade: ClimbTrade | undefined
  if (answersRank1 && setting.mode === 'race' && ride.climbs.length > 0) {
    const garageFrameIds = new Set(Object.keys(ownedStages).map(Number))
    const candidates: ComboScore[] = []
    if (garageFrameIds.size > 0) {
      const seenFrames = new Set<number>()
      let extraSims = 0
      // The page's rows first: their wheels were confirmed by the simulator.
      for (const combo of [...pageCombos, ...filteredRankedCombos]) {
        if (!garageFrameIds.has(combo.frame.id) || seenFrames.has(combo.frame.id)) continue
        seenFrames.add(combo.frame.id)
        if (!isTimed(combo)) {
          if (extraSims >= CLIMB_TRADE_GARAGE_SIMS) continue
          extraSims++
        }
        candidates.push(combo)
      }
    } else {
      candidates.push(...pageCombos)
    }
    if (otherKindOnRank1) candidates.push(otherKindOnRank1)
    const rank1Setup = { frameId: rank1!.frame.id, wheelKey: rank1!.frame.hasFixedWheels ? undefined : rank1!.wheelset?.key }
    climbTrade = pickClimbTrade(ride.climbs, { ...timingOf(rank1!), ...rank1Setup }, candidates
      .filter(combo => combo !== rank1)
      .map(combo => ({
        frameName: combo.frame.name,
        wheelsetName: combo.wheelset?.name,
        sameFrame: combo.frame.id === rank1!.frame.id,
        frameId: combo.frame.id,
        wheelKey: combo.frame.hasFixedWheels ? undefined : combo.wheelset?.key,
        timing: timingOf(combo)
      })))
  }

  // "A bike your filters are hiding is faster": the fastest combo once the
  // category and Halo filters are lifted. The rider-facing pages default to
  // `standard` (TT frames win outright on most routes but are restricted in a
  // lot of events) and to hiding the purchasable Halo bikes (issue #112), and
  // this is what keeps those defaults honest - the genuinely quickest bike is
  // never silently hidden, just moved one click away. It is returned from the
  // endpoint rather than fetched separately by the client so it lands in the
  // server-rendered HTML, where crawlers and a first paint both see it.
  //
  // Only the frames the ranked pool can't show are ranked here - everything
  // outside the current category plus anything Halo-hidden (which can be
  // IN-category: the R4000 is `standard`). If the overall winner were
  // showable there would be nothing to disclose, so the two formulations give
  // the same answer and this one ranks a strictly smaller pool. `reason`
  // records which filter hid the winner, so the UI can offer the right way
  // to reveal it.
  //
  // Gated to the first page of an unsearched request with a rider profile -
  // the only render that shows the line - because it costs a second ranking
  // pass and its own simulation window (see `SIMULATED_ORDER_MARGIN`). NOT
  // gated on the page having a rank 1: a category or Halo filter that leaves
  // nothing to rank is the case where the rider is told least and needs the
  // reveal most, and there the second pass is the only ranking work done.
  let fastestOverall: FastestOverall | undefined
  const pageTopSec = typeof pageCombos[0]?.finishTimeSec === 'number' ? pageCombos[0].finishTimeSec : undefined
  if ((category || !includeHalo) && hasRiderProfile && offset === 0 && !search && wheelsForFrame === undefined) {
    const hiddenFrames = allFrames.filter(f => (category && f.category !== category) || isHiddenHalo(f))
    if (hiddenFrames.length) {
      let candidates = orderByEstimate(rankCombos(route, hiddenFrames, wheelsets, hiddenFrames.length * wheelsets.length), estimateSec)
      let overallTopSec = candidates[0]?.finishTimeSec
      // Same estimate-then-simulate discipline as the main path: the estimate
      // gets the pool roughly ordered, but the number displayed next to the
      // page's own simulated times has to come from the simulator too, or the
      // gap would be comparing two different models. It goes through the same
      // `timeCombo` the ranked results use, so the two times are directly
      // comparable.
      if (timeSec && physicsMode === 'dynamic') {
        const ordering = orderBySimulatedTime(
          candidates,
          1 + FASTEST_OVERALL_ORDER_MARGIN,
          combo => timeSec(combo)
        )
        candidates = ordering.ordered
        overallTopSec = candidates[0] ? ordering.simulatedSec.get(candidates[0]) : undefined
      }
      const overallTop = candidates[0]
      // With a rank 1 on the page, only a winner that actually beats it is
      // worth disclosing; with none, any hidden bike answers the question the
      // empty page cannot.
      if (overallTop && typeof overallTopSec === 'number' && (pageTopSec === undefined || overallTopSec < pageTopSec)) {
        fastestOverall = {
          frameId: overallTop.frame.id,
          frameName: overallTop.frame.name,
          category: overallTop.frame.category,
          // A frame that is both out-of-category AND Halo-hidden reports
          // `halo`: switching to "All categories" alone would still not
          // reveal it, while including Halo bikes at least discloses the
          // remaining category gap on the refetch.
          reason: isHiddenHalo(overallTop.frame) ? 'halo' as const : 'category' as const,
          wheelsetName: overallTop.wheelset?.name,
          finishTimeSec: overallTopSec,
          deltaSec: pageTopSec === undefined ? undefined : pageTopSec - overallTopSec
        }
      }
    }
  }

  // The Garage comparison (see `CONTEXT.md`), only when asked for. It reads
  // none of the Ranking's search or page. Under "My garage only" the Ranking
  // on screen is the Garage's own, so the baseline is what there is to gain:
  // every eligible frame at the top stage.
  let garageComparison: GarageComparison | undefined
  if (options.compareGarage && hasRiderProfile && offset === 0 && wheelsForFrame === undefined) {
    try {
      const compared = (entries: typeof eligibleFrames) => collapseColourways(entries, ownedStages).filter(f =>
        (!category || f.category === category)
        && (includeHalo || !PURCHASABLE_HALO_FRAMES.has(f.name) || ownedFrameNames.has(f.name)))
      garageComparison = compareWithGarage({
        route,
        frames: compared(eligibleFrames),
        baselineFrames: options.garage.ownedOnly
          ? compared(eligibleFrames.map(f => classifyBikeFrame(getFrameById(f.id)!, MAX_UPGRADE_STAGE)))
          : undefined,
        wheelsets: eligibleWheelsets,
        assignedFrameId: frameId,
        ownedStages,
        ownedWheelKeys,
        estimate: estimateSec,
        simulate: timeSec && (combo => timingOf(combo).finishSec)
      })
    } catch (err) {
      // A Garage setup the rider cannot get up the climb must not cost them
      // the Ranking they would have had without asking.
      if (!(err instanceof RouteSimulationStallError)) throw err
    }
  }

  // The Close count: how many frames finish within a couple of seconds of the
  // page's fastest. Counted last, so that its few extra simulations are seen
  // by nothing above. Rows below the page keep the time the ordering gave
  // them: the count moves no row and changes no time.
  let closeCount: CloseCount | undefined
  if (answersRank1 && limit > 1 && maxWheelsetsPerFrame === 1) {
    const fastestSec = rank1!.finishTimeSec!
    // Rounded to hundredths as a row's gap is, so a row reading +2.00 s is in.
    const isWithin = (seconds: number, limitSec = CLOSE_COUNT_WITHIN_SEC) =>
      Math.round((seconds - fastestSec) * 100) <= limitSec * 100
    const below = filteredRankedCombos.slice(limit, simulatedWindow)
    const justOutside = below.filter(combo => !isWithin(simulatedSec.get(combo)!)
      && isWithin(simulatedSec.get(combo)!, CLOSE_COUNT_WITHIN_SEC + CLOSE_COUNT_CONFIRM_SEC))
    try {
      const confirmed = confirmWheelPicks({
        page: justOutside,
        pool: orderedCombos,
        currentSec: row => simulatedSec.get(row)!,
        valueOf: rankValue,
        simulate: candidate => timeSec!(candidate),
        alreadySimulated: simulatedSec
      })
      const timed = [
        ...pageCombos.map(combo => ({ combo, seconds: combo.finishTimeSec! })),
        ...below.filter(combo => !justOutside.includes(combo)).map(combo => ({ combo, seconds: simulatedSec.get(combo)! })),
        ...confirmed.map(pick => ({ combo: pick.row, seconds: pick.seconds }))
      ]
      // One row is one frame here, whichever wheels it was confirmed on.
      const within = new Set(timed.filter(row => isWithin(row.seconds)).map(row => row.combo.frame.id))
      closeCount = {
        withinSec: CLOSE_COUNT_WITHIN_SEC,
        frames: within.size,
        more: filteredRankedCombos.length > simulatedWindow && windowTail.some(combo => within.has(combo.frame.id))
      }
    } catch (err) {
      // Wheels the rider cannot get up the climb on must not cost them the
      // Ranking: it is only the count that goes.
      if (!(err instanceof RouteSimulationStallError)) throw err
    }
  }

  await markPhase(event, 'extras')
  // What the phases above cost is only half the story - these are the inputs
  // that predict it. Ride distance is what `simulate` scales with; `sims` is
  // how many times that distance was integrated.
  addTimingMeta(event, {
    ...ride.timingMeta,
    physics: physicsMode,
    draft: setting.mode,
    category,
    profile: hasRiderProfile,
    combos: rankedCombos.length,
    sims: simCount,
    offset,
    searching: Boolean(search),
    wheelDrillDown: wheelsForFrame !== undefined
  })

  return {
    combos: pageCombos,
    fastestOverall,
    wheelChoice,
    climbTrade,
    garageComparison,
    closeCount,
    physics: hasRiderProfile
      ? { mode: physicsMode, ttt, race, rider: { weightKg, heightCm, powerW: Math.round(powerW) } }
      : undefined,
    pagination: {
      offset,
      limit,
      returned: pageCombos.length,
      hasMore: filteredRankedCombos.length > offset + pageCombos.length
    }
  }
}

/**
 * The three draft sentences both endpoints append to their `summary`/`note`.
 * Word-for-word identical between them apart from `effortNoun`, which names
 * what the rider's average power is an average FOR - "the race" on a whole
 * route, "the effort" on a single segment.
 */
export function draftNotes(
  physics: RecommendPipelineResult['physics'],
  effortNoun: string
): { tttNote: string, raceNote: string, draftSummary: string } {
  const ttt = physics?.ttt
  const race = physics?.race

  const tttNote = ttt
    ? ` TTT draft mode: your ${ttt.riderPowerW} W is your OWN average across a full rotation of ${ttt.riders} riders - you hold about ${ttt.frontPullPowerW} W while pulling on the front and sit around ${ttt.lastWheelPowerW} W in the last wheel, so the group covers ground like a solo rider at ~${ttt.frontPullPowerW} W on the flat. The benefit fades as the group slows on climbs and grows on descents${ttt.climbWkg !== undefined ? `; long climbs (3%+ for 3.5+ min) are paced at your team's ${ttt.climbWkg.toFixed(1)} W/kg` : ''}.`
    : ''

  const raceNote = race
    ? ` Race draft mode: assumes you sit in a typical mass-start bunch. Your ${race.riderPowerW} W is still your OWN average for ${effortNoun} (average power, not normalised), and the predicted time includes the ~${race.savingPct}% power equivalent a mid-pack racer measurably gets - field-calibrated across thirteen real races, where a typical bunch spreads roughly ±3-4 percentage points, i.e. ±1-2% on finish time. This is a typical mid-pack outcome, not a win or a breakaway. The benefit fades on climbs and grows on descents automatically.`
    : ''

  // One sentence of the same thing, for the pages to lead with - the full
  // `note` is four to six sentences once a draft mode is on, which is a wall
  // of text above the results a racer came for. `note` itself is unchanged and
  // still what the MCP tools print, where there is no disclosure to open.
  const draftSummary = ttt
    ? ` Ridden as a ${ttt.riders}-rider paceline, at your own average power across the rotation.`
    : race
      ? ' Ridden in a typical mass-start bunch, at your own average power.'
      : ''

  return { tttNote, raceNote, draftSummary }
}
