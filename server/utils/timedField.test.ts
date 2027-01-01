import { describe, expect, it } from 'vitest'
import { bikeFrames } from 'zwift-data'
import type { ClassifiedBikeFrame, ComboScore, RouteWithMeta, Wheelset } from '../../shared/types/catalog'
import type { RouteGeometry } from '../../shared/types/physics'
import { FRAME_SPEED_DATA } from '../../shared/data/frameSpeedData'
import { classifyBikeFrame } from '../../shared/utils/classifyBikeFrame'
import { estimateFinishTimeSec } from '../../shared/utils/finishTime'
import { comboPhysicsKey, wheelKind } from '../../shared/utils/physics/simulatedOrdering'
import { simulateRoute } from '../../shared/utils/physics/simulator'
import { getWheelsets } from '../../shared/utils/wheelsets'
import { orderByEstimate } from './estimateOrder'
import { rideClock, timedField } from './timedField'

/** The first `count` of `items` that no two of which time the same. */
function distinct<T>(items: T[], combo: (item: T) => { frame: ClassifiedBikeFrame, wheelset?: Wheelset }, count: number): T[] {
  const byPhysics = new Map(items.map(item => [comboPhysicsKey(combo(item)), item]))
  return [...byPhysics.values()].slice(0, count)
}

const measured = bikeFrames.filter(f => FRAME_SPEED_DATA[f.name]).map(f => classifyBikeFrame(f, 5))
  .filter(f => f.category === 'standard' && !f.hasFixedWheels)
const roadWheels = getWheelsets().filter(w => w.crrClass === 'road')
const frames = distinct(measured, frame => ({ frame, wheelset: roadWheels[0]! }), 4)
const wheelsOf = (kind: 'disc' | 'regular') =>
  distinct(roadWheels.filter(w => wheelKind(w) === kind), wheelset => ({ frame: frames[0]!, wheelset }), 8)
const wheels = wheelsOf('regular')
const discs = wheelsOf('disc')

const idOf = ({ frame, wheelset }: { frame: ClassifiedBikeFrame, wheelset?: Wheelset }) => `${frame.id}:${wheelset?.key}`

/**
 * A pool ordered by `[estimate, simulated]` pairs, and a clock that reads the
 * second of each and records what it was asked to time.
 */
function ride(entries: [ClassifiedBikeFrame, Wheelset, number, number][]) {
  const combos = entries.map(([frame, wheelset, estimate]) => ({ frame, wheelset, finishTimeSec: estimate }) as ComboScore)
    .sort((a, b) => a.finishTimeSec! - b.finishTimeSec!)
  const seconds = new Map(entries.map(([frame, wheelset, , sec]) => [idOf({ frame, wheelset }), sec]))
  const timed: string[] = []
  const clock = rideClock((setup) => {
    timed.push(idOf(setup))
    return { finishSec: seconds.get(idOf(setup))!, climbSec: [] }
  })
  return { combos, clock, timed }
}

const [f1, f2, f3, f4] = frames as [ClassifiedBikeFrame, ClassifiedBikeFrame, ClassifiedBikeFrame, ClassifiedBikeFrame]
const [w1, w2, w3, w4, w5, w6, w7] = wheels as [Wheelset, Wheelset, Wheelset, Wheelset, Wheelset, Wheelset, Wheelset]

describe('rideClock', () => {
  it('times physically identical setups once, and counts against its limit', () => {
    let calls = 0
    const clock = rideClock(() => ({ finishSec: ++calls, climbSec: [] }), 3)
    const setup = { frame: f1, wheelset: w1 }
    expect(clock.isTimed(setup)).toBe(false)
    expect(clock.timingOf(setup).finishSec).toBe(1)
    expect(clock.timingOf({ ...setup }).finishSec).toBe(1)
    expect(clock.isTimed(setup)).toBe(true)
    expect(clock.left).toBe(2)
  })
})

describe('timedField rows', () => {
  it('returns finish order, not the estimate\'s, and pages through it', () => {
    const { combos, clock } = ride([[f1, w1, 10, 103], [f2, w1, 11, 102], [f3, w1, 12, 101]])
    const field = timedField(clock, combos, { rowsPerFrame: 1 })
    expect(field.rows(0, 2).map(row => row.seconds)).toEqual([101, 102])
    expect(field.size).toBe(3)
    expect(timedField(clock, combos, { rowsPerFrame: 1 }).rows(2, 2).map(row => row.seconds)).toEqual([103])
  })

  it('gives a frame its quickest wheels, not the estimate\'s pick', () => {
    const { combos, clock, timed } = ride([
      [f1, w1, 10, 100], [f1, w2, 11, 97], [f1, w3, 12, 99], [f1, w4, 13, 101], [f2, w1, 20, 105]
    ])
    const [first] = timedField(clock, combos, { rowsPerFrame: 1 }).rows(0, 1)
    expect([first!.combo.wheelset!.key, first!.seconds]).toEqual([w2.key, 97])
    expect(new Set(timed).size).toBe(timed.length)
  })

  it('does not look past a frame\'s first five wheels, and takes a tied estimate as one', () => {
    const { combos, clock, timed } = ride([
      [f1, w1, 10, 100], [f1, w2, 11, 99], [f1, w3, 11, 90], [f1, w4, 12, 98], [f1, w5, 13, 97],
      [f1, w6, 14, 96], [f1, w7, 15, 80]
    ])
    expect(timedField(clock, combos, { rowsPerFrame: 1 }).rows(0, 1)[0]!.seconds).toBe(96)
    expect(timed).not.toContain(idOf({ frame: f1, wheelset: w3 }))
    expect(timed).not.toContain(idOf({ frame: f1, wheelset: w7 }))
  })

  it('lists every search match, frame names first', () => {
    const named = { ...f1, name: 'Wanted' }
    const { combos, clock } = ride([[f2, { ...w1, name: 'wanted wheel' }, 10, 90], [named, w1, 11, 100], [named, w2, 12, 95]])
    const field = timedField(clock, combos, { search: 'wanted' })
    // Finish order over the whole simulated window.
    expect(field.rows(0, 9).map(row => row.seconds)).toEqual([90, 95, 100])
    expect(field.size).toBe(3)
  })

  it('keeps the fastest of each wheel kind among Wheel alternatives', () => {
    const [disc] = discs as [Wheelset]
    const { combos, clock } = ride([
      [f1, w1, 10, 100], [f1, w2, 11, 101], [f1, w3, 12, 102], [f1, disc, 13, 110]
    ])
    const rows = timedField(clock, combos, 'setups').rows(0, 3)
    expect(rows.map(row => row.combo.wheelset!.key)).toEqual([w1.key, w2.key, disc.key])
  })
})

describe('timedField fastest', () => {
  it('is the ranking\'s first row', () => {
    const { combos, clock } = ride([[f1, w1, 10, 103], [f2, w1, 11, 101], [f2, w2, 12, 100]])
    expect(timedField(clock, combos, { rowsPerFrame: 1 }).fastest()!.seconds).toBe(100)
  })

  it('answers nothing when no setup is quicker than asked', () => {
    const { combos, clock } = ride([[f1, w1, 10, 103], [f2, w1, 11, 101]])
    const field = timedField(clock, combos, 'setups')
    expect(field.fastest(101)).toBeUndefined()
    expect(field.fastest(102)!.seconds).toBe(101)
  })

  it('finds a frame\'s fastest wheels of a kind among the estimate\'s first two', () => {
    const { combos, clock, timed } = ride([[f1, w1, 10, 100], [f1, w2, 11, 99], [f1, w3, 12, 90], [f2, w1, 1, 50]])
    const part = timedField(clock, combos, { rowsPerFrame: 1 }).only(combo => combo.frame.id === f1.id, 'wheels')
    expect(part.fastest()!.seconds).toBe(99)
    expect(timed).toHaveLength(2)
  })
})

describe('timedField framesWithin', () => {
  it('counts frames, not rows, and confirms the wheels of one just outside', () => {
    const { combos, clock } = ride([
      [f1, w1, 10, 100], [f2, w1, 11, 101], [f3, w1, 12, 102.4], [f3, w2, 13, 101.9], [f4, w1, 14, 110]
    ])
    const field = timedField(clock, combos, { rowsPerFrame: 1 })
    field.rows(0, 2)
    expect(field.framesWithin(2, 100)).toEqual({ frames: 3, more: false })
  })

  it('asks for the first page before it counts', () => {
    const { combos, clock } = ride([[f1, w1, 10, 100]])
    expect(() => timedField(clock, combos, { rowsPerFrame: 1 }).framesWithin(2, 100)).toThrow()
  })
})

describe('timedField on a rolling course', () => {
  // The field simulates only a margin past the page of the estimate's order,
  // which is only correct if the simulator's true first page never sits deeper.
  // A rolling course is the adversarial case: the estimate applies the average
  // grade uniformly, never crediting descents, so it overweights mass there.
  it('has the same first nine as simulating everything', () => {
    const points = [0, 40, 0, 40, 0, 40, 0].map((elevationM, i) => ({ distanceM: i * 1000, elevationM }))
    const geometry: RouteGeometry = {
      routeSlug: 'rolling-test',
      points,
      surfaceSegments: [{ fromM: 0, toM: 6000, surface: 'tarmac' }],
      totalDistanceM: 6000
    }
    const route = {
      slug: 'rolling-test',
      distance: 6,
      elevation: 120,
      lap: true,
      terrain: { climbRatio: 20, category: 'hilly', weights: { aero: 0.4, climb: 0.6, gravel: 0, cobble: 0 }, climbs: [] },
      surface: { road: 100, gravel: 0, cobble: 0, composition: { tarmac: 100 }, confidence: 'measured' }
    } as unknown as RouteWithMeta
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
    const estimated = orderByEstimate(pool, combo => estimateFinishTimeSec(route, combo.frame, combo.wheelset, 75, 183, 300))

    const field = timedField(rideClock(setup => ({ finishSec: time(setup), climbSec: [] })), estimated, { rowsPerFrame: 1 })

    expect(field.rows(0, 9).map(row => row.seconds)).toEqual(pool.map(time).sort((a, b) => a - b).slice(0, 9))
  })
})
