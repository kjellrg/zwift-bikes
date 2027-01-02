import type { H3Event } from 'h3'
import { describe, expect, it } from 'vitest'
import type { RouteWithMeta, SegmentSummary } from '../../shared/types/catalog'
import { recommendRouteQuerySchema } from './apiQuerySchemas'
import type { RankingRequest } from './rankRide'
import { rankingRequestFromQuery } from './rankRide'
import type { RecommendPipelineResult, RecommendRide, SimulateComboOptions } from './recommendPipeline'
import { runRecommendPipeline } from './recommendPipeline'
import { RECOMMEND_MAX_LIMIT, RECOMMEND_MAX_OFFSET, RECOMMEND_MAX_SIMULATIONS } from '../../shared/utils/recommendLimits'
import { getRequestTiming, startRequestTiming } from './timing'
import { getFrames, getRouteBySlug } from '../../shared/utils/catalog'
import { getWheelsets } from '../../shared/utils/wheelsets'
import { getSegmentSummary, routeWithMetaForSegment } from '../../shared/utils/routeSegments'
import { rideForRoute, rideForSegment } from '../../shared/utils/recommendRide'
import { buildRecommendQuery, DEFAULT_RIDER_INPUTS } from '../../shared/utils/recommendQuery'
import { comboPhysicsKey, equipmentPhysics, RouteSimulationStallError } from '../../shared/utils/physics'
import { collapseColourways } from '../../shared/utils/classifyBikeFrame'
import { matchesSearch } from '../../shared/utils/scoring'

/**
 * Invariants of the shared orchestration (issue #77), exercised against the
 * real catalog and the real simulator the way `scoring.test.ts` is - the two
 * endpoints differ only in the `RecommendRide` they build, so the shared
 * builders supply the pipeline's real input here too.
 *
 * A short flat route and a short sprint segment keep the suite quick while
 * still running true integrations; `markPhase`/`addTimingMeta` are no-ops
 * unless a request timer was started, so a fake `{ path, context: {} }` event
 * is all either needs (same pattern as `recommendCache.test.ts`).
 */

const ROUTE_SLUG = 'tempus-fugit'
// A TTT pacing plan only has power segments where there is a long climb to
// pace differently, so the draft assertions need a route that has one.
const CLIMB_ROUTE_SLUG = 'road-to-sky'
const SEGMENT_SLUG = 'alley-sprint'

/** Fails loudly rather than through an `undefined` deep inside the pipeline if the catalog ever drops a fixture. */
function fixtureRoute(slug: string): RouteWithMeta {
  const found = getRouteBySlug(slug)
  if (!found) throw new Error(`test fixture route "${slug}" is missing from the catalog`)
  return found
}

function fixtureSegment(slug: string): SegmentSummary {
  const found = getSegmentSummary(slug)
  if (!found) throw new Error(`test fixture segment "${slug}" is missing from the catalog`)
  return found
}

const route = fixtureRoute(ROUTE_SLUG)
const climbRoute = fixtureRoute(CLIMB_ROUTE_SLUG)
const segmentSummary = fixtureSegment(SEGMENT_SLUG)
const segmentRoute = routeWithMetaForSegment(segmentSummary)

/**
 * The equipment the garage tests own. Read out of the real catalog rather
 * than pinned to an id and a key: what they assert is the fallback rule and
 * the compatibility rule, not which bike a rider happens to have added, and
 * the catalog drifts with every Zwift release.
 */
function fixtureEquipment() {
  // Measured, because the requests below keep the API's own `verifiedOnly`
  // default - an estimated frame or wheel would be filtered out before
  // ownership ever spoke. No off-road wheel is measured (that is what makes
  // verified+gravel the known-empty case), so only its class matters.
  const frame = getFrames().find(f => f.category === 'standard' && !f.hasFixedWheels && f.confidence === 'measured')
  const roadWheel = getWheelsets().find(w => w.crrClass === 'road' && w.confidence === 'measured')
  const offRoadWheel = getWheelsets().find(w => w.crrClass !== 'road')
  if (!frame || !roadWheel || !offRoadWheel) {
    throw new Error('the catalog no longer offers a standard frame plus a road and an off-road wheel to own')
  }
  return { frame, roadWheel, offRoadWheel }
}

const fakeEvent = (): H3Event => ({ path: '/api/recommend/test', context: {} } as unknown as H3Event)

/** Parsed the way a request is, so the tests read the same defaults the API applies. */
function query(params: Record<string, string> = {}): RankingRequest {
  return rankingRequestFromQuery(recommendRouteQuerySchema.parse({ weightKg: '75', heightCm: '175', powerW: '225', ...params }))
}

/** Every `timeCombo` call the pipeline made, so the draft each timing was ridden under can be asserted. */
type SimulateLog = Pick<SimulateComboOptions, 'draft'>[]

function loggedRide(ride: RecommendRide, log: SimulateLog): RecommendRide {
  return {
    ...ride,
    prepare: (simulate, rider) => {
      const physics = ride.prepare(simulate, rider)
      const { timeCombo } = physics
      return {
        ...physics,
        timeCombo: timeCombo && ((options) => {
          log.push({ draft: options.draft })
          return timeCombo(options)
        })
      }
    }
  }
}

/** The route endpoint's own ride, with a log of how the pipeline called it. */
function routeRide(log: SimulateLog, overrides: Partial<RecommendRide> = {}): RecommendRide {
  return loggedRide(rideForRoute(overrides.route ?? route, overrides.laps, overrides.excludeTT), log)
}

/** The segment endpoint's own ride: warm-up then flying start, so two integrations per combo. */
function segmentRide(log: SimulateLog, excludeTT = false): RecommendRide {
  return loggedRide(rideForSegment(segmentRoute, excludeTT), log)
}

describe('runRecommendPipeline', () => {
  it.each(['Cannondale R4000 Roller Blade', 'Specialized PROJECT 74'])('ranks only the assigned %s despite conflicting saved filters', async (name) => {
    const frame = getFrames().find(entry => entry.name === name)!
    const assignedRide = {
      course: { kind: 'route' as const, slug: ROUTE_SLUG },
      assignedBike: { frameId: frame.id, name: frame.name }
    }
    const params = buildRecommendQuery({
      ...DEFAULT_RIDER_INPUTS, bikeCategory: 'gravel', search: 'Tarmac',
      myBikesOnly: true, owned: { 12: 3 }, ownedWheels: { 'not-assigned': true }
    }, assignedRide)
    const result = await runRecommendPipeline(fakeEvent(), rankingRequestFromQuery(recommendRouteQuerySchema.parse(params)), routeRide([]))
    expect(result.combos).toHaveLength(1)
    expect(result.combos[0]!.frame.id).toBe(frame.id)
    expect(result.combos[0]!.finishTimeSec).toBeGreaterThan(0)
    expect(result.fastestOverall).toBeUndefined()
    expect(result.pagination.hasMore).toBe(false)
  })

  it('answers a route ride and a segment ride with the same shape', async () => {
    const params = { category: 'standard', includeHalo: 'false', maxWheelsetsPerFrame: '1' }
    const forRoute = await runRecommendPipeline(fakeEvent(), query(params), routeRide([]))
    const forSegment = await runRecommendPipeline(fakeEvent(), query(params), segmentRide([]))

    for (const result of [forRoute, forSegment]) {
      expect(result.combos.length).toBeGreaterThan(0)
      expect(result.pagination).toEqual({ offset: 0, limit: 9, returned: result.combos.length, hasMore: true })
      expect(result.physics).toMatchObject({ mode: 'dynamic', rider: { weightKg: 75, heightCm: 175, powerW: 225 } })
      for (const combo of result.combos) expect(combo.finishTimeSec).toBeGreaterThan(0)
    }
    expect(Object.keys(forRoute).sort()).toEqual(Object.keys(forSegment).sort())
  })

  it('counts every integration a ride runs, not every combo it times', async () => {
    const routeEvent = fakeEvent()
    startRequestTiming(routeEvent)
    const routeLog: SimulateLog = []
    await runRecommendPipeline(routeEvent, query(), routeRide(routeLog))

    const segmentEvent = fakeEvent()
    startRequestTiming(segmentEvent)
    const segmentLog: SimulateLog = []
    await runRecommendPipeline(segmentEvent, query(), segmentRide(segmentLog))

    // The route integrates once per combo it times; the segment integrates
    // twice (warm-up, then segment), which is what the log line has to report.
    expect(getRequestTiming(routeEvent)?.meta.sims).toBe(routeLog.length)
    expect(getRequestTiming(segmentEvent)?.meta.sims).toBe(segmentLog.length * 2)
    // The ride's own fields lead the log line.
    expect(Object.keys(getRequestTiming(segmentEvent)?.meta ?? {}).slice(0, 2)).toEqual(['segment', 'route'])
  })

  it('drops TT frames from the page and from fastestOverall when excludeTT is set', async () => {
    const params = { category: 'standard', includeHalo: 'false', maxWheelsetsPerFrame: '1' }
    const included = await runRecommendPipeline(fakeEvent(), query(params), routeRide([]))
    // A flat TT course: the disclosure exists precisely to admit a TT bike is quicker.
    expect(included.fastestOverall?.category).toBe('tt')

    const excluded = await runRecommendPipeline(fakeEvent(), query(params), routeRide([], { excludeTT: true }))
    expect(excluded.combos.some(combo => combo.frame.category === 'tt')).toBe(false)
    expect(excluded.fastestOverall?.category).not.toBe('tt')
  })

  // The same bar on the segment endpoint (issue #224): a scoring sprint opened
  // from a race page is ridden under that race's format, and a ranking that
  // still offered a TT frame there would be recommending a bike the rider
  // cannot start on. The ride carries the rule; the pipeline enforces it once.
  it('drops TT frames from a segment ranking too when its ride bars them', async () => {
    // No `category`, so TT frames are in the pool on their own merits - the
    // bar has to be what removes them, not a filter standing in for it.
    const params = { includeHalo: 'false', maxWheelsetsPerFrame: '1', limit: '9' }
    const included = await runRecommendPipeline(fakeEvent(), query(params), segmentRide([]))
    expect(included.combos.some(combo => combo.frame.category === 'tt')).toBe(true)

    const excluded = await runRecommendPipeline(fakeEvent(), query(params), segmentRide([], true))
    expect(excluded.combos.length).toBeGreaterThan(0)
    expect(excluded.combos.some(combo => combo.frame.category === 'tt')).toBe(false)
    expect(excluded.fastestOverall?.category).not.toBe('tt')
  })

  it('discloses the hidden fastest bike to a ranking with nothing in it, with no gap to measure', async () => {
    // Verified gravel is the known-empty case - no gravel wheel is bot-tested -
    // and it is exactly where a rider most needs to be told which filter is
    // holding the answer back (issue #221). The disclosure used to be gated on
    // the page having a rank 1, so the emptiest page never got it.
    const empty = await runRecommendPipeline(fakeEvent(), query({ category: 'gravel', includeHalo: 'false' }), routeRide([]))
    expect(empty.combos).toHaveLength(0)
    expect(empty.fastestOverall?.reason).toBe('category')
    expect(empty.fastestOverall?.frameName).toBeTruthy()
    expect(empty.fastestOverall?.finishTimeSec).toBeGreaterThan(0)
    // Nothing on the page to measure against, so the line carries no gap.
    expect(empty.fastestOverall?.deltaSec).toBeUndefined()

    // A directed search that matches nothing keeps its own message: the rider
    // asked for one bike, not for the filters to be explained.
    const searched = await runRecommendPipeline(fakeEvent(), query({ category: 'gravel', includeHalo: 'false', search: 'unobtainium' }), routeRide([]))
    expect(searched.combos).toHaveLength(0)
    expect(searched.fastestOverall).toBeUndefined()

    // A ranking that does have a rank 1 still measures the gap against it.
    const ranked = await runRecommendPipeline(fakeEvent(), query({ category: 'standard', includeHalo: 'false', maxWheelsetsPerFrame: '1' }), routeRide([]))
    expect(ranked.fastestOverall?.deltaSec).toBeGreaterThan(0)
  })

  describe('the Close count', () => {
    const onePerFrame = { category: 'standard', includeHalo: 'false', maxWheelsetsPerFrame: '1' }

    it('agrees with paging through the ranking, and changes none of it', async () => {
      const first = await runRecommendPipeline(fakeEvent(), query(onePerFrame), routeRide([]))
      const { closeCount } = first
      expect(closeCount).toMatchObject({ withinSec: 2, more: false })
      const fastest = first.combos[0]!.finishTimeSec!

      let within = 0
      for (let offset = 0; offset < 54; offset += RECOMMEND_MAX_LIMIT) {
        const page = offset === 0 ? first : await runRecommendPipeline(fakeEvent(), query({ ...onePerFrame, offset: String(offset) }), routeRide([]))
        if (offset > 0) expect(page.closeCount).toBeUndefined()
        within += page.combos.filter(combo => Math.round((combo.finishTimeSec! - fastest) * 100) <= 200).length
      }
      expect(closeCount!.frames).toBe(within)
      expect(within).toBeGreaterThan(1)
    })

    it('is absent for a search, a drill-down, more than one wheel per frame and a page of one', async () => {
      const first = await runRecommendPipeline(fakeEvent(), query(onePerFrame), routeRide([]))
      const frameId = String(first.combos[0]!.frame.id)
      for (const params of [
        { ...onePerFrame, search: 'zipp' },
        { ...onePerFrame, wheelsForFrame: frameId },
        { ...onePerFrame, maxWheelsetsPerFrame: '3' },
        { ...onePerFrame, limit: '1' }
      ]) {
        expect((await runRecommendPipeline(fakeEvent(), query(params), routeRide([]))).closeCount).toBeUndefined()
      }
    })

    /** The frames a segment's ranking lists within two seconds of its fastest, by paging to its end. */
    async function withinByPaging(ride: () => RecommendRide, fastest: number) {
      let within = 0
      for (let offset = 0; ; offset += RECOMMEND_MAX_LIMIT) {
        const page = await runRecommendPipeline(fakeEvent(), query({ ...onePerFrame, offset: String(offset) }), ride())
        within += page.combos.filter(combo => Math.round((combo.finishTimeSec! - fastest) * 100) <= 200).length
        if (!page.pagination.hasMore) return within
      }
    }

    it.each([
      // A short sprint, where nearly every frame is inside a second.
      SEGMENT_SLUG,
      // A short climb where close frames sit behind ones that are not, by the estimate.
      'titans-grove-kom-rev'
    ])('is exact where dozens of frames are close: %s', async (slug) => {
      const ride = () => loggedRide(rideForSegment(routeWithMetaForSegment(fixtureSegment(slug)), false), [])
      const { closeCount, combos } = await runRecommendPipeline(fakeEvent(), query(onePerFrame), ride())
      expect(closeCount).toMatchObject({ more: false })
      expect(closeCount!.frames).toBe(await withinByPaging(ride, combos[0]!.finishTimeSec!))
      expect(closeCount!.frames).toBeGreaterThan(50)
    }, 30_000)

    it('confirms the wheels of a row just past the limit before counting it out', async () => {
      // 10 on the wheels the estimate picked.
      const repeats = fixtureRoute('red-zone-repeats')
      const result = await runRecommendPipeline(fakeEvent(), query(onePerFrame), routeRide([], { route: repeats }))
      expect(result.closeCount).toEqual({ withinSec: 2, frames: 12, more: false })
    })

    it('counts the fastest alone on a long climb', async () => {
      const result = await runRecommendPipeline(fakeEvent(), query(onePerFrame), routeRide([], { route: climbRoute }))
      expect(result.closeCount).toEqual({ withinSec: 2, frames: 1, more: false })
    })
  })

  it('lets a search reach combos the per-frame cap would have hidden', async () => {
    const capped = await runRecommendPipeline(fakeEvent(), query({ maxWheelsetsPerFrame: '1' }), routeRide([]))
    expect(new Set(capped.combos.map(combo => combo.frame.id)).size).toBe(capped.combos.length)

    const searched = await runRecommendPipeline(fakeEvent(), query({ maxWheelsetsPerFrame: '1', search: 'zipp' }), routeRide([]))
    expect(searched.combos.length).toBeGreaterThan(0)
    // The cap is skipped entirely while searching, so one frame may hold
    // several rows - the wheels it would otherwise have deleted from the page.
    expect(new Set(searched.combos.map(combo => combo.frame.id)).size).toBeLessThan(searched.combos.length)
  })

  it('lists a bike once on the page\'s default query, so rank 2 is a setup with different physics (#266)', async () => {
    // One of the routes where the two Canyon Aeroad CFRs - one bike in two
    // paints - took ranks 1 and 2 between them.
    const libbyHill = fixtureRoute('libby-hill-after-party')
    const pageQuery = rankingRequestFromQuery(recommendRouteQuerySchema.parse(
      buildRecommendQuery(DEFAULT_RIDER_INPUTS, { course: { kind: 'route', slug: libbyHill.slug } })
    ))
    const { combos } = await runRecommendPipeline(fakeEvent(), pageQuery, routeRide([], { route: libbyHill }))
    const aeroads = combos.filter(combo => combo.frame.name.startsWith('Canyon Aeroad CFR'))
    expect(aeroads.map(combo => [combo.frame.name, combo.frame.otherPaints]))
      .toEqual([['Canyon Aeroad CFR - CANYON//SRAM', ['Canyon Aeroad CFR Alpecin Premier-Tech']]])
    const [rank1, rank2] = combos
    expect(comboPhysicsKey(rank2!)).not.toBe(comboPhysicsKey(rank1!))
  })

  it('lets a search find each Colourway by its own name', async () => {
    // A ranking lists the golden Concept Z1 beside the plain one, so a rider
    // who types its name is the only one who can ask for it alone.
    const golden = await runRecommendPipeline(fakeEvent(), query({ search: 'golden' }), routeRide([]))
    expect(golden.combos.map(combo => combo.frame.name)).toContain('Zwift Golden Concept Z1')

    const aeroads = await runRecommendPipeline(fakeEvent(), query({ search: 'aeroad cfr', maxWheelsetsPerFrame: '1' }), routeRide([]))
    expect(new Set(aeroads.combos.map(combo => combo.frame.name)))
      .toEqual(new Set(['Canyon Aeroad CFR - CANYON//SRAM', 'Canyon Aeroad CFR Alpecin Premier-Tech']))
    expect(aeroads.combos.every(combo => combo.frame.otherPaints === undefined)).toBe(true)

    // The row a search found opens its own Wheel alternatives, whichever name it is.
    const alpecin = aeroads.combos.find(combo => combo.frame.name === 'Canyon Aeroad CFR Alpecin Premier-Tech')!.frame
    const drillDown = await runRecommendPipeline(fakeEvent(), query({ wheelsForFrame: String(alpecin.id), limit: '6' }), routeRide([]))
    expect(drillDown.combos.length).toBeGreaterThan(0)
    expect(drillDown.combos.every(combo => combo.frame.id === alpecin.id)).toBe(true)
  })

  it('answers a drill-down with one frame, no wheel-options count, and an upgrade curve', async () => {
    const page = await runRecommendPipeline(fakeEvent(), query({ category: 'standard', includeHalo: 'false', maxWheelsetsPerFrame: '1' }), routeRide([]))
    const frame = page.combos[0]!.frame
    expect(frame.upgradeCurve).toBeDefined()

    const drillDown = await runRecommendPipeline(
      fakeEvent(),
      query({ category: 'standard', includeHalo: 'false', wheelsForFrame: String(frame.id), limit: '6' }),
      routeRide([])
    )
    expect(drillDown.combos.length).toBe(6)
    expect(drillDown.combos.every(combo => combo.frame.id === frame.id)).toBe(true)
    expect(drillDown.combos.every(combo => combo.wheelOptions === undefined)).toBe(true)
    expect(drillDown.combos[0]!.upgradeFinishTimesSec).toHaveLength(6)
    expect(drillDown.combos.slice(1).every(combo => combo.upgradeFinishTimesSec === undefined)).toBe(true)
    // A drill-down is one frame's wheels: the list's own search has nothing to say about it.
    expect(drillDown.fastestOverall).toBeUndefined()
  })

  it('ranks the same rows at the same finish times whether or not the climbs are timed', async () => {
    // Innsbruck KOM After Party's lap is measured, so its geometry never reads
    // the named climbs - dropping them removes the climb boundaries and
    // nothing else.
    const kom = fixtureRoute('innsbruck-kom-after-party')
    const params = { category: 'standard', includeHalo: 'false', maxWheelsetsPerFrame: '1', draftMode: 'race' }
    const withClimbs = rideForRoute(kom, 1)
    const withoutClimbs = rideForRoute({ ...kom, terrain: { ...kom.terrain, climbs: [] } }, 1)
    expect(withClimbs.climbs.length).toBeGreaterThan(0)
    expect(withoutClimbs.climbs).toEqual([])
    const timed = await runRecommendPipeline(fakeEvent(), query(params), withClimbs)
    const untimed = await runRecommendPipeline(fakeEvent(), query(params), withoutClimbs)
    const rows = (result: RecommendPipelineResult) => result.combos.map(combo => [combo.frame.id, combo.wheelset?.key, combo.finishTimeSec])
    expect(rows(timed)).toEqual(rows(untimed))
  }, 15_000) // simulates the full catalog twice; the 5 s default fell to the seven TT frames update 1.123 added

  it('orders the wheel alternatives by simulated time past the six it shows', async () => {
    // On Duchy Estate the estimate puts both of the frame's fastest discs
    // below its sixth wheel; simulating six alone never found them.
    const ride = () => rideForRoute(fixtureRoute('duchy-estate'), 1)
    const params = { category: 'standard', includeHalo: 'false' }
    const page = await runRecommendPipeline(fakeEvent(), query({ ...params, maxWheelsetsPerFrame: '1' }), ride())
    const frame = page.combos[0]!.frame
    const wheels = async (limit: number) => (await runRecommendPipeline(fakeEvent(), query({ ...params, wheelsForFrame: String(frame.id), limit: String(limit) }), ride()))
      .combos.map(combo => [combo.wheelset?.key, combo.finishTimeSec])
    const six = await wheels(6)
    const nine = await wheels(RECOMMEND_MAX_LIMIT)
    // What a rider is shown first cannot depend on how many they asked for.
    expect(six).toEqual(nine.slice(0, 6))
  })

  it('always shows the fastest disc and the fastest regular wheels among a frame\'s alternatives', async () => {
    // Ridden solo, London Loop's climbs put every disc below the frame's
    // ninth-fastest wheel.
    const ride = () => rideForRoute(fixtureRoute('london-loop'), 1)
    const params = { category: 'standard', includeHalo: 'false' }
    const page = await runRecommendPipeline(fakeEvent(), query({ ...params, maxWheelsetsPerFrame: '1' }), ride())
    const frame = page.combos[0]!.frame
    const wheels = await runRecommendPipeline(fakeEvent(), query({ ...params, wheelsForFrame: String(frame.id), limit: '6' }), ride())
    const isDisc = (combo: { wheelset?: { rear: { category: string } } }) => combo.wheelset?.rear.category === 'disc'
    expect(wheels.combos).toHaveLength(6)
    expect(wheels.combos.some(isDisc)).toBe(true)
    expect(wheels.combos.some(combo => !isDisc(combo))).toBe(true)
    const times = wheels.combos.map(combo => combo.finishTimeSec!)
    expect(times).toEqual([...times].sort((a, b) => a - b))
  })

  describe('the Climb trade', () => {
    const kom = () => rideForRoute(fixtureRoute('innsbruck-kom-after-party'), 1)
    const frameId = (name: string) => getFrames().find(frame => frame.name === name)!.id
    // Issue #258's rider and garage: the Tron and the Aethos, at 240 W.
    const garage = { powerW: '240', category: 'standard', includeHalo: 'false', maxWheelsetsPerFrame: '1', ownedOnly: 'true', owned: JSON.stringify({ [frameId('Zwift Concept Z1')]: 5, [frameId('Specialized Aethos S-Works')]: 5 }) }

    it('names the lighter bike in the Garage that gets over the KOM sooner, and leaves the ranking alone', async () => {
      const race = await runRecommendPipeline(fakeEvent(), query({ ...garage, draftMode: 'race' }), kom())
      expect(race.combos[0]!.frame.name).toBe('Zwift Concept Z1')
      expect(race.climbTrade).toMatchObject({ frameName: 'Specialized Aethos S-Works', sameFrame: false, climbName: 'Innsbruck KOM', passes: 1 })
      // Measured on the live API: about 21 s on the KOM for about 8 s over the
      // race, when the Aethos raced on the Princeton Wake 6560. Update 1.123's
      // Cadex 4-Spoke/Disc (a disc that climbs almost like a mid-depth wheel)
      // became its race wheel and halves the trade: about 14.5 s for 5.5 s.
      expect(race.climbTrade!.gainSec).toBeGreaterThan(10)
      expect(race.climbTrade!.costSec).toBeGreaterThan(0)
      expect(race.climbTrade!.costSec).toBeLessThan(10)
      const aethos = race.combos.find(combo => combo.frame.name === 'Specialized Aethos S-Works')!
      expect(race.climbTrade!.costSec).toBeCloseTo(aethos.finishTimeSec! - race.combos[0]!.finishTimeSec!, 6)
    })

    it('has nothing to say solo, in a TTT, or on a later page', async () => {
      // Keith Hill, where the Tron wins solo too and the Aethos is quicker on
      // the climb by a margin the race page names - so only the draft mode
      // keeps the trade off these.
      const keith = () => rideForRoute(fixtureRoute('keith-hill-after-party'), 1)
      const race = await runRecommendPipeline(fakeEvent(), query({ ...garage, draftMode: 'race' }), keith())
      expect(race.climbTrade?.frameName).toBe('Specialized Aethos S-Works')
      const settings: Record<string, string>[] = [{ draftMode: 'solo' }, { draftMode: 'ttt', tttRiders: '6', tttClimbWkg: '3.5' }, { draftMode: 'race', offset: '1' }]
      for (const params of settings) {
        const result = await runRecommendPipeline(fakeEvent(), query({ ...garage, ...params }), keith())
        if (params.draftMode === 'solo') expect(result.combos[0]!.frame.name).toBe('Zwift Concept Z1')
        expect(result.climbTrade).toBeUndefined()
      }
    })

    it('never runs on a segment, which is one climb already', async () => {
      const result = await runRecommendPipeline(fakeEvent(), query({ draftMode: 'race' }), segmentRide([]))
      expect(result.climbTrade).toBeUndefined()
    })
  })

  describe('the Wheel close call', () => {
    it('weighs rank 1\'s own wheels against the other kind\'s fastest, which its Wheel alternatives list too', async () => {
      const ride = () => rideForRoute(fixtureRoute('innsbruck-kom-after-party'), 1)
      const params = { category: 'standard', includeHalo: 'false', draftMode: 'race' }
      const page = await runRecommendPipeline(fakeEvent(), query({ ...params, maxWheelsetsPerFrame: '1' }), ride())
      const rank1 = page.combos[0]!
      const choice = page.wheelChoice!
      expect(choice.own.wheelsetName).toBe(rank1.wheelset!.name)
      expect(choice.own.kind).not.toBe(choice.other.kind)
      expect(choice.gapSec).toBeGreaterThanOrEqual(0)
      expect(Math.abs(choice.massDeltaKg)).toBeGreaterThan(0)

      const wheels = await runRecommendPipeline(fakeEvent(), query({ ...params, wheelsForFrame: String(rank1.frame.id), limit: '6' }), ride())
      const other = wheels.combos.find(combo => combo.wheelset?.name === choice.other.wheelsetName)
      expect(other).toBeDefined()
      expect(other!.finishTimeSec! - rank1.finishTimeSec!).toBeCloseTo(choice.gapSec, 6)
    })

    it('is not weighed for a frame whose wheels are fixed', async () => {
      const tron = getFrames().find(frame => frame.name === 'Zwift Concept Z1')!
      const result = await runRecommendPipeline(fakeEvent(), query({ ownedOnly: 'true', owned: JSON.stringify({ [tron.id]: 5 }) }), routeRide([]))
      expect(result.combos[0]!.frame.id).toBe(tron.id)
      expect(result.wheelChoice).toBeUndefined()
    })
  })

  it('never simulates without a rider profile or in legacy mode', async () => {
    const withoutProfile: SimulateLog = []
    const anonymous = await runRecommendPipeline(fakeEvent(), rankingRequestFromQuery(recommendRouteQuerySchema.parse({})), routeRide(withoutProfile))
    expect(withoutProfile).toHaveLength(0)
    expect(anonymous.physics).toBeUndefined()
    expect(anonymous.combos.every(combo => combo.finishTimeSec === undefined)).toBe(true)

    const legacy: SimulateLog = []
    const estimated = await runRecommendPipeline(fakeEvent(), query({ physics: 'legacy' }), routeRide(legacy))
    expect(legacy).toHaveLength(0)
    expect(estimated.combos.every(combo => (combo.finishTimeSec ?? 0) > 0)).toBe(true)
  })

  it('times the solo disclosures with the draft removed and nothing else changed', async () => {
    const tttLog: SimulateLog = []
    const ttt = await runRecommendPipeline(
      fakeEvent(),
      query({ draftMode: 'ttt', tttRiders: '6', tttClimbWkg: '3.5' }),
      routeRide(tttLog, { route: climbRoute })
    )
    expect(ttt.physics?.ttt?.tttSavedSec).toBeGreaterThan(0)
    // Every timing rides under the one draft resolved for the request, except
    // the "what would this be solo?" run, which rides under that draft's own
    // solo: the same pacing plan with nothing but the draft removed.
    const drafted = tttLog.filter(call => call.draft.setting.mode === 'ttt')
    const tttSolo = tttLog.filter(call => call.draft.setting.mode === 'solo')
    expect(drafted.length).toBeGreaterThan(0)
    expect(new Set(drafted.map(call => call.draft)).size).toBe(1)
    expect(drafted[0]!.draft.plan?.blocks.length).toBeGreaterThan(0)
    expect(tttSolo).toHaveLength(1)
    expect(tttSolo[0]!.draft).toBe(drafted[0]!.draft.solo)
    expect(tttSolo[0]!.draft.plan).toBe(drafted[0]!.draft.plan)

    const raceLog: SimulateLog = []
    const race = await runRecommendPipeline(fakeEvent(), query({ draftMode: 'race' }), routeRide(raceLog))
    expect(race.physics?.race?.raceSavedSec).toBeGreaterThan(0)
    // Race mode has no pacing plan at all, so its solo is a plain solo.
    const raceSolo = raceLog.filter(call => call.draft.setting.mode === 'solo')
    expect(raceSolo).toHaveLength(1)
    expect(raceSolo[0]!.draft).toBe(raceLog.find(call => call.draft.setting.mode === 'race')!.draft.solo)
    expect(raceSolo[0]!.draft.plan).toBeUndefined()
  })

  it('ranks the garage alone when it holds both frames and wheels', async () => {
    const { frame, roadWheel } = fixtureEquipment()
    const page = await runRecommendPipeline(fakeEvent(), query({
      ownedOnly: 'true',
      owned: JSON.stringify({ [frame.id]: 3 }),
      ownedWheels: JSON.stringify([roadWheel.key])
    }), routeRide([]))

    expect(page.combos.length).toBeGreaterThan(0)
    expect(page.combos.every(combo => combo.frame.id === frame.id)).toBe(true)
    expect(page.combos.every(combo => combo.wheelset?.key === roadWheel.key)).toBe(true)
  })

  it('falls back per collection when only one half of the garage is filled', async () => {
    const { frame, roadWheel } = fixtureEquipment()

    // Owned frames, no owned wheels: the rider's frames against every
    // compatible wheel, so one frame holds several rows.
    const framesOnly = await runRecommendPipeline(fakeEvent(), query({
      ownedOnly: 'true',
      owned: JSON.stringify({ [frame.id]: 3 })
    }), routeRide([]))
    expect(framesOnly.combos.every(combo => combo.frame.id === frame.id)).toBe(true)
    expect(new Set(framesOnly.combos.map(combo => combo.wheelset?.key)).size).toBeGreaterThan(1)

    // The mirror case: every frame, on the one owned wheel. A fixed-wheel
    // frame has no wheelset to match - its wheels aren't a choice the garage
    // can restrict (`rankCombos`), so it stays eligible on its own.
    const wheelsOnly = await runRecommendPipeline(fakeEvent(), query({
      ownedOnly: 'true',
      ownedWheels: JSON.stringify([roadWheel.key])
    }), routeRide([]))
    expect(new Set(wheelsOnly.combos.map(combo => combo.frame.id)).size).toBeGreaterThan(1)
    expect(wheelsOnly.combos.every(combo => combo.wheelset === undefined || combo.wheelset.key === roadWheel.key)).toBe(true)
  })

  it('ranks everything when "my garage only" is on and the garage is empty', async () => {
    const shown = (result: RecommendPipelineResult) => result.combos.map(combo => [combo.frame.name, combo.wheelset?.name])

    const emptyGarage = await runRecommendPipeline(fakeEvent(), query({ ownedOnly: 'true' }), routeRide([]))
    const unrestricted = await runRecommendPipeline(fakeEvent(), query(), routeRide([]))
    expect(shown(emptyGarage)).toEqual(shown(unrestricted))
    expect(emptyGarage.combos.length).toBeGreaterThan(0)
  })

  it.each(['Pinarello Espada', 'Cervelo Baracchi'])('ranks owned or searched %s even while Halo bikes are hidden', async (name) => {
    // Walk the whole TT ranking rather than assuming a Halo bike's position.
    const halo = getFrames().find(f => f.name === name)
    if (!halo) throw new Error(`the catalog no longer has ${name} to hide`)
    const wholeRanking = async (params: Record<string, string>) => {
      const names: string[] = []
      for (let offset = 0; offset <= RECOMMEND_MAX_OFFSET; offset += RECOMMEND_MAX_LIMIT) {
        const page = await runRecommendPipeline(fakeEvent(), query({ category: 'tt', maxWheelsetsPerFrame: '1', offset: String(offset), ...params }), routeRide([]))
        names.push(...page.combos.map(combo => combo.frame.name))
        // Running out of offsets instead of pages would turn "not in the
        // ranking" into "not in the part of it we read", which passes silently.
        if (!page.pagination.hasMore) return names
      }
      throw new Error('the TT ranking no longer ends within the endpoints\' own offset bound')
    }

    expect(await wholeRanking({ includeHalo: 'true' })).toContain(halo.name)
    expect(await wholeRanking({ includeHalo: 'false' })).not.toContain(halo.name)
    // Ownership is the exception: a rider who has one in the garage is asking
    // to be ranked on the bikes they can actually select.
    expect(await wholeRanking({ includeHalo: 'false', owned: JSON.stringify({ [halo.id]: 3 }) })).toContain(halo.name)
    const searched = await runRecommendPipeline(fakeEvent(), query({ category: 'tt', includeHalo: 'false', search: name }), routeRide([]))
    expect(searched.combos).toHaveLength(1)
    expect(searched.combos[0]?.frame.id).toBe(halo.id)
    expect(searched.combos[0]?.wheelset).toBeUndefined()
    expect(searched.combos[0]?.finishTimeSec).toBeGreaterThan(0)
  })

  it('leaves the page empty when the owned wheels cannot fit the owned frame', async () => {
    const { frame, offRoadWheel } = fixtureEquipment()
    // A standard frame takes road-class wheels only (`isWheelsetCompatible`),
    // so this garage is a real dead end rather than a filter to widen - the
    // page has to say so, and turning the garage restriction off is the way
    // back. `verifiedOnly=false` on purpose: no off-road wheel is measured, so
    // the default would empty the page through the verified filter instead and
    // the compatibility rule would go untested.
    const garage = { verifiedOnly: 'false', owned: JSON.stringify({ [frame.id]: 3 }), ownedWheels: JSON.stringify([offRoadWheel.key]) }
    const restricted = await runRecommendPipeline(fakeEvent(), query({ ownedOnly: 'true', ...garage }), routeRide([]))
    expect(restricted.combos).toHaveLength(0)

    const recovered = await runRecommendPipeline(fakeEvent(), query(garage), routeRide([]))
    expect(recovered.combos.length).toBeGreaterThan(0)
  })
})

/** The same ride, on which the setups `stalls` names cannot be finished. */
function stallingRide(ride: RecommendRide, stalls: (options: SimulateComboOptions) => boolean): RecommendRide {
  return {
    ...ride,
    prepare: (simulate, rider) => {
      const physics = ride.prepare(simulate, rider)
      const { timeCombo } = physics
      return {
        ...physics,
        timeCombo: timeCombo && ((options) => {
          if (stalls(options)) throw new RouteSimulationStallError({ weightKg: 75, heightCm: 175, powerW: 100 }, 0.1, 1, 2)
          return timeCombo(options)
        })
      }
    }
  }
}

describe('the Timed field behind a ranking', () => {
  const reverseKom = () => rideForSegment(routeWithMetaForSegment(fixtureSegment('aqueduc-kom-rev')), false)

  it('ranks a TT frame first where the estimate put it past 54 others (#385)', async () => {
    const { combos } = await runRecommendPipeline(fakeEvent(), query(), reverseKom())
    expect(combos[0]!.frame.name).toBe('Canyon Speedmax CFR')
    expect(combos[0]!.finishTimeSec).toBeCloseTo(54.72, 1)
  })

  it('lists every frame exactly once when paged to the end', async () => {
    const params = { maxWheelsetsPerFrame: '1', includeHalo: 'true', verifiedOnly: 'true' }
    const names: number[] = []
    let offset = 0
    for (;;) {
      const page = await runRecommendPipeline(fakeEvent(), query({ ...params, offset: String(offset) }), segmentRide([]))
      names.push(...page.combos.map(combo => combo.frame.id))
      if (!page.pagination.hasMore) break
      offset += RECOMMEND_MAX_LIMIT
    }
    const everyFrame = collapseColourways(getFrames().filter(frame => frame.confidence === 'measured'), {})
    expect(names.length).toBeGreaterThan(100)
    expect([...names].sort((a, b) => a - b)).toEqual(everyFrame.map(frame => frame.id).sort((a, b) => a - b))
  }, 30_000)

  it.each<[number, string]>([[10, '225'], [20, '600']])('pages %i wheels per frame without losing or repeating a row', async (perFrame, powerW) => {
    const params = { maxWheelsetsPerFrame: String(perFrame), powerW }
    const keys = (rows: RecommendPipelineResult['combos']) => rows.map(row => `${row.frame.id}|${row.wheelset?.key}`)
    const paged: string[] = []
    for (let offset = 0; offset <= RECOMMEND_MAX_OFFSET; offset += RECOMMEND_MAX_LIMIT) {
      const log: SimulateLog = []
      const page = await runRecommendPipeline(fakeEvent(), query({ ...params, offset: String(offset) }), loggedRide(reverseKom(), log))
      expect(log.length, `simulations at offset ${offset}`).toBeLessThanOrEqual(RECOMMEND_MAX_SIMULATIONS)
      expect(page.combos.length, `rows at offset ${offset}`).toBe(RECOMMEND_MAX_LIMIT)
      paged.push(...keys(page.combos))
      if (!page.pagination.hasMore) break
    }
    expect(new Set(paged).size).toBe(paged.length)
    const whole = await runRecommendPipeline(fakeEvent(), { ...query(params), options: { ...query(params).options, page: { offset: 0, limit: 10_000 } } }, reverseKom())
    expect([...paged].sort()).toEqual(keys(whole.combos).slice(0, paged.length).sort())
  }, 60_000)

  it('stops offering more where the next page is past the last offset', async () => {
    const page = async (offset: number) => (await runRecommendPipeline(fakeEvent(), query({ search: 'a', offset: String(offset) }), segmentRide([]))).pagination
    expect(await page(RECOMMEND_MAX_OFFSET - RECOMMEND_MAX_LIMIT)).toMatchObject({ returned: 9, hasMore: true })
    expect(await page(RECOMMEND_MAX_OFFSET)).toMatchObject({ returned: 9, hasMore: false })
  })

  it('lists a search\'s frame-name matches before its wheel-only ones on every page', async () => {
    // One frame is named Cadex, and six wheelsets are.
    const rows: { byName: boolean, sec: number }[] = []
    for (let offset = 0; offset < 108; offset += RECOMMEND_MAX_LIMIT) {
      const { combos } = await runRecommendPipeline(fakeEvent(), query({ search: 'cadex', offset: String(offset) }), segmentRide([]))
      rows.push(...combos.map(combo => ({ byName: matchesSearch('cadex', combo.frame.name), sec: combo.finishTimeSec! })))
    }
    const names = rows.filter(row => row.byName).length
    expect(names).toBeGreaterThan(9)
    expect(names).toBeLessThan(rows.length)
    expect(rows.map(row => row.byName)).toEqual(rows.map((_, index) => index < names))
    for (const group of [rows.slice(0, names), rows.slice(names)]) {
      expect(group.map(row => row.sec)).toEqual(group.map(row => row.sec).sort((a, b) => a - b))
    }
  }, 30_000)

  it.each<[string, Record<string, string>, () => RecommendRide]>([
    ['the API\'s defaults on a sprint', {}, reverseKom],
    ['every category on a route', { includeHalo: 'true', verifiedOnly: 'false' }, () => rideForRoute(route)],
    ['race notes on a climb', { draftMode: 'race', category: 'standard', includeHalo: 'false', maxWheelsetsPerFrame: '1', owned: JSON.stringify(Object.fromEntries(getFrames().slice(0, 30).map(f => [f.id, 5]))) }, () => rideForRoute(climbRoute)]
  ])('simulates no more than the limit: %s', async (_, params, ride) => {
    const log: SimulateLog = []
    await runRecommendPipeline(fakeEvent(), query(params), loggedRide(ride(), log))
    expect(log.length).toBeLessThanOrEqual(RECOMMEND_MAX_SIMULATIONS)
  })

  const massOf = ({ frame, wheelset }: SimulateComboOptions) => equipmentPhysics(frame, wheelset).bikeMassKg

  it('leaves out the setups the rider cannot get to the end, without failing', async () => {
    const heavy = (options: SimulateComboOptions) => massOf(options) > 8.5
    const result = await runRecommendPipeline(fakeEvent(), query({ maxWheelsetsPerFrame: '1', category: 'standard' }), stallingRide(segmentRide([]), heavy))
    expect(result.combos).toHaveLength(RECOMMEND_MAX_LIMIT)
    for (const combo of result.combos) expect(equipmentPhysics(combo.frame, combo.wheelset).bikeMassKg).toBeLessThanOrEqual(8.5)
  })

  const lightestGravel = Math.min(...getFrames().filter(frame => frame.category === 'gravel')
    .flatMap(frame => getWheelsets().filter(w => w.crrClass !== 'road').map(wheelset => equipmentPhysics(frame, wheelset).bikeMassKg)))

  it.each<[string, Record<string, string>, (options: SimulateComboOptions) => boolean]>([
    ['nothing at all', {}, () => true],
    // Lighter road and TT bikes still finish, but none the filters show.
    ['nothing the filters allow', { category: 'gravel', verifiedOnly: 'false' }, options => massOf(options) >= lightestGravel]
  ])('stalls where %s can finish', async (_, params, stalls) => {
    await expect(runRecommendPipeline(fakeEvent(), query(params), stallingRide(segmentRide([]), stalls)))
      .rejects.toThrow(RouteSimulationStallError)
  })

  it('answers without a solo figure where only the solo run cannot finish', async () => {
    const result = await runRecommendPipeline(fakeEvent(), query({ draftMode: 'race' }),
      stallingRide(segmentRide([]), options => options.draft.setting.mode === 'solo'))
    expect(result.combos).toHaveLength(RECOMMEND_MAX_LIMIT)
    expect(result.physics?.race?.soloFinishTimeSec).toBeUndefined()
  })
})
