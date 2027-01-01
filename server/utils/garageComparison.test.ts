import type { H3Event } from 'h3'
import type { ClassifiedBikeFrame, ComboScore } from '../../shared/types/catalog'
import { describe, expect, it, vi } from 'vitest'
import { getFrames, getRouteBySlug } from '../../shared/utils/catalog'
import { getSegmentSummary } from '../../shared/utils/routeSegments'
import { classifyBikeFrame } from '../../shared/utils/classifyBikeFrame'
import { resolveDraft } from '../../shared/utils/physics/draft'
import { RouteSimulationStallError, simulateRoute } from '../../shared/utils/physics/simulator'
import { estimateFinishTimeSec } from '../../shared/utils/finishTime'
import { rideForRoute } from '../../shared/utils/recommendRide'
import { buildRecommendQuery, DEFAULT_RIDER_INPUTS } from '../../shared/utils/recommendQuery'
import type { RiderInputs } from '../../shared/utils/recommendQuery'
import { DEFAULT_SITE_FLAGS } from '../../shared/utils/siteFlags'
import { getWheelsets } from '../../shared/utils/wheelsets'
import { recommendRouteQuerySchema, recommendSegmentQuerySchema } from './apiQuerySchemas'
import { compareWithGarage, type GarageComparisonInput } from './garageComparison'
import { rankRideForQuery } from './rankRide'
import { rideClock } from './timedField'
import { getRequestTiming, startRequestTiming } from './timing'

// `frameId:wheelKey` of a setup the cheap estimate is made to get badly wrong.
const misestimated = vi.hoisted(() => ({ setup: '' }))
vi.mock('../../shared/utils/finishTime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../shared/utils/finishTime')>()
  return {
    ...actual,
    estimateFinishTimeSec: (...args: Parameters<typeof actual.estimateFinishTimeSec>) =>
      actual.estimateFinishTimeSec(...args) + (`${args[1].id}:${args[2]?.key}` === misestimated.setup ? 10_000 : 0)
  }
})

// How many integrations run before the rider stalls in one.
const stall = vi.hoisted(() => ({ after: Infinity, run: 0 }))
vi.mock('../../shared/utils/physics/simulator', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../shared/utils/physics/simulator')>()
  return {
    ...actual,
    simulateRoute: (...args: Parameters<typeof actual.simulateRoute>) => {
      if (stall.run++ >= stall.after) throw new actual.RouteSimulationStallError({ weightKg: 75, heightCm: 175, powerW: 100 }, 0.1, 1, 2)
      return actual.simulateRoute(...args)
    }
  }
})

/** A ride clock whose finish times a test makes up. */
const clockOf = (finishSec: (combo: ComboScore) => number) =>
  rideClock(setup => ({ finishSec: finishSec(setup as ComboScore), climbSec: [] }))

const route = getRouteBySlug('tempus-fugit')!
const frame = (name: string) => getFrames().find(entry => entry.name === name)!

// Deliberately slow equipment, so owning it leaves a gap to the baseline.
const roadFrames = getFrames().filter(f => f.category === 'standard' && !f.hasFixedWheels && f.confidence === 'measured')
const slowFrame = [...roadFrames].sort((a, b) => a.scores.aero - b.scores.aero)[0]!
const slowWheel = [...getWheelsets()].filter(w => w.crrClass === 'road' && w.confidence === 'measured')
  .sort((a, b) => a.scores.aero - b.scores.aero)[0]!
const gravelWheel = getWheelsets().find(w => w.crrClass === 'gravel')!
const slowGarage = { owned: { [slowFrame.id]: 2 }, ownedWheels: { [slowWheel.key]: true as const } }

interface Ask {
  inputs?: Partial<RiderInputs>
  assigned?: string
  extra?: Record<string, string | number>
  event?: H3Event
  /** Whether the comparison is asked for, whatever the Garage holds. */
  compare?: boolean
  on?: string
}

/** Asks as a route page does, through the query and the endpoint's schema, setting only `compareGarage` itself. */
async function ask({ inputs, assigned, extra, event, compare = true, on = route.slug }: Ask = {}) {
  const query = buildRecommendQuery({ ...DEFAULT_RIDER_INPUTS, ...inputs }, {
    course: { kind: 'route', slug: on },
    assignedBike: assigned ? { frameId: frame(assigned).id, name: assigned } : undefined
  })
  const outcome = await rankRideForQuery(
    { kind: 'route', route: getRouteBySlug(on)! },
    recommendRouteQuerySchema.parse({ ...query, compareGarage: String(compare), ...extra }),
    { killSwitches: DEFAULT_SITE_FLAGS.killSwitches, event }
  )
  if (outcome.status !== 'answer') throw new Error(outcome.message)
  return outcome.ranking
}

function available(comparison: Awaited<ReturnType<typeof ask>>['garageComparison']) {
  if (comparison?.garage.status !== 'available') throw new Error(`no Garage setup: ${comparison?.garage.status}`)
  return comparison.garage
}

describe('the Garage comparison in the recommend response', () => {
  it('pairs rank 1 of the eligible Ranking with the best setup in the Garage', async () => {
    const ranking = await ask()
    const fieldable = await ask({ inputs: { ...slowGarage, myBikesOnly: true } })
    const { garageComparison } = await ask({ inputs: slowGarage })
    const garage = available(garageComparison)

    expect(garageComparison!.best).toMatchObject({
      frameId: ranking.combos[0]!.frame.id,
      wheelsetName: ranking.combos[0]!.wheelset!.name,
      finishTimeSec: ranking.combos[0]!.finishTimeSec,
      frameSource: 'unowned',
      wheelSource: 'unowned',
      upgradeStage: 5
    })
    expect(garage.setup).toMatchObject({
      frameId: slowFrame.id,
      wheelsetName: slowWheel.name,
      finishTimeSec: fieldable.combos[0]!.finishTimeSec,
      frameSource: 'owned',
      wheelSource: 'owned',
      upgradeStage: 2
    })
    expect(garage.gapSec).toBe(garage.setup.finishTimeSec - garageComparison!.best!.finishTimeSec)
    expect(garage.gapSec).toBeGreaterThan(0)
    expect(garage.sameAsBest).toBe(false)
  })

  it('is left out unless asked for, and leaves the Ranking as it was', async () => {
    const hidden = await ask({ inputs: slowGarage, compare: false })
    const shown = await ask({ inputs: slowGarage })
    const { garageComparison, ...rest } = shown
    expect(garageComparison).toBeDefined()
    expect(hidden.garageComparison).toBeUndefined()
    expect(rest).toEqual(hidden)
  })

  it('does not move with the Directed search or the page size', async () => {
    const { garageComparison } = await ask({ inputs: slowGarage })
    for (const asked of [
      { inputs: { ...slowGarage, search: slowFrame.name.toLowerCase() } },
      { inputs: { ...slowGarage, search: 'nothing is called this' } },
      { inputs: slowGarage, extra: { limit: 1, maxWheelsetsPerFrame: 3 } }
    ]) {
      expect((await ask(asked)).garageComparison).toEqual(garageComparison)
    }
  })

  it('times the baseline at the top stage under "My garage only", and the Garage at its own', async () => {
    const everything = (await ask({ inputs: slowGarage })).garageComparison!
    const garageOnly = await ask({ inputs: { ...slowGarage, myBikesOnly: true } })
    expect(available(garageOnly.garageComparison).setup).toEqual(available(everything).setup)
    expect(garageOnly.garageComparison!.best).toMatchObject({ upgradeStage: 5 })

    // Whatever stage unowned bikes are assumed at.
    const low = { ...slowGarage, defaultUnownedLevel: 1 }
    expect((await ask({ inputs: low })).garageComparison!.best!.upgradeStage).toBe(1)
    const lowGarageOnly = (await ask({ inputs: { ...low, myBikesOnly: true } })).garageComparison!
    expect(lowGarageOnly.best).toEqual(garageOnly.garageComparison!.best)
  })

  it('counts an owned bike below the top stage at the top stage, under "My garage only"', async () => {
    const winner = (await ask()).garageComparison!.best!
    const wheel = getWheelsets().find(w => w.name === winner.wheelsetName)!
    const owning = (stage: number) => ({ owned: { [winner.frameId]: stage }, ownedWheels: { [wheel.key]: true as const }, myBikesOnly: true })

    const { garageComparison, combos } = await ask({ inputs: owning(3) })
    const garage = available(garageComparison)
    expect(garageComparison!.best).toMatchObject({ frameId: winner.frameId, upgradeStage: 5, finishTimeSec: winner.finishTimeSec, frameSource: 'owned' })
    expect(garage.setup).toMatchObject({ frameId: winner.frameId, upgradeStage: 3, finishTimeSec: combos[0]!.finishTimeSec })
    expect(garage.sameAsBest).toBe(false)
    expect(garage.split!.parts).toEqual([{ part: 'upgrades', sec: garage.gapSec }])
    expect(garage.split!.upgradeStage).toBe(5)

    expect(available((await ask({ inputs: owning(5) })).garageComparison)).toMatchObject({ gapSec: 0, sameAsBest: true })
  })

  it('leaves the Ranking as it was under "My garage only"', async () => {
    const inputs = { ...slowGarage, myBikesOnly: true }
    const { garageComparison, ...rest } = await ask({ inputs })
    expect(garageComparison).toBeDefined()
    expect(rest).toEqual(await ask({ inputs, compare: false }))
  })

  it('answers only the first page, and nothing without a rider', async () => {
    expect((await ask({ extra: { offset: 9 } })).garageComparison).toBeUndefined()
    expect((await ask({ extra: { weightKg: '', heightCm: '', powerW: '' } })).garageComparison).toBeUndefined()
  })

  it('shows an owned winner as one setup, with no gap', async () => {
    const { best } = (await ask()).garageComparison!
    const wheel = getWheelsets().find(w => w.name === best!.wheelsetName)!
    const { garageComparison } = await ask({ inputs: { owned: { [best!.frameId]: 5 }, ownedWheels: { [wheel.key]: true } } })
    const garage = available(garageComparison)
    expect(garage).toMatchObject({ gapSec: 0, sameAsBest: true })
    expect(garage.setup).toEqual(garageComparison!.best)
    expect(garage.setup).toMatchObject({ frameSource: 'owned', wheelSource: 'owned' })
  })

  it('keeps its own baseline, with a negative gap, when the Garage beats it', async () => {
    const winner = (await ask()).garageComparison!.best!
    const wheel = getWheelsets().find(w => w.name === winner.wheelsetName)!
    // Estimated far too slow, the winner falls outside what the baseline simulates.
    misestimated.setup = `${winner.frameId}:${wheel.key}`
    try {
      const alone = (await ask()).garageComparison!.best!
      const { garageComparison } = await ask({ inputs: { owned: { [winner.frameId]: 5 }, ownedWheels: { [wheel.key]: true } } })
      const garage = available(garageComparison)

      expect(garageComparison!.best).toEqual({ ...alone, frameSource: garageComparison!.best!.frameSource, wheelSource: garageComparison!.best!.wheelSource })
      expect(garage.setup).toMatchObject({ frameId: winner.frameId, wheelsetName: wheel.name, finishTimeSec: winner.finishTimeSec })
      expect(garage.gapSec).toBe(winner.finishTimeSec - alone.finishTimeSec)
      expect(garage.gapSec).toBeLessThan(0)
      expect(garage.sameAsBest).toBe(false)
      expect(garage.split).toBeUndefined()
    } finally {
      misestimated.setup = ''
    }
  })

  it('never takes Garage fallback for ownership', async () => {
    const garageFor = async (inputs: Partial<RiderInputs>) => (await ask({ inputs: { ...inputs, myBikesOnly: true } })).garageComparison!.garage
    expect(await garageFor({})).toEqual({ status: 'empty' })
    expect(await garageFor({ owned: slowGarage.owned })).toEqual({ status: 'missing-parts', missing: ['wheels'] })
    expect(await garageFor({ ownedWheels: slowGarage.ownedWheels })).toEqual({ status: 'missing-parts', missing: ['frame'] })
    expect(await garageFor({ owned: slowGarage.owned, ownedWheels: { [gravelWheel.key]: true } })).toEqual({ status: 'no-eligible' })
  })

  it('keeps a Halo bike the rider owns eligible on both sides while Halo bikes are hidden', async () => {
    const baracchi = frame('Cervelo Baracchi')
    const { garageComparison } = await ask({ inputs: { bikeCategory: 'all', owned: { [baracchi.id]: 5 } } })
    const garage = available(garageComparison)
    expect(garage.setup.frameId).toBe(baracchi.id)
    expect(garageComparison!.best!.finishTimeSec).toBeLessThanOrEqual(garage.setup.finishTimeSec)
  })

  it('needs no ownership for built-in wheels', async () => {
    const blade = frame('Cannondale R4000 Roller Blade')
    const { garageComparison } = await ask({ inputs: { includeHaloBikes: true, owned: { [blade.id]: 5 } } })
    const { setup } = available(garageComparison)
    expect(setup).toMatchObject({ frameId: blade.id, frameSource: 'owned', wheelSource: 'built-in' })
    expect(setup.wheelsetName).toBeUndefined()
  })

  it('supplies the Assigned bike, at the rider\'s own stage, but not its selectable wheels', async () => {
    const assigned = slowFrame.name
    expect((await ask({ assigned })).garageComparison!.garage).toEqual({ status: 'empty' })

    const { garageComparison } = await ask({ assigned, inputs: slowGarage })
    expect(garageComparison!.best!.frameId).toBe(slowFrame.id)
    expect(available(garageComparison).setup).toMatchObject({ frameSource: 'supplied', wheelSource: 'owned', upgradeStage: 2, wheelsetName: slowWheel.name })

    const fixed = (await ask({ assigned: 'Cannondale R4000 Roller Blade' })).garageComparison!
    expect(fixed.best).toMatchObject({ frameSource: 'supplied', wheelSource: 'built-in' })
    expect(available(fixed)).toMatchObject({ gapSec: 0, sameAsBest: true })
  })

  it('is the best where the rider\'s own wheels on a supplied frame are the best ones', async () => {
    const assigned = slowFrame.name
    const { best } = (await ask({ assigned })).garageComparison!
    const { garageComparison } = await ask({ assigned, inputs: { ownedWheels: { [best!.wheelKey!]: true } } })
    expect(available(garageComparison)).toMatchObject({ setup: { frameSource: 'supplied', wheelSource: 'owned' }, gapSec: 0, sameAsBest: true })
  })

  it('keeps race rules and filters on both sides, and reports no eligible baseline', async () => {
    const ttFrame = getFrames().find(f => f.category === 'tt' && f.confidence === 'measured')!
    const owningTt = { ...slowGarage, bikeCategory: 'all' as const, owned: { [ttFrame.id]: 5 } }
    const barred = (await ask({ inputs: owningTt, extra: { excludeTT: 'true' } })).garageComparison!
    expect(barred.garage).toEqual({ status: 'no-eligible' })
    expect(getFrames().find(f => f.id === barred.best!.frameId)!.category).not.toBe('tt')

    const none = (await ask({ inputs: { ...slowGarage, bikeCategory: 'gravel' } })).garageComparison!
    expect(none).toEqual({ best: null, garage: { status: 'no-eligible' } })
  })

  it('costs no extra integration when the Ranking already timed both winners', async () => {
    const sims = async (compare: boolean, inputs: Partial<RiderInputs>) => {
      const event = { path: '/api/recommend/test', context: {} } as unknown as H3Event
      startRequestTiming(event)
      await ask({ inputs, compare, event })
      return Number(getRequestTiming(event)!.meta.sims)
    }
    // An empty Garage: the baseline is the Ranking's own window and wheel checks.
    expect(await sims(true, {})).toBe(await sims(false, {}))
    // A search narrows the Ranking's window, so the baseline is timed for itself: bounded by one more ranking.
    expect(await sims(true, { ...slowGarage, search: 'tarmac' }) - await sims(false, { ...slowGarage, search: 'tarmac' })).toBeLessThanOrEqual(110)
  })

  it('fits a Garage holding everything into the request', async () => {
    const owned = Object.fromEntries(getFrames().map(f => [f.id, 5]))
    const ownedWheels = Object.fromEntries(getWheelsets().map(w => [w.key, true as const]))
    const query = buildRecommendQuery({ ...DEFAULT_RIDER_INPUTS, owned, ownedWheels, bikeCategory: 'all' }, { course: { kind: 'route', slug: route.slug } })
    const url = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)])).toString()
    console.info(`full Garage: owned ${query.owned!.length}, ownedWheels ${query.ownedWheels!.length}, URL ${url.length} chars`)
    // The schema's own 5000-character caps, and Cloudflare's 16 KB URL limit.
    expect(recommendRouteQuerySchema.safeParse(query).success).toBe(true)
    expect(url.length).toBeLessThan(16_000)
    const { garageComparison } = await ask({ inputs: { owned, ownedWheels, bikeCategory: 'all' } })
    expect(available(garageComparison)).toMatchObject({ gapSec: 0, sameAsBest: true })
  })
})

describe('the split of the gap', () => {
  const road = getFrames().filter(f => f.category === 'standard' && !f.hasFixedWheels && f.upgradeCurve)
  const [mine, theirs] = [road[0]!, road[1]!]
  const blade = frame('Cannondale R4000 Roller Blade')
  const plain = getFrames().find(f => f.category === 'standard' && !f.hasFixedWheels && !f.upgradeCurve)!
  const [slowWheels, quickWheels] = getWheelsets().filter(w => w.crrClass === 'road').slice(0, 2)

  const at = (base: ClassifiedBikeFrame, stage: number) => classifyBikeFrame(base, stage)

  /** A made-up clock: a second per number, so every part of a split is known. */
  function clock(frameSec: Record<number, number>, wheelSec: Record<string, number> = { [slowWheels!.key]: 10, [quickWheels!.key]: 0 }) {
    return ({ frame, wheelset }: ComboScore) =>
      1000 + frameSec[frame.id]! - (frame.upgradeCurve ? frame.level : 0) + (frame.hasFixedWheels ? 0 : wheelSec[wheelset!.key]!)
  }

  function compare(input: Partial<GarageComparisonInput> & Pick<GarageComparisonInput, 'frames' | 'estimate'>) {
    const { garage } = compareWithGarage({ route, wheelsets: [slowWheels!, quickWheels!], ownedStages: {}, ownedWheelKeys: new Set(), ...input })
    if (garage.status !== 'available') throw new Error(garage.status)
    return garage
  }

  const owning = (entry: ClassifiedBikeFrame, wheel = slowWheels!) => ({ ownedStages: { [entry.id]: entry.level }, ownedWheelKeys: new Set([wheel.key]) })
  const sum = (parts: { sec: number }[]) => parts.reduce((total, part) => total + part.sec, 0)
  const names = (parts: { part: string }[]) => parts.map(part => part.part)

  it('splits one bike into its wheels and upgrades, with no frame part', () => {
    const owned = at(mine, 3)
    const upgraded = { baselineFrames: [at(mine, 5)] }
    const both = compare({ frames: [owned], estimate: clock({ [mine.id]: 0 }), ...upgraded, ...owning(owned) })
    expect(both.split).toEqual({
      parts: [{ part: 'wheels', sec: 10 }, { part: 'upgrades', sec: 2 }], upgradeStage: 5
    })

    const stageOnly = compare({ frames: [owned], estimate: clock({ [mine.id]: 0 }), ...upgraded, ...owning(owned, quickWheels) })
    expect(stageOnly).toMatchObject({ sameAsBest: false, gapSec: 2, split: { parts: [{ part: 'upgrades', sec: 2 }], upgradeStage: 5 } })
  })

  it('counts wheels, then upgrades, then frame, and adds up to the gap', () => {
    const owned = at(mine, 3)
    const garage = compare({ frames: [owned, at(theirs, 5)], estimate: clock({ [mine.id]: 20, [theirs.id]: 0 }), ...owning(owned) })
    // Garage 1000+20-3+10, best 1000-5: 32 s apart.
    expect(garage.gapSec).toBe(32)
    expect(garage.split).toEqual({
      parts: [{ part: 'wheels', sec: 10 }, { part: 'upgrades', sec: 2 }, { part: 'frame', sec: 20 }],
      upgradeStage: 5
    })
    expect(sum(garage.split!.parts)).toBeCloseTo(garage.gapSec, 9)
  })

  it('has nothing to split when the Garage holds the best', () => {
    const owned = at(mine, 5)
    const garage = compare({ frames: [owned], estimate: clock({ [mine.id]: 0 }), ...owning(owned, quickWheels) })
    expect(garage).toMatchObject({ gapSec: 0, sameAsBest: true })
    expect(garage.split).toBeUndefined()
  })

  it('puts the whole gap on the wheels for the same frame, timing nothing more', () => {
    const owned = at(mine, 5)
    const timed: number[] = []
    const estimate = clock({ [mine.id]: 0 })
    const garage = compare({ frames: [owned], estimate, clock: clockOf((combo) => {
      timed.push(combo.frame.level)
      return estimate(combo)
    }), ...owning(owned) })
    expect(garage.split).toEqual({ parts: [{ part: 'wheels', sec: 10 }] })
    // The two setups, and no third.
    expect(timed.every(level => level === 5)).toBe(true)
  })

  it('gives the wheels nothing when the Garage already holds the quickest', () => {
    const owned = at(mine, 3)
    const garage = compare({ frames: [owned, at(theirs, 5)], estimate: clock({ [mine.id]: 20, [theirs.id]: 0 }), ...owning(owned, quickWheels) })
    expect(garage.split!.parts).toEqual([{ part: 'wheels', sec: 0 }, { part: 'upgrades', sec: 2 }, { part: 'frame', sec: 20 }])
  })

  it('has no wheels part for a Garage frame with built-in wheels', () => {
    const owned = at(blade, 0)
    const garage = compare({ frames: [owned, at(theirs, 5)], estimate: clock({ [blade.id]: 30, [theirs.id]: 0 }), ownedStages: { [blade.id]: 0 } })
    expect(names(garage.split!.parts)).not.toContain('wheels')
    expect(sum(garage.split!.parts)).toBeCloseTo(garage.gapSec, 9)
  })

  it('splits against a best with built-in wheels', () => {
    const owned = at(mine, 3)
    const garage = compare({ frames: [owned, at(blade, 5)], estimate: clock({ [mine.id]: 40, [blade.id]: 0 }), ...owning(owned) })
    expect(names(garage.split!.parts)).toEqual(['wheels', 'upgrades', 'frame'])
    expect(sum(garage.split!.parts)).toBeCloseTo(garage.gapSec, 9)
  })

  it('has no upgrades part at the stage already, or for a frame with no stages', () => {
    const owned = at(mine, 5)
    const full = compare({ frames: [owned, at(theirs, 5)], estimate: clock({ [mine.id]: 20, [theirs.id]: 0 }), ...owning(owned) })
    expect(names(full.split!.parts)).toEqual(['wheels', 'frame'])
    expect(full.split!.upgradeStage).toBeUndefined()

    const stageless = compare({ frames: [plain, at(theirs, 5)], estimate: clock({ [plain.id]: 20, [theirs.id]: 0 }), ...owning(plain) })
    expect(names(stageless.split!.parts)).toEqual(['wheels', 'frame'])
  })

  it('never upgrades down to a best timed at a lower stage', () => {
    const owned = at(mine, 3)
    const garage = compare({ frames: [owned, at(theirs, 1)], estimate: clock({ [mine.id]: 20, [theirs.id]: 0 }), ...owning(owned) })
    expect(names(garage.split!.parts)).toEqual(['wheels', 'frame'])
  })

  it('leaves only the wheels to an Assigned bike', () => {
    const owned = at(mine, 2)
    const garage = compare({ frames: [owned], assignedFrameId: mine.id, estimate: clock({ [mine.id]: 0 }), ...owning(owned) })
    expect(garage.split!.parts).toEqual([{ part: 'wheels', sec: 10 }])
  })

  it('keeps the sign of a frame that would beat the best once upgraded', () => {
    // As bought it is 3 s behind the best; at stage 5, 2 s ahead of it.
    const owned = at(mine, 0)
    const garage = compare({ frames: [owned, at(theirs, 5)], estimate: clock({ [mine.id]: 8, [theirs.id]: 10 }), ...owning(owned) })
    expect(garage.gapSec).toBe(13)
    expect(garage.split!.parts).toEqual([{ part: 'wheels', sec: 10 }, { part: 'upgrades', sec: 5 }, { part: 'frame', sec: -2 }])
  })

  it('loses only the split to a stall in one of its own timings', () => {
    const owned = at(mine, 3)
    const estimate = clock({ [mine.id]: 20, [theirs.id]: 0 })
    const garage = compare({ frames: [owned, at(theirs, 5)], estimate, clock: clockOf((combo) => {
      if (combo.frame.id === mine.id && combo.frame.level === 5) throw new RouteSimulationStallError({ weightKg: 75, heightCm: 175, powerW: 100 }, 0.1, 1, 2)
      return estimate(combo)
    }), ...owning(owned) })
    expect(garage.gapSec).toBe(32)
    expect(garage.split).toBeUndefined()
  })
})

describe('stages that are slower upgraded', () => {
  const disc = getWheelsets().find(w => w.name === 'Reserve Infinity Disc-set')!
  const holding = (name: string, stage: number) => ({ owned: { [frame(name).id]: stage }, ownedWheels: { [disc.key]: true as const } })

  // Stage 5 is slower than stage 4 for many frames on a flat course.
  it('leaves out an upgrades part that would not be faster', async () => {
    const { split, gapSec } = available((await ask({ inputs: holding('Specialized S-Works Tarmac SL8', 4) })).garageComparison)
    expect(split!.parts.map(part => part.part)).toEqual(['wheels', 'frame'])
    expect(split!.upgradeStage).toBeUndefined()
    expect(split!.parts.reduce((total, part) => total + part.sec, 0)).toBeCloseTo(gapSec, 6)
  })

  it('counts the same bike and wheels a stage short, and no slower, as the fastest already held', async () => {
    const inputs = { ...holding('Factor ONE 2026', 4), myBikesOnly: true }
    const garage = available((await ask({ inputs, on: 'twilight-harbor' })).garageComparison)
    expect(garage).toMatchObject({ gapSec: 0, sameAsBest: true })
  })

  // Directly, with two rivals and three wheels, so that every stage can be tried.
  it('never makes wheels or upgrades negative, and adds the parts up to the gap', () => {
    const rider = { weightKg: 75, heightCm: 175, powerW: 225 }
    const wheels = [disc, slowWheel, getWheelsets().find(w => w.name === 'Roval Rapide Sprint CLX')!]
    const bikes = ['Specialized S-Works Tarmac SL8', 'Specialized S-Works Tarmac SL9', 'Factor ONE 2026', slowFrame.name, 'Cannondale R4000 Roller Blade']
      .map(name => frame(name))
    const broken: string[] = []
    let splits = 0
    for (const on of ['tempus-fugit', 'twilight-harbor', 'road-to-sky']) {
      const ride = rideForRoute(getRouteBySlug(on)!)
      const { timeCombo } = ride.prepare(simulateRoute, rider)
      const draft = resolveDraft({ mode: 'solo' }, ride.planGeometry(), rider)
      const times = new Map<string, number>()
      const simulate = (combo: ComboScore) => {
        const key = `${combo.frame.id}:${combo.frame.level}:${combo.wheelset?.key}`
        if (!times.has(key)) times.set(key, timeCombo!({ frame: combo.frame, wheelset: combo.wheelset, draft }).finishSec)
        return times.get(key)!
      }
      const estimate = (combo: ComboScore) => estimateFinishTimeSec(ride.route, combo.frame, combo.wheelset, rider.weightKg, rider.heightCm, rider.powerW, ride.laps, draft.estimate)
      for (const mine of bikes) {
        for (let stage = 0; stage <= 5; stage++) {
          const held = classifyBikeFrame(mine, stage)
          for (const rival of bikes.filter(other => other !== mine)) {
            for (const wheel of wheels) {
              // Both sides at the rider's stages, and "My garage only" with its top-stage baseline.
              for (const baselineFrames of [undefined, [classifyBikeFrame(mine, 5), classifyBikeFrame(rival, 5)]]) {
                const { garage } = compareWithGarage({
                  route: ride.route, frames: [held, classifyBikeFrame(rival, 5)], baselineFrames, wheelsets: wheels,
                  ownedStages: { [mine.id]: stage }, ownedWheelKeys: new Set([wheel.key]), estimate, clock: clockOf(simulate)
                })
                if (garage.status !== 'available' || !garage.split) continue
                splits++
                const { parts } = garage.split
                const total = parts.reduce((sum, part) => sum + part.sec, 0)
                if (parts.some(part => part.part !== 'frame' && part.sec < 0) || Math.abs(total - garage.gapSec) > 1e-6) {
                  broken.push(`${on} ${mine.name} ${stage} v ${rival.name} ${wheel.name} ${JSON.stringify(parts)} of ${garage.gapSec}`)
                }
              }
            }
          }
        }
      }
    }
    expect(splits).toBeGreaterThan(500)
    expect(broken).toEqual([])
  }, 120_000)
})

describe('the comparison without the simulator, and with a stall in it', () => {
  it('compares and splits by the estimate under the legacy model', async () => {
    const legacy = { physics: 'legacy' }
    const ranking = await ask({ inputs: slowGarage, extra: legacy })
    expect(ranking.physics!.mode).toBe('legacy')
    const garage = available(ranking.garageComparison)
    expect(ranking.garageComparison!.best!.finishTimeSec).toBe(ranking.combos[0]!.finishTimeSec)
    expect(garage.gapSec).toBeGreaterThan(0)
    expect(garage.split!.parts.reduce((total, part) => total + part.sec, 0)).toBeCloseTo(garage.gapSec, 6)

    const garageOnly = (await ask({ inputs: { ...slowGarage, myBikesOnly: true }, extra: legacy })).garageComparison!
    expect(garageOnly.best).toMatchObject({ upgradeStage: 5 })
    expect(available(garageOnly).gapSec).toBeGreaterThan(0)
  })

  it('costs only the comparison when a stage-5 baseline timing stalls', async () => {
    const inputs = { ...slowGarage, myBikesOnly: true }
    const sims = async (compare: boolean) => {
      const event = { path: '/api/recommend/test', context: {} } as unknown as H3Event
      startRequestTiming(event)
      const ranking = await ask({ inputs, compare, event })
      return { ranking, count: Number(getRequestTiming(event)!.meta.sims) }
    }
    const without = await sims(false)
    // Every integration past the Ranking's own is the comparison's.
    stall.after = without.count
    stall.run = 0
    try {
      const { ranking } = await sims(true)
      expect(ranking.garageComparison).toBeUndefined()
      expect(ranking.combos).toEqual(without.ranking.combos)
    } finally {
      stall.after = Infinity
    }
  })
})

describe('the comparison on both endpoints', () => {
  it('splits a real gap into parts that add up to it', async () => {
    const { garageComparison } = await ask({ inputs: slowGarage })
    const { split, gapSec } = available(garageComparison)
    expect(split!.parts.map(part => part.part)).toEqual(['wheels', 'upgrades', 'frame'])
    expect(split!.upgradeStage).toBe(5)
    expect(split!.parts.reduce((total, part) => total + part.sec, 0)).toBeCloseTo(gapSec, 6)
  })

  it('answers a segment, asked with equipment in the Garage', async () => {
    const segment = getSegmentSummary('zwift-kom')!
    const askSegment = async (garage: Partial<RiderInputs>) => {
      const query = buildRecommendQuery({ ...DEFAULT_RIDER_INPUTS, ...garage }, { course: { kind: 'segment', slug: segment.slug } })
      const outcome = await rankRideForQuery({ kind: 'segment', segment }, recommendSegmentQuerySchema.parse(query), { killSwitches: DEFAULT_SITE_FLAGS.killSwitches })
      if (outcome.status !== 'answer') throw new Error(outcome.message)
      return { query, ranking: outcome.ranking }
    }
    const empty = await askSegment({})
    expect(empty.query.compareGarage).toBeUndefined()
    expect(empty.ranking.garageComparison).toBeUndefined()

    const filled = await askSegment(slowGarage)
    expect(filled.query.compareGarage).toBe('true')
    const { split, gapSec } = available(filled.ranking.garageComparison)
    expect(split!.parts.reduce((total, part) => total + part.sec, 0)).toBeCloseTo(gapSec, 6)
    expect(filled.ranking.combos).toEqual(empty.ranking.combos)
  })
})
