import type { H3Event } from 'h3'
import type { GarageComparison } from '../../shared/types/garageComparison'
import type { BikeCategory, ComboScore } from '../../shared/types/catalog'
import type { RecommendRide } from '../../shared/types/recommendRide'
import { capWheelsetsPerFrame, countWheelOptionsByFrame, MAX_WHEELSETS_PER_FRAME, rankCombos, searchCombos } from '../../shared/utils/scoring'
import { getFrameById } from '../../shared/utils/catalog'
import { classifyBikeFrame, collapseColourways, PURCHASABLE_HALO_FRAMES } from '../../shared/utils/classifyBikeFrame'
import { MAX_UPGRADE_STAGE } from '../../shared/utils/upgradeStage'
import { RECOMMEND_MAX_LIMIT, RECOMMEND_MAX_OFFSET, RECOMMEND_MAX_SIMULATIONS } from '../../shared/utils/recommendLimits'
import { estimateFinishTimeSec, estimateSurfaceTimePenaltySec } from '../../shared/utils/finishTime'
import { comboPhysicsKey, equipmentPhysics, RACE_DRAFT_SAVING, resolveDraft, simulateRoute, tttFrontPullPowerW, tttLastWheelPowerW, wheelKind } from '../../shared/utils/physics'
import { RouteSimulationStallError } from '../../shared/utils/physics/simulator'
import type { CloseCount, ClimbTrade, WheelChoice } from '../../shared/types/rideNotes'
import { compareWithGarage } from './garageComparison'
import { eligiblePool } from './eligibility'
import { orderByEstimate } from './estimateOrder'
import { pickClimbTrade } from './climbTrade'
import type { PhysicsMode, RankingRequest } from './rankRide'
import { rideClock, timedField } from './timedField'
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
 * How many Garage frames off the page the Climb trade weighs, fastest first.
 * One canonical page: fewer cost the same simulations. Measured under race
 * draft over 67 climb routes, it adds a median of 16 to 28 for a Garage of 5
 * to 60 frames (36 at most), and a request reached the limit on 2 routes with
 * a Garage of 20 and on none with 5 or 60.
 */
const CLIMB_TRADE_GARAGE_ROWS = 9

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
  // pool. It moves with what the Timed field has to simulate and the disclosure
  // blocks below, not with the page size, which is exactly the thing that is
  // easy to change without noticing. Note a ride is free to spend more than one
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
  const shownFrameIds = new Set(pool.map(f => f.id))
  const isShown = (combo: ComboScore) => shownFrameIds.has(combo.frame.id)
  // A complete rider and the simulator: the only case with a Timed field.
  const simulates = hasRiderProfile && physicsMode === 'dynamic'
  // Includes this instance's lazy catalog init on a cold start - frame
  // classification and the route surface data both load on first touch.
  await markPhase(event, 'pool')

  // `rankCombos` scores every frame x wheelset pair internally regardless of
  // the `limit` passed in - it only truncates the *returned* array at the
  // end - so there's no computational reason to restrict it up front. Always
  // fetch the full candidate pool so both the search filter below and the
  // ranking step that follows see every candidate, not an arbitrary slice.
  // A Timed field is built over the frames the filters hide as well, on every
  // page: its fit depends on the pool, and the hidden bike is found in it.
  const ranked = (entries: typeof pool) => rankCombos(route, entries, wheelsets, entries.length * wheelsets.length)
  const fieldCombos = ranked(simulates ? allFrames : pool)
  const rankedCombos = simulates ? fieldCombos.filter(isShown) : fieldCombos
  await markPhase(event, 'rank')

  // Without a Timed field the order is the estimate's, where there is a rider:
  // `estimateFinishTimeSec` (cheap, no per-meter simulation) is a far more
  // faithful signal than `rankCombos`'s abstract 0-100 `score`, which zeroes
  // aero and climb credit in proportion to a route's off-road share although
  // neither stops applying on a rough surface. The whole pool is re-ranked by
  // it, before search and pagination.
  const rider = { weightKg, heightCm, powerW }
  // The ride builds its own geometry, and hands back the one function that
  // knows how to time a combo on it - one integration for a route, a warmed
  // start after its warm-up for a segment.
  const { timeCombo } = ride.prepare(countedSimulate, hasRiderProfile && physicsMode !== 'legacy' ? rider : undefined)
  // Everything timed on this ride is timed under one draft, resolved ONCE on
  // the ride's own geometry and shared by every combo - a per-combo draft
  // would poison the clock's physics-keyed timings (see
  // `resolveDraft`). Resolved whenever there is a rider, legacy mode included:
  // the estimate's two-phase climb split reads the plan there without running
  // the simulator, and `prepare` gets no rider in legacy mode, which is why
  // the draft is the pipeline's to resolve rather than the ride's.
  const draft = hasRiderProfile ? resolveDraft(setting, ride.planGeometry(), rider) : undefined
  // `timeCombo` exists only when `prepare` was given the rider, so a draft
  // always accompanies it. The clock keeps each timing's Climb times, and the
  // Climb trade below reads them out of the very simulations that timed the
  // rows rather than timing anything again.
  //
  // The first page of a drafted Ride times its rank 1 solo too, outside the
  // clock. A request for more rows than a page (the standings) has no limit.
  const soloDisclosure = offset === 0 && wheelsForFrame === undefined && (setting.mode === 'ttt' || setting.mode === 'race')
  const clock = timeCombo && draft
    ? rideClock(
        combo => timeCombo({ frame: combo.frame, wheelset: combo.wheelset, draft }),
        limit > RECOMMEND_MAX_LIMIT ? Infinity : RECOMMEND_MAX_SIMULATIONS - (soloDisclosure ? 1 : 0)
      )
    : undefined
  await markPhase(event, 'geometry')

  const estimateSec = (combo: ComboScore) => estimateFinishTimeSec(route, combo.frame, combo.wheelset, weightKg, heightCm, powerW, laps, draft?.estimate)
  let orderedCombos = rankedCombos
  if (hasRiderProfile && !simulates) orderedCombos = orderByEstimate(rankedCombos, estimateSec)
  await markPhase(event, 'estimate')

  const rankValue = (combo: ComboScore): number => (hasRiderProfile ? combo.finishTimeSec! : combo.score)
  // In `dynamic` mode every time a rider sees comes from the simulator, so a
  // Timed field orders the setups by it. `compare` mode keeps the estimate's
  // ordering, since showing where the two models differ is its whole purpose.
  const rowsPerFrame = maxWheelsetsPerFrame ?? MAX_WHEELSETS_PER_FRAME
  const field = clock && simulates
    ? timedField(clock, fieldCombos,
        search ? { search } : wheelsForFrame === undefined ? { rowsPerFrame } : { everySetup: true })
    : undefined
  const shown = field?.only(isShown)
  // The order where nothing is simulated for it. `capWheelsetsPerFrame` must
  // never run before `search` gets to look at the full pool - see its doc
  // comment - so it's skipped entirely while searching, in favor of showing
  // every real match, ordered frame-name matches first (see `searchCombos`).
  const estimateOrdered = field
    ? []
    : search
      ? searchCombos(orderedCombos, search)
      : capWheelsetsPerFrame(orderedCombos, rankValue, wheelsForFrame === undefined ? maxWheelsetsPerFrame : Infinity)
  await markPhase(event, 'filter')

  const pageCombos: ComboScore[] = shown
    ? shown.rows(offset, limit).map(({ combo, seconds }) => ({ ...combo, finishTimeSec: seconds }))
    : estimateOrdered.slice(offset, offset + limit)

  // Wheel alternatives always include the frame's fastest disc and fastest
  // regular wheels (see `CONTEXT.md`), found the way the Wheel close call
  // finds them, so any wheel that sentence names is on the row it opens. A
  // kind missing from the first page takes the place of the slowest row that
  // is not itself a kind's fastest; the fastest row - the one the Equipment
  // drawer draws its curve for - is never the one given up.
  const kindOf = (combo: ComboScore) => (combo.wheelset ? wheelKind(combo.wheelset) : undefined)
  if (shown && wheelsForFrame !== undefined && offset === 0 && pageCombos.length > 1) {
    for (const kind of ['disc', 'regular'] as const) {
      if (pageCombos.some(combo => kindOf(combo) === kind)) continue
      const fastest = ignoringStall(() => shown.only(combo => kindOf(combo) === kind).fastest())
      if (!fastest) continue
      // The page is in finish order, so a kind's first row is its fastest.
      const replaceable = pageCombos.findLastIndex((row, index) =>
        pageCombos.findIndex(other => kindOf(other) === kindOf(row)) !== index)
      if (replaceable < 1) continue
      pageCombos[replaceable] = { ...fastest.combo, finishTimeSec: fastest.seconds }
    }
    pageCombos.sort((a, b) => a.finishTimeSec! - b.finishTimeSec!)
  }
  await markPhase(event, 'simulate')

  if (hasRiderProfile) {
    for (const combo of pageCombos) {
      combo.surfaceTimePenaltySec = estimateSurfaceTimePenaltySec(route, combo.frame, combo.wheelset, weightKg, heightCm, powerW, laps)
      // The estimate it already carries is the time in legacy mode.
      if (physicsMode === 'compare' && clock) {
        (combo as typeof combo & { legacyFinishTimeSec?: number }).legacyFinishTimeSec = combo.finishTimeSec
        combo.finishTimeSec = clock.timingOf(combo).finishSec
      }
    }
  }

  // A Timed field's rows arrive in finish order.
  if (hasRiderProfile && !field) {
    if (physicsMode === 'compare') pageCombos.sort((a, b) => ((a as typeof a & { legacyFinishTimeSec?: number }).legacyFinishTimeSec ?? Infinity) - ((b as typeof b & { legacyFinishTimeSec?: number }).legacyFinishTimeSec ?? Infinity))
    else pageCombos.sort((a, b) => (a.finishTimeSec ?? Infinity) - (b.finishTimeSec ?? Infinity))
  }
  // How many wheels each listed frame could still offer, counted over the FULL
  // ranked pool rather than this page - it is the wheels that did not make the
  // page that the card's disclosure exists to reach. Wheels that time the same
  // are one answer, so it counts distinct physics (or, without a Timed field,
  // the value the cap dedupes by). The drill-down then returns the best
  // `limit` of them. Omitted from a drill-down's own response: those rows are
  // the answer, not another question.
  if (wheelsForFrame === undefined) {
    const listed = new Set(pageCombos.map(combo => combo.frame.id))
    const wheelOptionsByFrame = field
      ? countDistinctSetups(rankedCombos.filter(combo => listed.has(combo.frame.id)))
      : countWheelOptionsByFrame(orderedCombos, rankValue)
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
  if (clock && physicsMode === 'dynamic' && wheelsForFrame !== undefined && offset === 0) {
    const drawerCombo = pageCombos[0]
    // The current stage is not timed again, so one timing short of the stages.
    if (drawerCombo && clock.left >= MAX_UPGRADE_STAGE) {
      drawerCombo.upgradeFinishTimesSec = ignoringStall(() => upgradeFinishTimesSec(drawerCombo,
        staged => clock.timingOf({ frame: staged, wheelset: drawerCombo.wheelset }).finishSec))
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
    if (timeCombo && physicsMode === 'dynamic' && offset === 0 && wheelsForFrame === undefined && topCombo && typeof topCombo.finishTimeSec === 'number') {
      soloFinishTimeSec = ignoringStall(() => timeCombo({ frame: topCombo.frame, wheelset: topCombo.wheelset, draft: draft.solo }).finishSec)
      tttSavedSec = soloFinishTimeSec === undefined ? undefined : soloFinishTimeSec - topCombo.finishTimeSec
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
    if (timeCombo && physicsMode === 'dynamic' && offset === 0 && wheelsForFrame === undefined && topCombo && typeof topCombo.finishTimeSec === 'number') {
      soloFinishTimeSec = ignoringStall(() => timeCombo({ frame: topCombo.frame, wheelset: topCombo.wheelset, draft: draft.solo }).finishSec)
      raceSavedSec = soloFinishTimeSec === undefined ? undefined : soloFinishTimeSec - topCombo.finishTimeSec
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
  const answersRank1 = Boolean(shown && offset === 0 && !search && wheelsForFrame === undefined
    && rank1 && typeof rank1.finishTimeSec === 'number')

  // The Wheel close call: rank 1's own wheels against the fastest of the
  // other kind on its frame. Left out when the other wheels are
  // quicker - rank 1's pick is not confirmed against every wheel, and a sentence calling a faster wheel the
  // slower one would contradict the row it sits beside.
  let wheelChoice: WheelChoice | undefined
  let otherKindOnRank1: ComboScore | undefined
  if (answersRank1 && rank1!.wheelset && !rank1!.frame.hasFixedWheels) {
    const own = rank1!.wheelset
    const ownKind = wheelKind(own)
    const otherKind = ownKind === 'disc' ? 'regular' : 'disc'
    const other = ignoringStall(() => shown!
      .only(combo => combo.frame.id === rank1!.frame.id && kindOf(combo) === otherKind, { everySetup: true })
      .fastest())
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
  // the other kind of wheel when that kind is the lighter one.
  let climbTrade: ClimbTrade | undefined
  if (answersRank1 && setting.mode === 'race' && ride.climbs.length > 0) {
    climbTrade = ignoringStall(() => {
      const garageFrameIds = new Set(Object.keys(ownedStages).map(Number))
      const candidates: ComboScore[] = []
      if (garageFrameIds.size > 0) {
        const seenFrames = new Set<number>()
        // The page's rows first: their wheels were confirmed by the simulator.
        for (const combo of pageCombos) {
          if (!garageFrameIds.has(combo.frame.id) || seenFrames.has(combo.frame.id)) continue
          seenFrames.add(combo.frame.id)
          candidates.push(combo)
        }
        const offPage = shown!.only(combo => garageFrameIds.has(combo.frame.id) && !seenFrames.has(combo.frame.id), { rowsPerFrame: 1 })
        candidates.push(...offPage.rows(0, CLIMB_TRADE_GARAGE_ROWS).map(row => row.combo))
      } else {
        candidates.push(...pageCombos)
      }
      if (otherKindOnRank1) candidates.push(otherKindOnRank1)
      const rank1Setup = { frameId: rank1!.frame.id, wheelKey: rank1!.frame.hasFixedWheels ? undefined : rank1!.wheelset?.key }
      return pickClimbTrade(ride.climbs, { ...clock!.timingOf(rank1!), ...rank1Setup }, candidates
        .filter(combo => combo !== rank1)
        .map(combo => ({
          frameName: combo.frame.name,
          wheelsetName: combo.wheelset?.name,
          sameFrame: combo.frame.id === rank1!.frame.id,
          frameId: combo.frame.id,
          wheelKey: combo.frame.hasFixedWheels ? undefined : combo.wheelset?.key,
          timing: clock!.timingOf(combo)
        })))
    })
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
  // Only the frames the ranked pool can't show are looked at here - everything
  // outside the current category plus anything Halo-hidden (which can be
  // IN-category: the R4000 is `standard`). If the overall winner were
  // showable there would be nothing to disclose. `reason` records which filter
  // hid the winner, so the UI can offer the right way to reveal it.
  //
  // Gated to the first page of an unsearched request with a rider profile -
  // the only render that shows the line. NOT gated on the page having a
  // rank 1: a category or Halo filter that leaves nothing to rank is the case
  // where the rider is told least and needs the reveal most.
  let fastestOverall: FastestOverall | undefined
  const pageTopSec = typeof pageCombos[0]?.finishTimeSec === 'number' ? pageCombos[0].finishTimeSec : undefined
  if ((category || !includeHalo) && hasRiderProfile && offset === 0 && !search && wheelsForFrame === undefined) {
    const hiddenFrames = allFrames.filter(f => (category && f.category !== category) || isHiddenHalo(f))
    if (hiddenFrames.length) {
      let overallTop: ComboScore | undefined
      let overallTopSec: number | undefined
      if (field) {
        // The same field and clock as the rows, so the two times are directly
        // comparable.
        const hiddenIds = new Set(hiddenFrames.map(f => f.id))
        const quickest = ignoringStall(() => field.only(combo => hiddenIds.has(combo.frame.id)).fastest(pageTopSec))
        overallTop = quickest?.combo
        overallTopSec = quickest?.seconds
      } else {
        overallTop = orderByEstimate(ranked(hiddenFrames), estimateSec)[0]
        overallTopSec = overallTop?.finishTimeSec
      }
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

  // The Close count: how many frames finish within a couple of seconds of the
  // page's fastest. The last of the Ranking's own notes: it takes what the
  // limit has left.
  let closeCount: CloseCount | undefined
  if (answersRank1 && limit > 1 && rowsPerFrame === 1) {
    const counted = ignoringStall(() => shown!.framesWithin(CLOSE_COUNT_WITHIN_SEC, rank1!.finishTimeSec!))
    closeCount = counted && { withinSec: CLOSE_COUNT_WITHIN_SEC, ...counted }
  }

  // The Garage comparison (see `CONTEXT.md`), only when asked for. It reads
  // none of the Ranking's search or page. Under "My garage only" the Ranking
  // on screen is the Garage's own, so the baseline is what there is to gain:
  // every eligible frame at the top stage. Asked for separately, it runs last
  // and outside the limit, so that asking for it never changes the Ranking.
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
        // What the Ranking's fit covers, so that the two share its timings.
        fitFrames: collapseColourways(eligibleFrames, ownedStages),
        estimate: estimateSec,
        clock: clock?.unlimited()
      })
    } catch (err) {
      // A Garage setup the rider cannot get up the climb must not cost them
      // the Ranking they would have had without asking.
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
      // By position, not by what came back: a setup that stalls costs its page
      // a row and moves no other. Nothing is offered past the last offset.
      hasMore: (shown?.size ?? estimateOrdered.length) > offset + limit && offset + limit <= RECOMMEND_MAX_OFFSET
    }
  }
}

/** A note's timings are its own loss: a setup that cannot finish never fails the Ranking. */
function ignoringStall<T>(answer: () => T): T | undefined {
  try {
    return answer()
  } catch (err) {
    if (!(err instanceof RouteSimulationStallError)) throw err
    return undefined
  }
}

/** How many setups of distinct physics each frame has among `combos`. */
function countDistinctSetups(combos: ComboScore[]): Map<number, number> {
  const byFrame = new Map<number, Set<string>>()
  for (const combo of combos) {
    const seen = byFrame.get(combo.frame.id) ?? new Set<string>()
    byFrame.set(combo.frame.id, seen.add(comboPhysicsKey(combo)))
  }
  return new Map([...byFrame].map(([frameId, keys]) => [frameId, keys.size]))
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
