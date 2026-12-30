import { describe, expect, it } from 'vitest'
import { getFrames, getRouteBySlug } from '../../shared/utils/catalog'
import { classifyBikeFrame } from '../../shared/utils/classifyBikeFrame'
import { resolveDraft, simulateRoute } from '../../shared/utils/physics'
import { rideForRoute } from '../../shared/utils/recommendRide'
import { DEFAULT_SITE_FLAGS } from '../../shared/utils/siteFlags'
import { targetEfforts } from '../../shared/utils/targetEfforts'
import { getWheelsets } from '../../shared/utils/wheelsets'
import type { CompareResult, TargetSearch } from '../../shared/types/compare'
import { comboPhysicsKey } from '../../shared/utils/physics/simulatedOrdering'
import { quickestIndex, targetCandidates, targetTimer } from '../../shared/utils/targetSearch'
import { compareRouteQuerySchema, recommendRouteQuerySchema } from './apiQuerySchemas'
import { rankRideForQuery } from './rankRide'
import { compareSetups } from './setupComparison'

const route = getRouteBySlug('road-to-sky')!
const rider = { weightKg: 75, heightCm: 180, powerW: 250 }
const ride = rideForRoute(route)
const climb = targetEfforts(ride).find(t => t.kind === 'climb')!
const finish = 'f:300'

const measured = getFrames().filter(f => f.category === 'standard' && !f.hasFixedWheels && f.confidence === 'measured')
const roadWheels = getWheelsets().filter(w => w.crrClass === 'road' && w.confidence === 'measured')
const garageFrames = measured.filter((_, i) => i % 9 === 0).slice(0, 5)
const garageWheels = roadWheels.filter((_, i) => i % 4 === 0).slice(0, 8)
const garage = {
  ownedOnly: 'true',
  owned: JSON.stringify(Object.fromEntries(garageFrames.map(f => [f.id, 2]))),
  ownedWheels: JSON.stringify(garageWheels.map(w => w.key))
}

function ask(params: Record<string, string | number>) {
  const request = (extra: Record<string, string> = {}) => compareSetups(route, compareRouteQuerySchema.parse({ ...rider, ...params, ...extra }))
  const response = request()
  if (response.status !== 'search') return response
  // As the browser does, across the JSON boundary.
  const search = JSON.parse(JSON.stringify(response.search)) as TargetSearch
  const candidates = targetCandidates(search)
  return request({ fastest: candidates[quickestIndex(candidates.map(targetTimer(search)))]!.id })
}

function ok(response: ReturnType<typeof ask>): CompareResult {
  if (response.status !== 'ok') throw new Error(response.status === 'problem' ? `problem: ${response.problem}` : 'search not accepted')
  return response
}

const id = (frameId: number, wheelKey: string) => `${frameId}:${wheelKey}`

/** Every Garage pairing over one stretch, timed one by one. */
function exhaustive(fromM: number, toM: number) {
  const { timeSplits } = ride.prepare(simulateRoute, rider)
  const draft = resolveDraft({ mode: 'solo' }, ride.planGeometry(), rider)
  return garageFrames.flatMap(frame => garageWheels.map((wheelset) => {
    const [from, to] = timeSplits!({ frame: classifyBikeFrame(frame, 2), wheelset, draft }, [fromM, toM], toM).elapsedSec
    return { id: id(frame.id, wheelset.key), seconds: to! - from! }
  })).sort((a, b) => a.seconds - b.seconds)
}

describe('compareSetups', () => {
  it('suggests the Ranking\'s winner as A and the quickest of every pairing on the target as B', async () => {
    const result = ok(ask({ ...garage, target: climb.id }))
    const outcome = await rankRideForQuery(
      { kind: 'route', route },
      recommendRouteQuerySchema.parse({ ...rider, ...garage }),
      { killSwitches: DEFAULT_SITE_FLAGS.killSwitches }
    )
    const rank1 = outcome.status === 'answer' ? outcome.ranking.combos[0]! : undefined

    expect(result.mode).toBe('suggested')
    expect(result.a.id).toBe(id(rank1!.frame.id, rank1!.wheelset!.key))
    expect(result.a.finishSec).toBeCloseTo(rank1!.finishTimeSec!, 6)
    expect(result.b.targetSec).toBeCloseTo(exhaustive(climb.fromM, climb.toM)[0]!.seconds, 6)
    expect(result.targetGapSec).toBeCloseTo(result.b.targetSec - result.a.targetSec, 9)
    expect(result.targetGapSec).toBeLessThanOrEqual(0)
  })

  it('finds the quickest on a short Finish target among all garage pairings', () => {
    const result = ok(ask({ ...garage, target: finish }))
    const totalM = ride.totals.distanceKm * 1000

    expect(result.b.targetSec).toBeLessThanOrEqual(exhaustive(totalM - 300, totalM)[0]!.seconds + 1e-6)
  })

  it('breaks the gap into stretches that add up to the gap at the Finish', () => {
    const [first, second] = [id(garageFrames[0]!.id, garageWheels[0]!.key), id(garageFrames[1]!.id, garageWheels[1]!.key)]
    const result = ok(ask({ ...garage, target: climb.id, a: first, b: second }))

    expect(result.mode).toBe('manual')
    expect([result.a.id, result.b.id]).toEqual([first, second])
    expect(result.rows.reduce((sum, row) => sum + row.gapSec, 0)).toBeCloseTo(result.finishGapSec, 6)
    expect(result.finishGapSec).toBeCloseTo(result.b.finishSec - result.a.finishSec, 6)
    expect(result.rows.map(row => row.fromM)).toContain(climb.fromM)
    expect(result.points.at(-1)!.gapSec).toBeCloseTo(result.finishGapSec, 6)
    expect(result.points[0]).toEqual({ atM: 0, gapSec: 0 })
  })

  it('samples the target finely enough to chart it on its own', () => {
    const only = id(garageFrames[0]!.id, garageWheels[0]!.key)
    const result = ok(ask({ ...garage, target: finish, a: only, b: id(garageFrames[1]!.id, garageWheels[1]!.key) }))
    const totalM = ride.totals.distanceKm * 1000

    expect(result.points.filter(point => point.atM >= totalM - 300).length).toBeGreaterThan(30)
  })

  it('names one setup twice when the whole-Ride winner also wins the target', () => {
    const [frame, wheel] = [garageFrames[0]!, garageWheels[0]!]
    const other = garageWheels.map(w => w).find(w => ok(ask({ ...garage, target: climb.id, a: id(frame.id, wheel.key), b: id(frame.id, w.key) })).finishGapSec > 1)!
    const result = ok(ask({
      target: climb.id, ownedOnly: 'true',
      owned: JSON.stringify({ [frame.id]: 2 }),
      ownedWheels: JSON.stringify([wheel.key, other.key])
    }))

    expect(result.b.id).toBe(result.a.id)
    expect(result.targetGapSec).toBe(0)
  })

  it('compares wheels on an Assigned bike alone', () => {
    const result = ok(ask({ target: climb.id, frameId: garageFrames[0]!.id }))

    expect(result.options.frames.map(f => f.frameId)).toEqual([garageFrames[0]!.id])
    expect(result.options.frames[0]!.source).toBe('supplied')
    expect(result.b.frameId).toBe(result.a.frameId)
  })

  it('says a single eligible setup cannot be compared', () => {
    const response = ask({
      target: finish, ownedOnly: 'true',
      owned: JSON.stringify({ [garageFrames[0]!.id]: 2 }),
      ownedWheels: JSON.stringify([garageWheels[0]!.key])
    })

    expect(response).toMatchObject({ status: 'problem', problem: 'too-few' })
  })

  it('refuses a setup the rules do not allow instead of swapping it', () => {
    const gravel = getWheelsets().find(w => w.crrClass === 'gravel')!
    const response = ask({ ...garage, target: finish, a: id(garageFrames[0]!.id, garageWheels[0]!.key), b: id(garageFrames[0]!.id, gravel.key) })

    expect(response).toMatchObject({ status: 'problem', problem: 'invalid-setup', sides: ['b'] })
  })

  it('discloses the Garage fallback', () => {
    const result = ok(ask({ target: finish, ownedOnly: 'true', frameId: garageFrames[0]!.id, ownedWheels: JSON.stringify([garageWheels[0]!.key, garageWheels[1]!.key]) }))

    expect(result.options.garageFallback).toEqual({ frames: true, wheels: false })
  })

  it('does not time a target this Ride does not have', () => {
    expect(ask({ target: 'c:no-such-climb:1' })).toMatchObject({ status: 'problem', problem: 'target-unavailable' })
  })

  it('asks for the search until it is told an eligible fastest setup', () => {
    const gravel = getWheelsets().find(w => w.crrClass === 'gravel')!
    for (const fastest of [undefined, id(garageFrames[0]!.id, gravel.key)]) {
      const response = compareSetups(route, compareRouteQuerySchema.parse({ ...rider, ...garage, target: finish, ...(fastest && { fastest }) }))
      expect(response.status).toBe('search')
    }
  })

  it('times a short Finish target in a worker as the displayed result does', () => {
    const douce = getRouteBySlug('douce-france')!
    const venge = getFrames().find(f => f.name === 'Specialized Venge S-Works 2019')!
    const filante = getFrames().find(f => f.name === 'Wilier Filante SLR ID2 Team')!
    const alpinist = getWheelsets().find(w => w.name === 'Roval Alpinist CLX')!
    const [a, b] = [id(venge.id, alpinist.key), id(filante.id, alpinist.key)]
    const params = { ...rider, target: finish, ownedOnly: 'true', owned: JSON.stringify({ [venge.id]: 0, [filante.id]: 0 }), ownedWheels: JSON.stringify([alpinist.key]) }
    const compare = (extra: Record<string, string> = {}) => compareSetups(douce, compareRouteQuerySchema.parse({ ...params, ...extra }))

    const suggested = compare()
    if (suggested.status !== 'search') throw new Error(suggested.status)
    const timer = targetTimer(suggested.search)
    const candidates = targetCandidates(suggested.search)
    const shown = ok(compare({ a, b }))

    for (const setup of [shown.a, shown.b]) {
      expect(timer(candidates.find(c => c.id === setup.id)!)).toBeCloseTo(setup.targetSec, 9)
    }
  })

  it.each(['a', 'b'] as const)('keeps the one setup a link names as %s and asks for the other', (side) => {
    const only = id(garageFrames[0]!.id, garageWheels[0]!.key)
    const response = ask({ ...garage, target: finish, [side]: only })

    expect(response).toMatchObject({ status: 'problem', problem: 'invalid-setup', sides: [side === 'a' ? 'b' : 'a'] })
  })

  it.each(['nonsense', '1:', ':'])('asks for replacements for the unreadable setup %s', (bad) => {
    expect(ask({ ...garage, target: finish, a: bad })).toMatchObject({ status: 'problem', problem: 'invalid-setup', sides: ['a', 'b'] })
  })

  it('offers no frame that none of the Garage wheels fit, keeping built-in wheels', () => {
    const gravelFrame = getFrames().find(f => f.category === 'gravel' && !f.hasFixedWheels)!
    const fixed = getFrames().find(f => f.hasFixedWheels && f.category !== 'tt')!
    const result = ok(ask({
      target: finish, ownedOnly: 'true',
      owned: JSON.stringify({ [gravelFrame.id]: 0, [fixed.id]: 0, [garageFrames[0]!.id]: 0 }),
      ownedWheels: JSON.stringify([garageWheels[0]!.key])
    }))

    expect(result.options.frames.map(f => f.frameId).sort()).toEqual([fixed.id, garageFrames[0]!.id].sort())
  })

  describe('under a Directed search', () => {
    const rank1 = async (params: Record<string, string>) => {
      const outcome = await rankRideForQuery(
        { kind: 'route', route },
        recommendRouteQuerySchema.parse({ ...rider, ...params, maxWheelsetsPerFrame: 1 }),
        { killSwitches: DEFAULT_SITE_FLAGS.killSwitches }
      )
      if (outcome.status !== 'answer') throw new Error(outcome.status)
      const { frame, wheelset } = outcome.ranking.combos[0]!
      return id(frame.id, wheelset!.key)
    }

    it('reaches the Colourway the Ranking does, in both modes', async () => {
      const hidden = getFrames().find(f => f.name === 'Canyon Aeroad CFR Alpecin Premier-Tech')!
      const params = { search: 'alpecin premier' }
      const response = compareSetups(route, compareRouteQuerySchema.parse({ ...rider, ...params, target: finish }))
      if (response.status !== 'search') throw new Error(response.status)
      expect(response.options.frames.map(f => f.frameId)).toEqual([hidden.id])
      expect(response.search.incumbent).toBe(await rank1(params))

      const manual = ok(ask({ ...params, target: finish, a: response.search.incumbent, b: response.search.incumbent }))
      expect(manual.a.frameId).toBe(hidden.id)
    })

    it('narrows a wheel search to the matching pairings, with A the Ranking\'s rank 1', async () => {
      const wheel = garageWheels[1]!
      const params = { ...garage, search: wheel.name }
      const result = ok(ask({ ...params, target: climb.id }))

      expect(result.a.id).toBe(await rank1(params))
      expect(result.b.wheelsetName).toBe(wheel.name)
      expect(result.options.search).toBe(wheel.name.toLowerCase())
      expect(result.options.wheels.map(w => w.name)).toEqual([wheel.name])

      const outside = id(garageFrames[0]!.id, garageWheels[0]!.key)
      expect(ask({ ...params, target: finish, a: result.a.id, b: outside }))
        .toMatchObject({ status: 'problem', problem: 'invalid-setup', sides: ['b'] })
    })
  })

  it('searches every distinct pairing of a pool far larger than a sample', () => {
    const frames = measured.slice(0, 20)
    const wheels = roadWheels.slice(0, 15)
    const large = {
      ownedOnly: 'true',
      owned: JSON.stringify(Object.fromEntries(frames.map(f => [f.id, 2]))),
      ownedWheels: JSON.stringify(wheels.map(w => w.key))
    }
    const response = compareSetups(route, compareRouteQuerySchema.parse({ ...rider, ...large, target: finish }))
    if (response.status !== 'search') throw new Error(response.status)
    const candidates = targetCandidates(response.search)
    const pairs = response.search.frames.flatMap(frame => wheels.map(wheelset => ({ frame, wheelset })))
    expect(new Set(candidates.map(comboPhysicsKey))).toEqual(new Set(pairs.map(comboPhysicsKey)))
    expect(candidates.length).toBeGreaterThan(100)

    const totalM = ride.totals.distanceKm * 1000
    const { timeSplits } = ride.prepare(simulateRoute, rider)
    const draft = resolveDraft({ mode: 'solo' }, ride.planGeometry(), rider)
    const every = pairs.map(({ frame, wheelset }) => {
      const [from, to] = timeSplits!({ frame, wheelset, draft }, [totalM - 300, totalM], totalM).elapsedSec
      return to! - from!
    })
    expect(ok(ask({ ...large, target: finish })).b.targetSec).toBeCloseTo(Math.min(...every), 6)
  }, 60_000)
})
