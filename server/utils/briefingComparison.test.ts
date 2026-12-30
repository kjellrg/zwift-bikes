import type { H3Event } from 'h3'
import { describe, expect, it, vi } from 'vitest'
import { getFrames, getRouteBySlug } from '../../shared/utils/catalog'
import { buildRecommendQuery, DEFAULT_RIDER_INPUTS } from '../../shared/utils/recommendQuery'
import type { RiderInputs } from '../../shared/utils/recommendQuery'
import { DEFAULT_SITE_FLAGS } from '../../shared/utils/siteFlags'
import { getWheelsets } from '../../shared/utils/wheelsets'
import { recommendRouteQuerySchema } from './apiQuerySchemas'
import { rankRideForQuery } from './rankRide'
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
  briefing?: boolean
}

/** Asks exactly as a route page does: its Ride and rider, through the query and the endpoint's schema. */
async function ask({ inputs, assigned, extra, event, briefing = true }: Ask = {}) {
  const query = buildRecommendQuery({ ...DEFAULT_RIDER_INPUTS, ...inputs }, {
    course: { kind: 'route', slug: route.slug },
    briefing,
    assignedBike: assigned ? { frameId: frame(assigned).id, name: assigned } : undefined
  })
  const outcome = await rankRideForQuery(
    { kind: 'route', route },
    recommendRouteQuerySchema.parse({ ...query, ...extra }),
    { killSwitches: DEFAULT_SITE_FLAGS.killSwitches, event }
  )
  if (outcome.status !== 'answer') throw new Error(outcome.message)
  return outcome.ranking
}

function available(comparison: Awaited<ReturnType<typeof ask>>['briefingComparison']) {
  if (comparison?.garage.status !== 'available') throw new Error(`no Garage setup: ${comparison?.garage.status}`)
  return comparison.garage
}

describe('the Briefing comparison in the recommend response', () => {
  it('pairs rank 1 of the eligible Ranking with the best setup in the Garage', async () => {
    const ranking = await ask()
    const fieldable = await ask({ inputs: { ...slowGarage, myBikesOnly: true } })
    const { briefingComparison } = await ask({ inputs: slowGarage })
    const garage = available(briefingComparison)

    expect(briefingComparison!.best).toMatchObject({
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
    expect(garage.gapSec).toBe(garage.setup.finishTimeSec - briefingComparison!.best!.finishTimeSec)
    expect(garage.gapSec).toBeGreaterThan(0)
    expect(garage.sameAsBest).toBe(false)
  })

  it('is left out unless asked for, and leaves the Ranking as it was', async () => {
    const hidden = await ask({ inputs: slowGarage, briefing: false })
    const shown = await ask({ inputs: slowGarage })
    const { briefingComparison, ...rest } = shown
    expect(briefingComparison).toBeDefined()
    expect(hidden.briefingComparison).toBeUndefined()
    expect(rest).toEqual(hidden)
  })

  it('does not move with the Directed search, the page size or "My bikes only"', async () => {
    const { briefingComparison } = await ask({ inputs: slowGarage })
    for (const asked of [
      { inputs: { ...slowGarage, search: slowFrame.name.toLowerCase() } },
      { inputs: { ...slowGarage, search: 'nothing is called this' } },
      { inputs: { ...slowGarage, myBikesOnly: true } },
      { inputs: slowGarage, extra: { limit: 1, maxWheelsetsPerFrame: 3 } }
    ]) {
      expect((await ask(asked)).briefingComparison).toEqual(briefingComparison)
    }
  })

  it('answers only the first page, and nothing without a rider', async () => {
    expect((await ask({ extra: { offset: 9 } })).briefingComparison).toBeUndefined()
    expect((await ask({ extra: { weightKg: '', heightCm: '', powerW: '' } })).briefingComparison).toBeUndefined()
  })

  it('shows an owned winner as one setup, with no gap', async () => {
    const { best } = (await ask()).briefingComparison!
    const wheel = getWheelsets().find(w => w.name === best!.wheelsetName)!
    const { briefingComparison } = await ask({ inputs: { owned: { [best!.frameId]: 5 }, ownedWheels: { [wheel.key]: true } } })
    const garage = available(briefingComparison)
    expect(garage).toMatchObject({ gapSec: 0, sameAsBest: true })
    expect(garage.setup).toEqual(briefingComparison!.best)
    expect(garage.setup).toMatchObject({ frameSource: 'owned', wheelSource: 'owned' })
  })

  it('keeps its own baseline, with a negative gap, when the Garage beats it', async () => {
    const winner = (await ask()).briefingComparison!.best!
    const wheel = getWheelsets().find(w => w.name === winner.wheelsetName)!
    // Estimated far too slow, the winner falls outside what the baseline simulates.
    misestimated.setup = `${winner.frameId}:${wheel.key}`
    try {
      const alone = (await ask()).briefingComparison!.best!
      const { briefingComparison } = await ask({ inputs: { owned: { [winner.frameId]: 5 }, ownedWheels: { [wheel.key]: true } } })
      const garage = available(briefingComparison)

      expect(briefingComparison!.best).toEqual({ ...alone, frameSource: briefingComparison!.best!.frameSource, wheelSource: briefingComparison!.best!.wheelSource })
      expect(garage.setup).toMatchObject({ frameId: winner.frameId, wheelsetName: wheel.name, finishTimeSec: winner.finishTimeSec })
      expect(garage.gapSec).toBe(winner.finishTimeSec - alone.finishTimeSec)
      expect(garage.gapSec).toBeLessThan(0)
      expect(garage.sameAsBest).toBe(false)
    } finally {
      misestimated.setup = ''
    }
  })

  it('never takes Garage fallback for ownership', async () => {
    const garageFor = async (inputs: Partial<RiderInputs>) => (await ask({ inputs: { ...inputs, myBikesOnly: true } })).briefingComparison!.garage
    expect(await garageFor({})).toEqual({ status: 'empty' })
    expect(await garageFor({ owned: slowGarage.owned })).toEqual({ status: 'missing-parts', missing: ['wheels'] })
    expect(await garageFor({ ownedWheels: slowGarage.ownedWheels })).toEqual({ status: 'missing-parts', missing: ['frame'] })
    expect(await garageFor({ owned: slowGarage.owned, ownedWheels: { [gravelWheel.key]: true } })).toEqual({ status: 'no-eligible' })
  })

  it('keeps a Halo bike the rider owns eligible on both sides while Halo bikes are hidden', async () => {
    const baracchi = frame('Cervelo Baracchi')
    const { briefingComparison } = await ask({ inputs: { bikeCategory: 'all', owned: { [baracchi.id]: 5 } } })
    const garage = available(briefingComparison)
    expect(garage.setup.frameId).toBe(baracchi.id)
    expect(briefingComparison!.best!.finishTimeSec).toBeLessThanOrEqual(garage.setup.finishTimeSec)
  })

  it('needs no ownership for built-in wheels', async () => {
    const blade = frame('Cannondale R4000 Roller Blade')
    const { briefingComparison } = await ask({ inputs: { includeHaloBikes: true, owned: { [blade.id]: 5 } } })
    const { setup } = available(briefingComparison)
    expect(setup).toMatchObject({ frameId: blade.id, frameSource: 'owned', wheelSource: 'built-in' })
    expect(setup.wheelsetName).toBeUndefined()
  })

  it('supplies the Assigned bike, at the rider\'s own stage, but not its selectable wheels', async () => {
    const assigned = slowFrame.name
    expect((await ask({ assigned })).briefingComparison!.garage).toEqual({ status: 'empty' })

    const { briefingComparison } = await ask({ assigned, inputs: slowGarage })
    expect(briefingComparison!.best!.frameId).toBe(slowFrame.id)
    expect(available(briefingComparison).setup).toMatchObject({ frameSource: 'supplied', wheelSource: 'owned', upgradeStage: 2, wheelsetName: slowWheel.name })

    const fixed = (await ask({ assigned: 'Cannondale R4000 Roller Blade' })).briefingComparison!
    expect(fixed.best).toMatchObject({ frameSource: 'supplied', wheelSource: 'built-in' })
    expect(available(fixed)).toMatchObject({ gapSec: 0, sameAsBest: true })
  })

  it('keeps race rules and filters on both sides, and reports no eligible baseline', async () => {
    const ttFrame = getFrames().find(f => f.category === 'tt' && f.confidence === 'measured')!
    const owningTt = { ...slowGarage, bikeCategory: 'all' as const, owned: { [ttFrame.id]: 5 } }
    const barred = (await ask({ inputs: owningTt, extra: { excludeTT: 'true' } })).briefingComparison!
    expect(barred.garage).toEqual({ status: 'no-eligible' })
    expect(getFrames().find(f => f.id === barred.best!.frameId)!.category).not.toBe('tt')

    const none = (await ask({ inputs: { ...slowGarage, bikeCategory: 'gravel' } })).briefingComparison!
    expect(none).toEqual({ best: null, garage: { status: 'no-eligible' } })
  })

  it('costs no extra integration when the Ranking already timed both winners', async () => {
    const sims = async (briefing: boolean, inputs: Partial<RiderInputs>) => {
      const event = { path: '/api/recommend/test', context: {} } as unknown as H3Event
      startRequestTiming(event)
      await ask({ inputs, briefing, event })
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
    const query = buildRecommendQuery({ ...DEFAULT_RIDER_INPUTS, owned, ownedWheels, bikeCategory: 'all' }, { course: { kind: 'route', slug: route.slug }, briefing: true })
    const url = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)])).toString()
    console.info(`full Garage: owned ${query.owned!.length}, ownedWheels ${query.ownedWheels!.length}, URL ${url.length} chars`)
    // The schema's own 5000-character caps, and Cloudflare's 16 KB URL limit.
    expect(recommendRouteQuerySchema.safeParse(query).success).toBe(true)
    expect(url.length).toBeLessThan(16_000)
    const { briefingComparison } = await ask({ inputs: { owned, ownedWheels, bikeCategory: 'all' } })
    expect(available(briefingComparison)).toMatchObject({ gapSec: 0, sameAsBest: true })
  })
})
