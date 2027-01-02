import { describe, expect, it } from 'vitest'
import { bikeFrames } from 'zwift-data'
import type { ComboScore } from '../../shared/types/catalog'
import type { ComboTiming } from '../../shared/types/recommendRide'
import type { RouteGeometry } from '../../shared/types/physics'
import { FRAME_SPEED_DATA } from '../../shared/data/frameSpeedData'
import { classifyBikeFrame } from '../../shared/utils/classifyBikeFrame'
import { simulateRoute } from '../../shared/utils/physics/simulator'
import { getFrames, getRoutesWithMeta } from '../../shared/utils/catalog'
import { comboPhysicsKey, equipmentPhysics, RouteSimulationStallError } from '../../shared/utils/physics'
import { matchesSearch, rankCombos } from '../../shared/utils/scoring'
import { getWheelsets } from '../../shared/utils/wheelsets'
import { rideClock, timedField, type FieldShape, type TimedRow } from './timedField'

const route = getRoutesWithMeta()[0]!
const frames = getFrames().filter((_, index) => index % 4 === 0)
const wheelsets = getWheelsets()
const pool = rankCombos(route, frames, wheelsets, frames.length * wheelsets.length)

/** A number in [-0.5, 0.5) that depends on the physics alone. */
function jitter(text: string): number {
  let hash = 2166136261
  for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  return (hash >>> 0) / 2 ** 32 - 0.5
}

/** A stand-in simulator: smooth in CdA and mass, plus noise no fit can see. */
function fakeTime(noiseSec = 0.01, stalls: (massKg: number, combo: Setup) => boolean = () => false) {
  const calls: Setup[] = []
  const seconds = (combo: Setup) => {
    const { cdaM2, bikeMassKg, crrDelta } = equipmentPhysics(combo.frame, combo.wheelset)
    const cda = cdaM2 - 0.3
    return 600 * (1 + 0.8 * cda + 1.5 * cda * cda + 0.006 * (bikeMassKg - 9) + 20 * (crrDelta ?? 0))
      + noiseSec * jitter(comboPhysicsKey(combo))
  }
  const time = (combo: Setup): ComboTiming => {
    calls.push(combo)
    const { bikeMassKg } = equipmentPhysics(combo.frame, combo.wheelset)
    if (stalls(bikeMassKg, combo)) throw new RouteSimulationStallError({ weightKg: 75, heightCm: 175, powerW: 90 }, 0.15, 100, 1000)
    return { finishSec: seconds(combo), climbSec: [] }
  }
  return { time, seconds, calls }
}
type Setup = Pick<ComboScore, 'frame' | 'wheelset'>

/** Every frame's wheels, fastest first, one per physics: what simulating everything gives. */
function truthByFrame(combos: ComboScore[], seconds: (combo: Setup) => number) {
  const byFrame = new Map<number, Map<string, { combo: ComboScore, seconds: number }>>()
  for (const combo of combos) {
    const wheels = byFrame.get(combo.frame.id) ?? new Map<string, { combo: ComboScore, seconds: number }>()
    byFrame.set(combo.frame.id, wheels)
    const key = comboPhysicsKey(combo)
    if (!wheels.has(key)) wheels.set(key, { combo, seconds: seconds(combo) })
  }
  return new Map([...byFrame].map(([id, wheels]) => [id, [...wheels.values()].sort((a, b) => a.seconds - b.seconds)]))
}

const frameRows = (combos: ComboScore[], seconds: (combo: Setup) => number, perFrame = 1) =>
  [...truthByFrame(combos, seconds).values()]
    .flatMap(wheels => wheels.slice(0, perFrame))
    .sort((a, b) => a.seconds - b.seconds)

const massOf = (combo: Setup) => equipmentPhysics(combo.frame, combo.wheelset).bikeMassKg
const masses = pool.map(massOf).sort((a, b) => a - b)

describe('timed field', () => {
  it('gives the first page in true finish order, every time a simulated one', () => {
    const fake = fakeTime()
    const field = timedField(rideClock(fake.time), pool, { rowsPerFrame: 1 })

    const rows = field.rows(0, 9)

    expect(rows.map(row => row.seconds)).toEqual(frameRows(pool, fake.seconds).slice(0, 9).map(row => row.seconds))
    expect(rows.map(row => row.seconds)).toEqual(rows.map(row => fake.seconds(row.combo)))
    expect(fake.calls.length).toBeLessThan(140)
  })

  /** Every row of the field, asked for `limit` at a time from `from`, each page by a request of its own. */
  function pageThrough(combos: ComboScore[], shape: FieldShape, noiseSec: number, limit: number, from = 0) {
    const rows: TimedRow[] = []
    const fake = fakeTime(noiseSec)
    const { size } = timedField(rideClock(fake.time), combos, shape)
    for (let offset = from; offset < size; offset += limit) {
      rows.push(...timedField(rideClock(fakeTime(noiseSec).time), combos, shape).rows(offset, limit))
    }
    return { rows, size, fake }
  }
  const rowId = ({ combo }: { combo: ComboScore }) => `${combo.frame.id}:${combo.wheelset?.key}`

  it.each([
    ['accurate', 0.01],
    // Noise far larger than any margin: the prediction orders almost nothing.
    ['useless', 60]
  ])('lists every row exactly once whatever the page size, with a prediction that is %s', (_, noiseSec) => {
    const whole = timedField(rideClock(fakeTime(noiseSec).time), pool, { rowsPerFrame: 1 })
    const expected = whole.rows(0, whole.size).map(rowId).sort()
    expect(new Set(expected).size).toBe(frames.length)

    for (const limit of [1, 4, 9]) {
      expect(pageThrough(pool, { rowsPerFrame: 1 }, noiseSec, limit).rows.map(rowId).sort()).toEqual(expected)
    }
    // Unaligned with the pages of nine: the same rows in the same places.
    const inOrder = pageThrough(pool, { rowsPerFrame: 1 }, noiseSec, 9).rows.map(rowId)
    expect(pageThrough(pool, { rowsPerFrame: 1 }, noiseSec, 9, 13).rows.map(rowId)).toEqual(inOrder.slice(13))
    expect(pageThrough(pool, { rowsPerFrame: 1 }, noiseSec, 4, 2).rows.map(rowId)).toEqual(inOrder.slice(2))
  })

  it('names the wheels that are fastest on the row\'s frame', () => {
    const fake = fakeTime()
    const truth = truthByFrame(pool, fake.seconds)

    const rows = timedField(rideClock(fake.time), pool, { rowsPerFrame: 1 }).rows(0, 9)

    for (const row of rows) expect(row.seconds).toBe(truth.get(row.combo.frame.id)![0]!.seconds)
  })

  it('gives each frame its three fastest wheels with three rows per frame', () => {
    const fake = fakeTime()

    const rows = timedField(rideClock(fake.time), pool, { rowsPerFrame: 3 }).rows(0, 9)

    expect(rows.map(row => row.seconds)).toEqual(frameRows(pool, fake.seconds, 3).slice(0, 9).map(row => row.seconds))
    expect(new Set(rows.map(rowId)).size).toBe(9)
  })

  it('lists a search\'s matches on the frame name before those on the wheels, fastest first in each', () => {
    const fake = fakeTime()
    const search = 'zwift'
    const name = (combo: ComboScore) => matchesSearch(search, combo.frame.name)
    const hits = pool.filter(combo => matchesSearch(search, combo.frame.name, combo.wheelset?.name))
    const expected = [hits.filter(name), hits.filter(combo => !name(combo))]
      .flatMap(group => group.map(fake.seconds).sort((a, b) => a - b))
    expect(hits.filter(name).length).toBeGreaterThan(9)
    expect(hits.length - hits.filter(name).length).toBeGreaterThan(9)

    const field = timedField(rideClock(fake.time), pool, { search })

    expect(field.size).toBe(expected.length)
    const first = hits.filter(name).length
    for (const offset of [0, first - 4, expected.length - 5]) {
      expect(field.rows(offset, 9).map(row => row.seconds)).toEqual(expected.slice(offset, offset + 9))
    }
  })

  it('lists every distinct setup of one frame as its Wheel alternatives', () => {
    const fake = fakeTime()
    const frameId = pool.find(combo => combo.wheelset)!.frame.id
    const onFrame = pool.filter(combo => combo.frame.id === frameId)
    const expected = truthByFrame(onFrame, fake.seconds).get(frameId)!

    const field = timedField(rideClock(fake.time), onFrame, { everySetup: true })

    expect(field.size).toBe(expected.length)
    expect(field.rows(0, 6).map(row => row.seconds)).toEqual(expected.slice(0, 6).map(row => row.seconds))
    expect(field.fastest()?.seconds).toBe(expected[0]!.seconds)
  })

  it.each([
    ['its heaviest setups', masses[Math.floor(masses.length * 0.6)]!],
    ['all but its lightest', masses[Math.floor(masses.length * 0.03)]!]
  ])('leaves out %s where the rider cannot get them up', (_, limitKg) => {
    const fake = fakeTime(0.01, massKg => massKg > limitKg)
    const finishing = pool.filter(combo => massOf(combo) <= limitKg)
    const expected = frameRows(finishing, fake.seconds)

    const field = timedField(rideClock(fake.time), pool, { rowsPerFrame: 1 })

    expect(field.size).toBe(expected.length)
    expect(field.rows(0, 9).map(row => row.seconds)).toEqual(expected.slice(0, 9).map(row => row.seconds))
    expect(field.rows(0, field.size).every(row => massOf(row.combo) <= limitKg)).toBe(true)
  })

  it('loses only the row of a setup that stalls on its own', () => {
    const clean = timedField(rideClock(fakeTime().time), pool, { everySetup: true }).rows(0, 18)
    const strayKey = comboPhysicsKey(clean[2]!.combo)
    const fake = fakeTime(0.01, (_, combo) => comboPhysicsKey(combo) === strayKey)
    const field = timedField(rideClock(fake.time), pool, { everySetup: true })

    const first = field.rows(0, 9)

    expect(first.map(row => comboPhysicsKey(row.combo))).not.toContain(strayKey)
    expect(first.length).toBeGreaterThanOrEqual(8)
    // Nothing moves up from the next page to fill the place.
    const ids = [...first, ...field.rows(9, 9)].map(rowId)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('throws the stall where nothing can finish', () => {
    const field = timedField(rideClock(fakeTime(0.01, () => true).time), pool, { rowsPerFrame: 1 })

    expect(() => field.rows(0, 9)).toThrow(RouteSimulationStallError)
    // Asked again, it is still the same answer rather than an empty field.
    expect(() => field.fastest()).toThrow(RouteSimulationStallError)
  })

  it.each([9, 12, 20, 40])('never simulates more than a limit of %i, and still times every row of the page', (limit) => {
    const fake = fakeTime()
    const clock = rideClock(fake.time, limit)
    const field = timedField(clock, pool, { rowsPerFrame: 1 })

    const rows = field.rows(0, 9)
    field.fastest()
    field.framesWithin(2, rows[0]!.seconds)

    expect(fake.calls.length).toBeLessThanOrEqual(limit)
    expect(clock.left).toBe(limit - fake.calls.length)
    expect(rows).toHaveLength(9)
    for (const row of rows) expect(row.seconds).toBe(fake.seconds(row.combo))
  })

  it('says there may be more frames than it counted where the limit is reached', () => {
    const fake = fakeTime()
    const truth = frameRows(pool, fake.seconds)
    const withinSec = truth[30]!.seconds - truth[0]!.seconds
    const field = timedField(rideClock(fake.time, 12), pool, { rowsPerFrame: 1 })
    field.rows(0, 9)

    const close = field.framesWithin(withinSec, truth[0]!.seconds)

    expect(close.more).toBe(true)
    expect(close.frames).toBeLessThanOrEqual(31)
    expect(fake.calls.length).toBeLessThanOrEqual(12)
  })

  it('times identical physics once, and shares its timings with an unlimited view', () => {
    const fake = fakeTime()
    const clock = rideClock(fake.time, 1)
    const setup = pool[0]!

    clock.timingOf(setup)
    clock.timingOf({ ...setup })

    expect([clock.left, clock.unlimited().left]).toEqual([0, Infinity])
    clock.unlimited().timingOf(setup)
    expect(fake.calls).toHaveLength(1)
  })

  it('throws the stall for a part nothing of which can finish', () => {
    const limitKg = masses[Math.floor(masses.length * 0.6)]!
    const fake = fakeTime(0.01, massKg => massKg > limitKg)
    const field = timedField(rideClock(fake.time), pool, { everySetup: true })

    expect(field.rows(0, 9)).toHaveLength(9)
    expect(() => field.only(combo => massOf(combo) > limitKg).rows(0, 9)).toThrow(RouteSimulationStallError)
  })

  it('times no setup of a part of the field that the whole has already timed', () => {
    const fake = fakeTime()
    const field = timedField(rideClock(fake.time), pool, { rowsPerFrame: 1 })
    const top = field.rows(0, 9)[0]!
    const simulated = fake.calls.length

    const part = field.only(combo => combo.frame.id === top.combo.frame.id)

    expect(part.size).toBe(1)
    expect(part.fastest()?.seconds).toBe(top.seconds)
    // At most a wheel or two the row did not check, and no seeds of its own.
    expect(fake.calls.length - simulated).toBeLessThan(3)
  })

  it('finds the fastest of a part, or nothing when none beats the time to beat', () => {
    const fake = fakeTime()
    const field = timedField(rideClock(fake.time), pool, { rowsPerFrame: 1 })
    const tt = field.only(combo => combo.frame.category === 'tt')
    const truth = frameRows(pool.filter(combo => combo.frame.category === 'tt'), fake.seconds)[0]!.seconds
    expect(tt.size).toBeGreaterThan(0)
    const fitted = fake.calls.length

    expect(tt.fastest(truth - 5)).toBeUndefined()
    // Nothing is predicted within reach of the time to beat.
    expect(fake.calls.length).toBe(fitted)
    expect(tt.fastest(truth + 5)?.seconds).toBe(truth)
    expect(tt.fastest()?.seconds).toBe(truth)
  })

  it.each([0.5, 2, 6])('counts the frames within %s s of a time', (withinSec) => {
    const fake = fakeTime()
    const truth = frameRows(pool, fake.seconds)
    const within = truth.filter(row => Math.round((row.seconds - truth[0]!.seconds) * 100) <= withinSec * 100).length
    const field = timedField(rideClock(fake.time), pool, { rowsPerFrame: 1 })
    field.rows(0, 9)

    expect(field.framesWithin(withinSec, truth[0]!.seconds)).toEqual({ frames: within, more: false })
  })
})

describe('a timed field on a rolling course', () => {
  // The adversarial course for a model of the simulator: mass is paid for on
  // every climb and handed back only in part on the way down.
  it('has the same first nine as simulating everything', () => {
    const points = [0, 40, 0, 40, 0, 40, 0].map((elevationM, i) => ({ distanceM: i * 1000, elevationM }))
    const geometry: RouteGeometry = {
      routeSlug: 'rolling-test',
      points,
      surfaceSegments: [{ fromM: 0, toM: 6000, surface: 'tarmac' }],
      totalDistanceM: 6000
    }
    const wheelset = getWheelsets().find(w => w.name === 'Zwift 32mm Carbon')!
    const pool = bikeFrames
      .filter(f => FRAME_SPEED_DATA[f.name])
      .map((f) => {
        const frame = classifyBikeFrame(f, 5)
        return { frame, wheelset: frame.hasFixedWheels ? undefined : wheelset } as ComboScore
      })
    const rider = { weightKg: 75, heightCm: 183, powerW: 300 }
    const time = ({ frame, wheelset }: Pick<ComboScore, 'frame' | 'wheelset'>) =>
      simulateRoute({ rider, frame, wheelset, geometry }).elapsedSec
    const field = timedField(rideClock(setup => ({ finishSec: time(setup), climbSec: [] })), pool, { rowsPerFrame: 1 })

    expect(field.rows(0, 9).map(row => row.seconds)).toEqual(pool.map(time).sort((a, b) => a - b).slice(0, 9))
  })
})
